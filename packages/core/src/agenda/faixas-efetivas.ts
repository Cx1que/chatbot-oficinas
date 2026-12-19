import { dataEHorarioNoFusoDaOficina, instanteNoFusoDaOficina } from './fuso-horario.ts';
import type { FaixaDeHorario, SemanaDeFuncionamento } from './horarios-funcionamento.ts';

// Faixas efetivas: o horário de funcionamento de um dia, no fuso da oficina, menos os bloqueios.
// Usadas pelo bot (informações #15 e fora do horário #17) e pelos horários disponíveis (#31).

/** Período bloqueado na agenda. O motivo é interno da oficina e nem chega até o bot. */
export interface PeriodoBloqueado {
  inicio: Date;
  /** Exclusivo. */
  fim: Date;
}

/** As faixas cadastradas para o dia da semana (vazia = fechado). */
export function faixasDoDia(semana: SemanaDeFuncionamento, diaSemana: number): FaixaDeHorario[] {
  return semana.dias.find((dia) => dia.diaSemana === diaSemana)?.faixas ?? [];
}

/** Faixa de horário de um dia já como instantes [inicio, fim), em milissegundos. */
export interface FaixaEfetiva {
  inicio: number;
  fim: number;
}

/** Tira os períodos bloqueados das faixas e junta as que ficaram encostadas. */
function subtrairBloqueios(faixas: FaixaEfetiva[], bloqueios: PeriodoBloqueado[]): FaixaEfetiva[] {
  let restantes = faixas;
  for (const bloqueio of bloqueios) {
    const inicioDoBloqueio = bloqueio.inicio.getTime();
    const fimDoBloqueio = bloqueio.fim.getTime();
    restantes = restantes.flatMap((faixa) => {
      if (fimDoBloqueio <= faixa.inicio || inicioDoBloqueio >= faixa.fim) {
        return [faixa];
      }
      const pedacos: FaixaEfetiva[] = [];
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
  const juntas: FaixaEfetiva[] = [];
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
 * Faixas do dia "AAAA-MM-DD" no fuso da oficina, como instantes, menos os períodos bloqueados
 * (um bloqueio pode cortar o começo, o fim, o meio de uma faixa ou o dia todo), por ordem.
 */
export function faixasEfetivasDoDia(
  data: string,
  fusoHorario: string,
  semana: SemanaDeFuncionamento,
  bloqueios: PeriodoBloqueado[],
): FaixaEfetiva[] {
  const diaSemana = dataEHorarioNoFusoDaOficina(instanteNoFusoDaOficina(data, '12:00', fusoHorario), fusoHorario).diaSemana;
  const faixasDoDiaComoInstantes = faixasDoDia(semana, diaSemana).map((faixa) => ({
    inicio: instanteNoFusoDaOficina(data, faixa.abertura, fusoHorario).getTime(),
    fim: instanteNoFusoDaOficina(data, faixa.fechamento, fusoHorario).getTime(),
  }));
  return subtrairBloqueios(faixasDoDiaComoInstantes, bloqueios);
}

