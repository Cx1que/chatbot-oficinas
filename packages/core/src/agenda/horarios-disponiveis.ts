import { somarDias } from './bloqueios.ts';
import { faixasEfetivasDoDia, type PeriodoBloqueado } from './faixas-efetivas.ts';
import { dataEHorarioNoFusoDaOficina, instanteNoFusoDaOficina } from './fuso-horario.ts';
import type { SemanaDeFuncionamento } from './horarios-funcionamento.ts';

// Horários disponíveis para agendar (issues #31 e #13): funções PURAS, sem banco.
// intervaloEstaDisponivel é a única regra de "cabe na agenda": o cálculo dos horários
// oferecidos (calcularHorariosDisponiveis) e a gravação do agendamento (criarAgendamento,
// que revalida com a agenda travada) usam a mesma função, então nunca discordam.

/** Os inícios oferecidos vão de 30 em 30 minutos a partir do início de cada faixa efetiva. */
export const INTERVALO_DA_GRADE_EM_MINUTOS = 30;
/** Duração usada para o serviço sem servico.duracao_estimada_minutos. */
export const DURACAO_PADRAO_EM_MINUTOS = 60;
/** Nada começa antes de agora + 60 minutos. */
export const ANTECEDENCIA_MINIMA_EM_MINUTOS = 60;
/** Nada termina depois do fim do dia de hoje + 30 dias, no fuso da oficina. */
export const DIAS_MAXIMOS_A_FRENTE = 30;

export const STATUS_DE_AGENDAMENTO = [
  'agendado',
  'confirmado',
  'em_andamento',
  'aguardando_aprovacao',
  'concluido',
  'cancelado',
  'nao_compareceu',
] as const;
export type StatusDoAgendamento = (typeof STATUS_DE_AGENDAMENTO)[number];

/** Ocupam vaga na capacidade; concluido, cancelado e nao_compareceu liberam a vaga. */
export const STATUS_QUE_OCUPAM_VAGA = ['agendado', 'confirmado', 'em_andamento', 'aguardando_aprovacao'] as const satisfies readonly StatusDoAgendamento[];

const UM_MINUTO_EM_MILISSEGUNDOS = 60 * 1000;

export function statusOcupaVaga(status: string): boolean {
  return (STATUS_QUE_OCUPAM_VAGA as readonly string[]).includes(status);
}

/** Período de um agendamento que ocupa vaga; o fim é exclusivo. */
export interface PeriodoOcupado {
  inicio: Date;
  fim: Date;
}

/** O que a regra precisa saber da oficina, já carregado. */
export interface AgendaDaOficina {
  agora: Date;
  /** IANA, ex.: "America/Sao_Paulo". */
  fusoHorario: string;
  semana: SemanaDeFuncionamento;
  /** Os bloqueios que se cruzam com o período consultado (os outros não mudam nada). */
  bloqueios: PeriodoBloqueado[];
  /** Os agendamentos com status em STATUS_QUE_OCUPAM_VAGA que se cruzam com o período consultado. */
  agendamentosQueOcupamVaga: PeriodoOcupado[];
  /** oficina.capacidade_atendimentos_simultaneos. */
  capacidade: number;
}

/**
 * Variações da regra para quem agenda pelo painel (#31). Ausentes: a regra do bot.
 * - antecedenciaMinimaEmMinutos: padrão ANTECEDENCIA_MINIMA_EM_MINUTOS; 0 = só não pode estar no passado.
 * - ignorarCapacidade: encaixe; as vagas não contam, mas o funcionamento, os bloqueios e o limite de dias, sim.
 */
export interface OpcoesDaRegraDaAgenda {
  antecedenciaMinimaEmMinutos?: number;
  ignorarCapacidade?: boolean;
}

export interface IntervaloParaConferir extends AgendaDaOficina, OpcoesDaRegraDaAgenda {
  inicio: Date;
  /** Exclusivo. */
  fim: Date;
}

/** Por que o intervalo não pode ser agendado (motivoDaIndisponibilidade). */
export type MotivoDaIndisponibilidade = 'intervalo_invalido' | 'passado' | 'antecedencia' | 'alem_do_limite' | 'fora_do_funcionamento' | 'sem_vaga';

export interface HorarioDisponivel {
  /** "HH:MM" do início, no fuso da oficina. */
  horario: string;
  inicio: Date;
  fim: Date;
}

export interface DiaComHorariosDisponiveis {
  /** "AAAA-MM-DD". */
  data: string;
  /** 0 = domingo ... 6 = sábado. */
  diaSemana: number;
  /** Vazia quando não há horário livre no dia. */
  horarios: HorarioDisponivel[];
}

export interface PeriodoParaCalcular extends AgendaDaOficina {
  /** "AAAA-MM-DD", no fuso da oficina. */
  dataInicio: string;
  /** "AAAA-MM-DD", inclusive. */
  dataFim: string;
  duracaoMinutos: number;
}

/** O último instante (exclusivo) em que um agendamento pode terminar: 00:00 do dia seguinte a hoje + 30 dias. */
export function limiteDaAgenda(agora: Date, fusoHorario: string): Date {
  const hoje = dataEHorarioNoFusoDaOficina(agora, fusoHorario).data;
  return instanteNoFusoDaOficina(somarDias(hoje, DIAS_MAXIMOS_A_FRENTE + 1), '00:00', fusoHorario);
}

