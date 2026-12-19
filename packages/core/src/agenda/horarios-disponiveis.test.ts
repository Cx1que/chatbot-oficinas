import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { instanteNoFusoDaOficina } from './fuso-horario.ts';
import type { SemanaDeFuncionamento } from './horarios-funcionamento.ts';
import {
  ANTECEDENCIA_MINIMA_EM_MINUTOS,
  calcularHorariosDisponiveis,
  DIAS_MAXIMOS_A_FRENTE,
  DURACAO_PADRAO_EM_MINUTOS,
  INTERVALO_DA_GRADE_EM_MINUTOS,
  intervaloEstaDisponivel,
  motivoDaIndisponibilidade,
  STATUS_DE_AGENDAMENTO,
  STATUS_QUE_OCUPAM_VAGA,
  statusOcupaVaga,
  type AgendaDaOficina,
  type PeriodoOcupado,
} from './horarios-disponiveis.ts';

const SAO_PAULO = 'America/Sao_Paulo';
const MANAUS = 'America/Manaus';
/** 2027-03-01 é uma segunda-feira. */
const SEGUNDA = '2027-03-01';
const DOMINGO_SEGUINTE = '2027-03-07';
const MANHA_E_TARDE = [
  { abertura: '08:00', fechamento: '12:00' },
  { abertura: '13:00', fechamento: '18:00' },
];
/** Segunda a sexta 08–12 e 13–18; sábado 08–12; domingo fechado. */
const SEMANA_COMUM: SemanaDeFuncionamento = {
  dias: [0, 1, 2, 3, 4, 5, 6].map((diaSemana) => ({
    diaSemana,
    faixas: diaSemana === 0 ? [] : diaSemana === 6 ? [{ abertura: '08:00', fechamento: '12:00' }] : MANHA_E_TARDE,
  })),
};

function em(data: string, horario: string, fusoHorario = SAO_PAULO): Date {
  return instanteNoFusoDaOficina(data, horario, fusoHorario);
}

function periodo(data: string, horarioInicio: string, horarioFim: string): PeriodoOcupado {
  return { inicio: em(data, horarioInicio), fim: em(data, horarioFim) };
}

/** Domingo ao meio-dia, véspera da segunda: a antecedência não atrapalha. */
const AGENDA_LIVRE: AgendaDaOficina = {
  agora: em('2027-02-28', '12:00'),
  fusoHorario: SAO_PAULO,
  semana: SEMANA_COMUM,
  bloqueios: [],
  agendamentosQueOcupamVaga: [],
  capacidade: 1,
};

function horariosDoDia(duracaoMinutos: number, agenda: Partial<AgendaDaOficina> = {}, data = SEGUNDA): string[] {
  const [dia] = calcularHorariosDisponiveis({ ...AGENDA_LIVRE, ...agenda, dataInicio: data, dataFim: data, duracaoMinutos });
  return dia!.horarios.map((horarioDisponivel) => horarioDisponivel.horario);
}

function cabe(data: string, horarioInicio: string, horarioFim: string, agenda: Partial<AgendaDaOficina> = {}): boolean {
  return intervaloEstaDisponivel({ ...AGENDA_LIVRE, ...agenda, inicio: em(data, horarioInicio), fim: em(data, horarioFim) });
}

