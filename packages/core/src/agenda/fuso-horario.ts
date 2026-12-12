import { ErroDeValidacao } from '../erros.ts';
import { PADRAO_DE_HORARIO } from './horarios-funcionamento.ts';

// Conversão entre a data e hora da oficina ("2026-12-14" e "08:00", no fuso dela) e um
// instante real (Date / TIMESTAMPTZ) (issue #89). O horário de funcionamento é gravado em
// TIME, sem fuso, e é lido no fuso da oficina; agendamentos e bloqueios são instantes.
// Toda conversão entre os dois passa por estas funções. Usa só o Intl do Node (base de
// fusos IANA embutida), sem dependência nova.
//
// Horário de verão: o Brasil não tem hoje, mas a base IANA guarda as regras de cada fuso e
// elas podem voltar. Nas mudanças de horário:
// - hora que não existe (o relógio pula, ex.: 02:00 → 03:00 em Nova York em março):
//   "02:30" vira o instante que o relógio mostraria se não tivesse pulado, ou seja, 03:30
//   no horário novo (avança o tamanho do pulo);
// - hora que se repete (o relógio volta, ex.: 02:00 → 01:00 em novembro): "01:30" é a
//   primeira das duas vezes, ainda no horário antigo.
// É o mesmo critério do "compatible" do Temporal, o padrão novo de datas do JavaScript.

export interface DataEHorarioDaOficina {
  /** "YYYY-MM-DD". */
  data: string;
  /** "HH:MM" (os segundos são descartados). */
  horario: string;
  /** 0 = domingo ... 6 = sábado. */
  diaSemana: number;
}

/** Data "AAAA-MM-DD" (só o formato; se a data existe é conferido na conversão). Também usado no esquema da API. */
export const PADRAO_DE_DATA = '^(\\d{4})-(\\d{2})-(\\d{2})$';

const EXPRESSAO_DE_DATA = new RegExp(PADRAO_DE_DATA);
const EXPRESSAO_DE_HORARIO = new RegExp(PADRAO_DE_HORARIO);
const MILISSEGUNDOS_EM_UM_DIA = 24 * 60 * 60 * 1000;

/** Um formatador por fuso: criar um Intl.DateTimeFormat é caro. */
const formatadoresPorFuso = new Map<string, Intl.DateTimeFormat>();

/**
 * O instante real em que é aquela data e hora no fuso da oficina.
 * Ex.: ("2026-12-14", "08:00", "America/Sao_Paulo") → 2026-12-14T11:00:00.000Z.
 * Lança ErroDeValidacao para data ou horário inválidos, e RangeError para fuso que o
 * Intl não conhece (o fuso da oficina já foi validado no cadastro).
 */
export function instanteNoFusoDaOficina(data: string, horario: string, fusoHorario: string): Date {
  const { ano, mes, dia } = lerData(data);
  if (typeof horario !== 'string' || !EXPRESSAO_DE_HORARIO.test(horario)) {
    throw new ErroDeValidacao(`Horário inválido: "${String(horario)}"; use HH:MM, de 00:00 a 23:59 (ex.: 08:00)`);
  }
  const [hora, minuto] = horario.split(':').map(Number) as [number, number];

  // A data e hora como se fossem UTC; o deslocamento do fuso é o que falta para o instante real.
  const relogioComoUtc = Date.UTC(ano, mes - 1, dia, hora, minuto);
  const deslocamentoAntes = deslocamentoDoFuso(relogioComoUtc - MILISSEGUNDOS_EM_UM_DIA, fusoHorario);
  const deslocamentoDepois = deslocamentoDoFuso(relogioComoUtc + MILISSEGUNDOS_EM_UM_DIA, fusoHorario);

  const candidatos = [relogioComoUtc - deslocamentoAntes, relogioComoUtc - deslocamentoDepois].filter(
    (instante) => instante + deslocamentoDoFuso(instante, fusoHorario) === relogioComoUtc,
  );
  if (candidatos.length === 0) {
    // Hora que não existe (o relógio pulou): lida com o deslocamento de antes do pulo.
    return new Date(relogioComoUtc - deslocamentoAntes);
  }
  // Hora que se repete: a primeira vez. Nos outros dias, os dois candidatos são iguais.
  return new Date(Math.min(...candidatos));
}

/**
 * A data, a hora e o dia da semana que o relógio da oficina mostra naquele instante.
 * Ex.: (2026-12-15T02:00:00Z, "America/Sao_Paulo") → { data: "2026-12-14", horario: "23:00", diaSemana: 1 }.
 */
export function dataEHorarioNoFusoDaOficina(instante: Date, fusoHorario: string): DataEHorarioDaOficina {
  if (!(instante instanceof Date) || Number.isNaN(instante.getTime())) {
    throw new ErroDeValidacao('Instante inválido');
  }
  const { ano, mes, dia, hora, minuto } = partesDoRelogio(instante.getTime(), fusoHorario);
  return {
    data: `${String(ano).padStart(4, '0')}-${doisDigitos(mes)}-${doisDigitos(dia)}`,
    horario: `${doisDigitos(hora)}:${doisDigitos(minuto)}`,
    diaSemana: new Date(Date.UTC(ano, mes - 1, dia)).getUTCDay(),
  };
}

function lerData(data: string): { ano: number; mes: number; dia: number } {
  const partes = typeof data === 'string' ? EXPRESSAO_DE_DATA.exec(data) : null;
  if (partes) {
    const [ano, mes, dia] = partes.slice(1).map(Number) as [number, number, number];
    // Date.UTC aceita 30 de fevereiro (vira 2 de março): a data existe se voltar igual.
    const conferida = new Date(Date.UTC(ano, mes - 1, dia));
    if (conferida.getUTCFullYear() === ano && conferida.getUTCMonth() === mes - 1 && conferida.getUTCDate() === dia) {
      return { ano, mes, dia };
    }
  }
  throw new ErroDeValidacao(`Data inválida: "${String(data)}"; use AAAA-MM-DD com uma data que existe (ex.: 2026-12-14)`);
}

/** Quanto o relógio do fuso está à frente do UTC naquele instante, em milissegundos (São Paulo: -3h). */
function deslocamentoDoFuso(instanteEmMilissegundos: number, fusoHorario: string): number {
  const { ano, mes, dia, hora, minuto, segundo } = partesDoRelogio(instanteEmMilissegundos, fusoHorario);
  const instanteSemMilissegundos = Math.floor(instanteEmMilissegundos / 1000) * 1000;
  return Date.UTC(ano, mes - 1, dia, hora, minuto, segundo) - instanteSemMilissegundos;
}

function partesDoRelogio(instanteEmMilissegundos: number, fusoHorario: string) {
  let formatador = formatadoresPorFuso.get(fusoHorario);
  if (!formatador) {
    formatador = new Intl.DateTimeFormat('en-US', {
      timeZone: fusoHorario,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    formatadoresPorFuso.set(fusoHorario, formatador);
  }
  const partes: Record<string, number> = {};
  for (const parte of formatador.formatToParts(instanteEmMilissegundos)) {
    if (parte.type !== 'literal') {
      partes[parte.type] = Number(parte.value);
    }
  }
  return { ano: partes.year!, mes: partes.month!, dia: partes.day!, hora: partes.hour!, minuto: partes.minute!, segundo: partes.second! };
}

function doisDigitos(numero: number): string {
  return String(numero).padStart(2, '0');
}