/**
 * O intervalo [inicio, fim) pode ser agendado:
 * - começa pelo menos ANTECEDENCIA_MINIMA_EM_MINUTOS depois de agora (ou a antecedência das opções; nunca no passado);
 * - termina até o fim do dia de hoje + DIAS_MAXIMOS_A_FRENTE, no fuso da oficina;
 * - cabe inteiro numa faixa efetiva do dia do início (não atravessa almoço, fechamento nem bloqueio);
 * - em todo o intervalo, os agendamentos que ocupam vaga, contados ao mesmo tempo, ficam
 *   abaixo da capacidade (fim exclusivo: um que termina às 09:00 não cruza com um que começa às 09:00),
 *   a não ser no encaixe (ignorarCapacidade).
 */
export function intervaloEstaDisponivel(intervalo: IntervaloParaConferir): boolean {
  return motivoDaIndisponibilidade(intervalo) === null;
}

/**
 * A mesma regra de intervaloEstaDisponivel, dizendo qual parte recusou (null = disponível),
 * na ordem: intervalo inválido, passado, antecedência, limite de dias, funcionamento/bloqueio, vagas.
 * Com as opções do painel: antecedência 0 (só não pode estar no passado) e, no encaixe, sem as vagas.
 */
export function motivoDaIndisponibilidade(intervalo: IntervaloParaConferir): MotivoDaIndisponibilidade | null {
  const inicio = intervalo.inicio.getTime();
  const fim = intervalo.fim.getTime();
  if (Number.isNaN(inicio) || Number.isNaN(fim) || fim <= inicio) {
    return 'intervalo_invalido';
  }
  const agora = intervalo.agora.getTime();
  if (inicio < agora) {
    return 'passado';
  }
  const antecedenciaMinima = intervalo.antecedenciaMinimaEmMinutos ?? ANTECEDENCIA_MINIMA_EM_MINUTOS;
  if (inicio < agora + antecedenciaMinima * UM_MINUTO_EM_MILISSEGUNDOS) {
    return 'antecedencia';
  }
  if (fim > limiteDaAgenda(intervalo.agora, intervalo.fusoHorario).getTime()) {
    return 'alem_do_limite';
  }
  const dataDoInicio = dataEHorarioNoFusoDaOficina(intervalo.inicio, intervalo.fusoHorario).data;
  const faixas = faixasEfetivasDoDia(dataDoInicio, intervalo.fusoHorario, intervalo.semana, intervalo.bloqueios);
  if (!faixas.some((faixa) => faixa.inicio <= inicio && fim <= faixa.fim)) {
    return 'fora_do_funcionamento';
  }
  if (!intervalo.ignorarCapacidade && maiorOcupacaoNoIntervalo(inicio, fim, intervalo.agendamentosQueOcupamVaga) >= intervalo.capacidade) {
    return 'sem_vaga';
  }
  return null;
}

/**
 * Quantos agendamentos estão acontecendo ao mesmo tempo, no pico, dentro de [inicio, fim).
 * Varredura de eventos: cada agendamento (recortado ao intervalo) soma 1 no início e tira 1
 * no fim; no mesmo instante, as saídas vêm antes das entradas (fim exclusivo). Contar só
 * "quantos se cruzam com o intervalo" recusaria, por exemplo, um carro que entra quando outro sai.
 */
function maiorOcupacaoNoIntervalo(inicio: number, fim: number, agendamentos: PeriodoOcupado[]): number {
  const eventos: { instante: number; variacao: 1 | -1 }[] = [];
  for (const agendamento of agendamentos) {
    const entrada = Math.max(agendamento.inicio.getTime(), inicio);
    const saida = Math.min(agendamento.fim.getTime(), fim);
    if (entrada < saida) {
      eventos.push({ instante: entrada, variacao: 1 }, { instante: saida, variacao: -1 });
    }
  }
  eventos.sort((primeiro, segundo) => primeiro.instante - segundo.instante || primeiro.variacao - segundo.variacao);
  let ocupacaoAtual = 0;
  let maiorOcupacao = 0;
  for (const evento of eventos) {
    ocupacaoAtual += evento.variacao;
    maiorOcupacao = Math.max(maiorOcupacao, ocupacaoAtual);
  }
  return maiorOcupacao;
}

/**
 * Os horários livres de cada dia de dataInicio a dataFim (inclusive): os inícios da grade
 * (de 30 em 30 minutos a partir do início de cada faixa efetiva) em que um serviço de
 * duracaoMinutos passa em intervaloEstaDisponivel. Dias sem horário livre vêm com a lista vazia.
 */
export function calcularHorariosDisponiveis(periodo: PeriodoParaCalcular): DiaComHorariosDisponiveis[] {
  const duracaoEmMilissegundos = periodo.duracaoMinutos * UM_MINUTO_EM_MILISSEGUNDOS;
  const passoDaGrade = INTERVALO_DA_GRADE_EM_MINUTOS * UM_MINUTO_EM_MILISSEGUNDOS;
  const dias: DiaComHorariosDisponiveis[] = [];
  // Datas "AAAA-MM-DD" se comparam como texto.
  for (let data = periodo.dataInicio; data <= periodo.dataFim; data = somarDias(data, 1)) {
    const horarios: HorarioDisponivel[] = [];
    for (const faixa of faixasEfetivasDoDia(data, periodo.fusoHorario, periodo.semana, periodo.bloqueios)) {
      for (let inicio = faixa.inicio; inicio + duracaoEmMilissegundos <= faixa.fim; inicio += passoDaGrade) {
        const intervalo = { ...periodo, inicio: new Date(inicio), fim: new Date(inicio + duracaoEmMilissegundos) };
        if (intervaloEstaDisponivel(intervalo)) {
          horarios.push({
            horario: dataEHorarioNoFusoDaOficina(intervalo.inicio, periodo.fusoHorario).horario,
            inicio: intervalo.inicio,
            fim: intervalo.fim,
          });
        }
      }
    }
    dias.push({ data, diaSemana: new Date(`${data}T00:00:00Z`).getUTCDay(), horarios });
  }
  return dias;
}
