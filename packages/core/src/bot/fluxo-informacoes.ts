import { LIMITES_DO_WHATSAPP, type ConteudoDaMensagem } from '@oficinabot/whatsapp';
import { dataEHorarioNoFusoDaOficina, instanteNoFusoDaOficina } from '../agenda/fuso-horario.ts';
import { nomeDoDiaDaSemana, type FaixaDeHorario, type SemanaDeFuncionamento } from '../agenda/horarios-funcionamento.ts';

// Informações da oficina (issue #15): peças puras usadas por responder-mensagem-do-bot.ts.
// Endereço, horário, bloqueios e formas de pagamento vêm do cadastro, lidos do banco na hora.

export const ETAPA_INFORMACOES = 'informacoes';
export const TEXTO_SEM_INFORMACOES = 'Ainda não temos essas informações por aqui. Fale com um atendente:';
const URL_DE_BUSCA_DO_MAPA = 'https://www.google.com/maps/search/?api=1&query=';
const RETICENCIAS = '…';

/** Segunda primeiro e domingo por último, como a oficina lê a semana. */
const ORDEM_DOS_DIAS_NA_MENSAGEM = [1, 2, 3, 4, 5, 6, 0] as const;

/** Período bloqueado na agenda. O motivo é interno da oficina e nem chega até o bot. */
export interface PeriodoBloqueado {
  inicio: Date;
  /** Exclusivo. */
  fim: Date;
}

export interface InformacoesDaOficina {
  endereco: string | null;
  formasPagamento: string | null;
  /** IANA, ex.: "America/Sao_Paulo". */
  fusoHorario: string;
  semana: SemanaDeFuncionamento;
  /** Bloqueios que se cruzam com o dia local de hoje da oficina. */
  bloqueiosDeHoje: PeriodoBloqueado[];
}

export interface IdsDosBotoesDasInformacoes {
  agendar: string;
  atendente: string;
  menu: string;
}

/** "Segunda-feira" → "Segunda"; "Sábado" fica igual. */
function nomeCurtoDoDia(diaSemana: number): string {
  return nomeDoDiaDaSemana(diaSemana).replace('-feira', '');
}

function faixasDoDia(semana: SemanaDeFuncionamento, diaSemana: number): FaixaDeHorario[] {
  return semana.dias.find((dia) => dia.diaSemana === diaSemana)?.faixas ?? [];
}

function semanaTemAlgumaFaixa(semana: SemanaDeFuncionamento): boolean {
  return semana.dias.some((dia) => dia.faixas.length > 0);
}

/** "a", "a e b", "a, b e c". */
function juntarComE(partes: string[]): string {
  return partes.length <= 1 ? (partes[0] ?? '') : `${partes.slice(0, -1).join(', ')} e ${partes.at(-1)}`;
}

function descreverFaixas(faixas: FaixaDeHorario[]): string {
  return faixas.length === 0 ? 'fechado' : juntarComE(faixas.map((faixa) => `${faixa.abertura}–${faixa.fechamento}`));
}

/**
 * Uma linha por grupo de dias SEGUIDOS com as mesmas faixas, de segunda a domingo:
 * "Segunda a sexta: 08:00–12:00 e 13:00–18:00", "Sábado: 08:00–12:00", "Domingo: fechado".
 * Semana sem nenhuma faixa: lista vazia (a seção não aparece).
 */
export function agruparHorarioDaSemana(semana: SemanaDeFuncionamento): string[] {
  if (!semanaTemAlgumaFaixa(semana)) {
    return [];
  }
  const grupos: { primeiroDia: number; ultimoDia: number; faixas: string }[] = [];
  for (const diaSemana of ORDEM_DOS_DIAS_NA_MENSAGEM) {
    const faixas = descreverFaixas(faixasDoDia(semana, diaSemana));
    const grupoAtual = grupos.at(-1);
    if (grupoAtual !== undefined && grupoAtual.faixas === faixas) {
      grupoAtual.ultimoDia = diaSemana;
    } else {
      grupos.push({ primeiroDia: diaSemana, ultimoDia: diaSemana, faixas });
    }
  }
  return grupos.map(({ primeiroDia, ultimoDia, faixas }) => {
    const dias =
      primeiroDia === ultimoDia ? nomeCurtoDoDia(primeiroDia) : `${nomeCurtoDoDia(primeiroDia)} a ${nomeCurtoDoDia(ultimoDia).toLowerCase()}`;
    return `${dias}: ${faixas}`;
  });
}