describe('horários disponíveis (#31)', () => {
  it('constantes das regras', () => {
    assert.equal(INTERVALO_DA_GRADE_EM_MINUTOS, 30);
    assert.equal(DURACAO_PADRAO_EM_MINUTOS, 60);
    assert.equal(ANTECEDENCIA_MINIMA_EM_MINUTOS, 60);
    assert.equal(DIAS_MAXIMOS_A_FRENTE, 30);
  });

  describe('grade', () => {
    it('faixas 08–12 e 13–18, serviço de 30 min: 08:00…11:30 e 13:00…17:30', () => {
      assert.deepEqual(horariosDoDia(30), [
        '08:00', '08:30', '09:00', '09:30', '10:00', '10:30', '11:00', '11:30',
        '13:00', '13:30', '14:00', '14:30', '15:00', '15:30', '16:00', '16:30', '17:00', '17:30',
      ]);
    });

    it('serviço de 120 min: até 10:00 de manhã e até 16:00 à tarde (cabe inteiro na faixa)', () => {
      assert.deepEqual(horariosDoDia(120), ['08:00', '08:30', '09:00', '09:30', '10:00', '13:00', '13:30', '14:00', '14:30', '15:00', '15:30', '16:00']);
    });

    it('serviço maior que as faixas: nenhum horário', () => {
      assert.deepEqual(horariosDoDia(301), []);
    });

    it('cada horário traz o início e o fim como instantes', () => {
      const [dia] = calcularHorariosDisponiveis({ ...AGENDA_LIVRE, dataInicio: SEGUNDA, dataFim: SEGUNDA, duracaoMinutos: 40 });
      assert.equal(dia!.data, SEGUNDA);
      assert.equal(dia!.diaSemana, 1);
      assert.deepEqual(dia!.horarios[0], { horario: '08:00', inicio: em(SEGUNDA, '08:00'), fim: em(SEGUNDA, '08:40') });
    });

    it('não atravessa o almoço nem o fechamento', () => {
      assert.equal(cabe(SEGUNDA, '11:30', '13:30'), false);
      assert.equal(cabe(SEGUNDA, '17:30', '18:30'), false);
      assert.equal(cabe(SEGUNDA, '11:00', '12:00'), true);
    });

    it('fim antes do início, ou igual: indisponível', () => {
      assert.equal(cabe(SEGUNDA, '10:00', '10:00'), false);
      assert.equal(cabe(SEGUNDA, '10:00', '09:00'), false);
    });
  });

  describe('antecedência e limite de dias', () => {
    it('agora 09:10: o primeiro horário é 10:30 (10:00 começaria antes de agora + 60 min)', () => {
      assert.equal(horariosDoDia(30, { agora: em(SEGUNDA, '09:10') })[0], '10:30');
      assert.equal(cabe(SEGUNDA, '10:10', '10:40', { agora: em(SEGUNDA, '09:10') }), true, 'exatamente agora + 60 min');
      assert.equal(cabe(SEGUNDA, '10:09', '10:39', { agora: em(SEGUNDA, '09:10') }), false);
    });

    it('até o fim do dia de hoje + 30 dias, no fuso da oficina', () => {
      // Hoje é 2027-02-28: o último dia é 2027-03-30 (terça); 2027-03-31 já passa do limite.
      const dias = calcularHorariosDisponiveis({ ...AGENDA_LIVRE, dataInicio: '2027-03-30', dataFim: '2027-03-31', duracaoMinutos: 30 });
      assert.equal(dias[0]!.horarios.at(-1)!.horario, '17:30');
      assert.deepEqual(dias[1], { data: '2027-03-31', diaSemana: 3, horarios: [] });
    });

    it('dia sem faixa (domingo): lista vazia, mas o dia aparece', () => {
      const dias = calcularHorariosDisponiveis({ ...AGENDA_LIVRE, dataInicio: '2027-03-06', dataFim: DOMINGO_SEGUINTE, duracaoMinutos: 30 });
      assert.deepEqual(
        dias.map((dia) => [dia.data, dia.diaSemana, dia.horarios.length]),
        [
          ['2027-03-06', 6, 8],
          [DOMINGO_SEGUINTE, 0, 0],
        ],
      );
    });
  });

  describe('bloqueios', () => {
    it('a partir das 15:00: à tarde só até 14:30', () => {
      const bloqueios = [{ inicio: em(SEGUNDA, '15:00'), fim: em('2027-03-02', '00:00') }];
      assert.deepEqual(horariosDoDia(30, { bloqueios }).slice(8), ['13:00', '13:30', '14:00', '14:30']);
    });

    it('no meio (09:00–11:00): a manhã fica 08:00, 08:30, 11:00 e 11:30', () => {
      const bloqueios = [periodo(SEGUNDA, '09:00', '11:00')];
      assert.deepEqual(horariosDoDia(30, { bloqueios }).slice(0, 4), ['08:00', '08:30', '11:00', '11:30']);
      assert.equal(cabe(SEGUNDA, '08:30', '09:30', { bloqueios }), false, 'não atravessa o bloqueio');
    });

    it('o dia inteiro: nenhum horário', () => {
      assert.deepEqual(horariosDoDia(30, { bloqueios: [{ inicio: em(SEGUNDA, '00:00'), fim: em('2027-03-02', '00:00') }] }), []);
    });
  });

  describe('capacidade (vagas)', () => {
    const agendamentoDas9As940 = [periodo(SEGUNDA, '09:00', '09:40')];

    it('capacidade 1, agendamento das 09:00 às 09:40: 09:00 e 09:30 ocupados; 08:30 livre (termina 09:00, fim exclusivo)', () => {
      const manha = horariosDoDia(30, { agendamentosQueOcupamVaga: agendamentoDas9As940 }).slice(0, 6);
      assert.deepEqual(manha, ['08:00', '08:30', '10:00', '10:30', '11:00', '11:30']);
    });

    it('capacidade 2: os mesmos horários ficam livres', () => {
      assert.deepEqual(horariosDoDia(30, { agendamentosQueOcupamVaga: agendamentoDas9As940, capacidade: 2 }), horariosDoDia(30));
    });

    it('capacidade 2, alinhamento 09:00–09:40 e balanceamento 09:00–09:15: um de 40 min às 09:15 cabe; com outro carro às 09:30, não', () => {
      const alinhamentoEBalanceamento = [periodo(SEGUNDA, '09:00', '09:40'), periodo(SEGUNDA, '09:00', '09:15')];
      assert.equal(cabe(SEGUNDA, '09:15', '09:55', { capacidade: 2, agendamentosQueOcupamVaga: alinhamentoEBalanceamento }), true);
      // O balanceamento termina às 09:15 (fim exclusivo): entre 09:15 e 09:55, no pico, só o alinhamento.
      const comOutroCarro = [...alinhamentoEBalanceamento, periodo(SEGUNDA, '09:30', '10:10')];
      assert.equal(cabe(SEGUNDA, '09:15', '09:55', { capacidade: 2, agendamentosQueOcupamVaga: comOutroCarro }), false);
    });

    it('conta o pico ao mesmo tempo, não quantos se cruzam com o intervalo inteiro', () => {
      // Capacidade 2: um carro das 08:00 às 09:00 e outro das 09:00 às 10:00 nunca estão juntos.
      const umDepoisDoOutro = [periodo(SEGUNDA, '08:00', '09:00'), periodo(SEGUNDA, '09:00', '10:00')];
      assert.equal(cabe(SEGUNDA, '08:00', '10:00', { capacidade: 2, agendamentosQueOcupamVaga: umDepoisDoOutro }), true);
      assert.equal(cabe(SEGUNDA, '08:00', '10:00', { capacidade: 1, agendamentosQueOcupamVaga: umDepoisDoOutro }), false);
    });
  });

  it('status: cancelado, concluido e nao_compareceu não ocupam vaga; os outros ocupam', () => {
    assert.deepEqual(
      STATUS_DE_AGENDAMENTO.filter((status) => !statusOcupaVaga(status)),
      ['concluido', 'cancelado', 'nao_compareceu'],
    );
    assert.deepEqual([...STATUS_QUE_OCUPAM_VAGA], ['agendado', 'confirmado', 'em_andamento', 'aguardando_aprovacao']);
    assert.equal(statusOcupaVaga('inventado'), false);
  });

  it('fuso America/Manaus: a grade é lida no relógio da oficina', () => {
    const agendaEmManaus = { fusoHorario: MANAUS, agora: em('2027-02-28', '12:00', MANAUS) };
    const [dia] = calcularHorariosDisponiveis({ ...AGENDA_LIVRE, ...agendaEmManaus, dataInicio: SEGUNDA, dataFim: SEGUNDA, duracaoMinutos: 60 });
    assert.deepEqual(dia!.horarios[0], { horario: '08:00', inicio: new Date('2027-03-01T12:00:00Z'), fim: new Date('2027-03-01T13:00:00Z') });
    assert.equal(dia!.horarios.at(-1)!.horario, '17:00');
  });

  describe('opções do painel (#31) e o motivo da recusa', () => {
    const AGORA_SEGUNDA_09_10 = em(SEGUNDA, '09:10');
    const OCUPADO_09_10 = [periodo(SEGUNDA, '09:00', '10:00')];

    function motivo(horarioInicio: string, horarioFim: string, agenda: Partial<AgendaDaOficina> = {}, opcoes = {}, data = SEGUNDA) {
      return motivoDaIndisponibilidade({ ...AGENDA_LIVRE, ...agenda, ...opcoes, inicio: em(data, horarioInicio), fim: em(data, horarioFim) });
    }

    it('cada parte da regra tem o seu motivo; disponível = null (e intervaloEstaDisponivel = true)', () => {
      assert.equal(motivo('09:00', '09:00'), 'intervalo_invalido');
      assert.equal(motivo('09:00', '09:30', { agora: AGORA_SEGUNDA_09_10 }), 'passado');
      assert.equal(motivo('09:30', '10:00', { agora: AGORA_SEGUNDA_09_10 }), 'antecedencia');
      assert.equal(motivo('09:00', '09:30', {}, {}, '2027-04-01'), 'alem_do_limite');
      assert.equal(motivo('11:30', '12:30'), 'fora_do_funcionamento');
      assert.equal(motivo('09:00', '09:30', { agendamentosQueOcupamVaga: OCUPADO_09_10 }), 'sem_vaga');
      assert.equal(motivo('10:00', '10:30', { agendamentosQueOcupamVaga: OCUPADO_09_10 }), null);
      assert.equal(cabe(SEGUNDA, '10:00', '10:30', { agendamentosQueOcupamVaga: OCUPADO_09_10 }), true);
    });

    it('antecedência 0: vale daqui a 10 minutos, mas nunca no passado', () => {
      assert.equal(motivo('09:20', '09:50', { agora: AGORA_SEGUNDA_09_10 }, { antecedenciaMinimaEmMinutos: 0 }), null);
      assert.equal(motivo('09:00', '09:30', { agora: AGORA_SEGUNDA_09_10 }, { antecedenciaMinimaEmMinutos: 0 }), 'passado');
    });

    it('encaixe (ignorarCapacidade): passa da capacidade, mas continua exigindo funcionamento, bloqueio e limite de dias', () => {
      const encaixe = { ignorarCapacidade: true };
      const ocupada = { agendamentosQueOcupamVaga: OCUPADO_09_10 };
      assert.equal(motivo('09:00', '09:30', ocupada, encaixe), null);
      assert.equal(motivo('11:30', '12:30', ocupada, encaixe), 'fora_do_funcionamento');
      assert.equal(motivo('09:00', '09:30', { ...ocupada, bloqueios: [periodo(SEGUNDA, '08:00', '12:00')] }, encaixe), 'fora_do_funcionamento');
      assert.equal(motivo('09:00', '09:30', ocupada, encaixe, '2027-04-01'), 'alem_do_limite');
    });

    it('sem as opções, a regra do bot: a antecedência mínima e as vagas valem', () => {
      assert.equal(cabe(SEGUNDA, '09:30', '10:00', { agora: AGORA_SEGUNDA_09_10 }), false);
      assert.equal(cabe(SEGUNDA, '09:00', '09:30', { agendamentosQueOcupamVaga: OCUPADO_09_10 }), false);
    });
  });
});