/** Intervalos [inicio, fim) em milissegundos. */
interface Intervalo {
  inicio: number;
  fim: number;
}

/** Tira os períodos bloqueados das faixas e junta as que ficaram encostadas. */
function subtrairBloqueios(faixas: Intervalo[], bloqueios: PeriodoBloqueado[]): Intervalo[] {
  let restantes = faixas;
  for (const bloqueio of bloqueios) {
    const inicioDoBloqueio = bloqueio.inicio.getTime();
    const fimDoBloqueio = bloqueio.fim.getTime();
    restantes = restantes.flatMap((faixa) => {
      if (fimDoBloqueio <= faixa.inicio || inicioDoBloqueio >= faixa.fim) {
        return [faixa];
      }
      const pedacos: Intervalo[] = [];
      if (inicioDoBloqueio > faixa.inicio) {
        pedacos.push({ inicio: faixa.inicio, fim: inicioDoBloqueio });
      }
      if (fimDoBloqueio < faixa.fim) {
        pedacos.push({ inicio: fimDoBloqueio, fim: faixa.fim });
      }
      return pedacos;
    });
  }
  const ordenadas = [...restantes].sort((primeira, segunda) => primeira.inicio - segunda.inicio);
  const juntas: Intervalo[] = [];
  for (const faixa of ordenadas) {
    const anterior = juntas.at(-1);
    if (anterior !== undefined && faixa.inicio <= anterior.fim) {
      anterior.fim = Math.max(anterior.fim, faixa.fim);
    } else {
      juntas.push({ ...faixa });
    }
  }
  return juntas;
}

/**
 * A linha de hoje, no fuso da oficina: "🕐 *Hoje (segunda)*: aberto agora, até 12:00",
 * "fechado agora, abre às 13:00", "já fechamos por hoje" ou "fechado hoje". As faixas de
 * hoje descontam os bloqueios. Semana sem nenhuma faixa: null (a linha não aparece).
 */
export function descreverSituacaoDeHoje(
  agora: Date,
  fusoHorario: string,
  semana: SemanaDeFuncionamento,
  bloqueiosDeHoje: PeriodoBloqueado[],
): string | null {
  if (!semanaTemAlgumaFaixa(semana)) {
    return null;
  }
  const hoje = dataEHorarioNoFusoDaOficina(agora, fusoHorario);
  const faixasDeHoje = faixasDoDia(semana, hoje.diaSemana).map((faixa) => ({
    inicio: instanteNoFusoDaOficina(hoje.data, faixa.abertura, fusoHorario).getTime(),
    fim: instanteNoFusoDaOficina(hoje.data, faixa.fechamento, fusoHorario).getTime(),
  }));
  const faixasEfetivas = subtrairBloqueios(faixasDeHoje, bloqueiosDeHoje);
  const horarioLocal = (instante: number) => dataEHorarioNoFusoDaOficina(new Date(instante), fusoHorario).horario;
  const instanteAgora = agora.getTime();

  let situacao: string;
  const faixaAtual = faixasEfetivas.find((faixa) => faixa.inicio <= instanteAgora && instanteAgora < faixa.fim);
  const proximaFaixa = faixasEfetivas.find((faixa) => faixa.inicio > instanteAgora);
  if (faixasEfetivas.length === 0) {
    situacao = 'fechado hoje';
  } else if (faixaAtual !== undefined) {
    situacao = `aberto agora, até ${horarioLocal(faixaAtual.fim)}`;
  } else if (proximaFaixa !== undefined) {
    situacao = `fechado agora, abre às ${horarioLocal(proximaFaixa.inicio)}`;
  } else {
    situacao = 'já fechamos por hoje';
  }
  return `🕐 *Hoje (${nomeCurtoDoDia(hoje.diaSemana).toLowerCase()})*: ${situacao}`;
}

export function montarLinkDoMapa(endereco: string): string {
  return `${URL_DE_BUSCA_DO_MAPA}${encodeURIComponent(endereco)}`;
}

function cortarTexto(texto: string, tamanhoMaximo: number): string {
  const caracteres = [...texto];
  return caracteres.length <= tamanhoMaximo ? texto : `${caracteres.slice(0, Math.max(tamanhoMaximo - 1, 0)).join('')}${RETICENCIAS}`;
}

function montarCorpo(endereco: string | null, formasPagamento: string | null, linhaDeHoje: string | null, linhasDaSemana: string[]): string {
  const secoes: string[] = [];
  if (endereco !== null) {
    secoes.push(`📍 *Endereço*\n${endereco}\nVer no mapa: ${montarLinkDoMapa(endereco)}`);
  }
  if (linhaDeHoje !== null) {
    secoes.push(linhaDeHoje);
  }
  if (linhasDaSemana.length > 0) {
    secoes.push(`*Horário de funcionamento*\n${linhasDaSemana.join('\n')}`);
  }
  if (formasPagamento !== null) {
    secoes.push(`💳 *Formas de pagamento*\n${formasPagamento}`);
  }
  return secoes.join('\n\n');
}

function tamanho(texto: string): number {
  return [...texto].length;
}

/**
 * Endereço (com o link do mapa), a linha de hoje, o horário da semana e as formas de
 * pagamento, cada seção só se houver dado. Até 1024 caracteres: com os botões; até 4096:
 * texto sem botões; acima disso, endereço e formas de pagamento são cortados com "…".
 * Nada cadastrado: null.
 */
export function montarInformacoesDaOficina(
  informacoes: InformacoesDaOficina,
  agora: Date,
  ids: IdsDosBotoesDasInformacoes,
): ConteudoDaMensagem | null {
  const endereco = informacoes.endereco?.trim() || null;
  const formasPagamento = informacoes.formasPagamento?.trim() || null;
  const linhasDaSemana = agruparHorarioDaSemana(informacoes.semana);
  const linhaDeHoje = descreverSituacaoDeHoje(agora, informacoes.fusoHorario, informacoes.semana, informacoes.bloqueiosDeHoje);
  if (endereco === null && formasPagamento === null && linhasDaSemana.length === 0) {
    return null;
  }

  const corpo = montarCorpo(endereco, formasPagamento, linhaDeHoje, linhasDaSemana);
  if (tamanho(corpo) <= LIMITES_DO_WHATSAPP.corpoComBotoes) {
    return {
      tipo: 'botoes',
      corpo,
      botoes: [
        { id: ids.agendar, titulo: 'Agendar' },
        { id: ids.atendente, titulo: 'Falar com atendente' },
        { id: ids.menu, titulo: 'Menu' },
      ],
    };
  }
  if (tamanho(corpo) <= LIMITES_DO_WHATSAPP.texto) {
    return { tipo: 'texto', texto: corpo };
  }

  // Maior tamanho de endereço e formas de pagamento com que o texto cabe (busca binária).
  let tamanhoQueCabe = 0;
  let menorTamanho = 1;
  let maiorTamanho = Math.max(tamanho(endereco ?? ''), tamanho(formasPagamento ?? ''));
  while (menorTamanho <= maiorTamanho) {
    const tamanhoTestado = Math.floor((menorTamanho + maiorTamanho) / 2);
    const corpoCortado = montarCorpo(
      endereco === null ? null : cortarTexto(endereco, tamanhoTestado),
      formasPagamento === null ? null : cortarTexto(formasPagamento, tamanhoTestado),
      linhaDeHoje,
      linhasDaSemana,
    );
    if (tamanho(corpoCortado) <= LIMITES_DO_WHATSAPP.texto) {
      tamanhoQueCabe = tamanhoTestado;
      menorTamanho = tamanhoTestado + 1;
    } else {
      maiorTamanho = tamanhoTestado - 1;
    }
  }
  return {
    tipo: 'texto',
    texto: montarCorpo(
      endereco === null ? null : cortarTexto(endereco, tamanhoQueCabe),
      formasPagamento === null ? null : cortarTexto(formasPagamento, tamanhoQueCabe),
      linhaDeHoje,
      linhasDaSemana,
    ),
  };
}
