import {
  ANTECEDENCIA_MINIMA_EM_MINUTOS,
  DIAS_MAXIMOS_A_FRENTE,
  DIAS_MAXIMOS_POR_CONSULTA,
  DURACAO_PADRAO_EM_MINUTOS,
  INTERVALO_DA_GRADE_EM_MINUTOS,
  PADRAO_DE_DATA,
} from '@oficinabot/core';
import { EXIGE_LOGIN, RESPOSTAS_DE_ERRO } from './comuns.ts';

const TAG = ['Agenda'];

const COMO_OS_HORARIOS_SAO_CALCULADOS =
  'Datas "AAAA-MM-DD" e horários "HH:MM" são da oficina, no fuso dela (fusoHorario do GET /oficina). ' +
  `Os inícios oferecidos vão de ${INTERVALO_DA_GRADE_EM_MINUTOS} em ${INTERVALO_DA_GRADE_EM_MINUTOS} minutos a partir do início de cada faixa efetiva do dia ` +
  '(o horário de funcionamento menos os bloqueios). O serviço precisa caber inteiro numa faixa efetiva: não atravessa o almoço, o fechamento nem um bloqueio. ' +
  `A duração é a do serviço (duracaoEstimadaMinutos), ou ${DURACAO_PADRAO_EM_MINUTOS} minutos se ele não tiver. ` +
  `Nenhum horário começa antes de agora + ${ANTECEDENCIA_MINIMA_EM_MINUTOS} minutos nem termina depois do fim do dia de hoje + ${DIAS_MAXIMOS_A_FRENTE} dias. ` +
  'Vagas: em todo o intervalo do novo agendamento, os agendamentos que ocupam vaga (agendado, confirmado, em_andamento e aguardando_aprovacao) ' +
  'que estão acontecendo ao mesmo tempo precisam ficar abaixo da capacidade da oficina (capacidadeAtendimentosSimultaneos); o fim é exclusivo, ' +
  'então um agendamento que termina às 09:00 não ocupa a vaga de um que começa às 09:00. Concluídos, cancelados e não comparecimentos não ocupam vaga.';

const EXEMPLO_DE_HORARIOS = {
  servicoId: '3f2a1b4c-5d6e-4f70-8a9b-0c1d2e3f4a5b',
  duracaoMinutos: 40,
  dias: [
    {
      data: '2026-12-21',
      diaSemana: 1,
      horarios: [
        { horario: '08:00', inicio: '2026-12-21T11:00:00.000Z', fim: '2026-12-21T11:40:00.000Z' },
        { horario: '08:30', inicio: '2026-12-21T11:30:00.000Z', fim: '2026-12-21T12:10:00.000Z' },
      ],
    },
    { data: '2026-12-22', diaSemana: 2, horarios: [] },
  ],
};

export const ESQUEMA_ROTA_HORARIOS_DISPONIVEIS = {
  summary: 'Horários disponíveis para agendar um serviço',
  description:
    `Dono e mecânico. Os horários livres para o serviço em cada dia de data até dataFim (inclusive; sem dataFim, só data), no máximo ${DIAS_MAXIMOS_POR_CONSULTA} dias, ` +
    `de hoje até hoje + ${DIAS_MAXIMOS_A_FRENTE} dias. Dias sem horário livre vêm com a lista vazia. ${COMO_OS_HORARIOS_SAO_CALCULADOS} ` +
    'Os horários são uma consulta: a vaga só fica garantida quando o agendamento é criado, e a criação confere tudo de novo.',
  tags: TAG,
  security: EXIGE_LOGIN,
  querystring: {
    type: 'object',
    required: ['servicoId', 'data'],
    properties: {
      servicoId: {
        type: 'string',
        description: 'UUID de um serviço ativo da oficina. De outra oficina, inativo, inexistente ou que não é UUID: 404.',
        examples: ['3f2a1b4c-5d6e-4f70-8a9b-0c1d2e3f4a5b'],
      },
      data: { type: 'string', pattern: PADRAO_DE_DATA, description: 'Primeiro dia, "AAAA-MM-DD", de hoje em diante.', examples: ['2026-12-21'] },
      dataFim: {
        type: 'string',
        pattern: PADRAO_DE_DATA,
        description: `Último dia, "AAAA-MM-DD"; ausente = data. Até ${DIAS_MAXIMOS_POR_CONSULTA} dias contando data.`,
        examples: ['2026-12-22'],
      },
    },
  },
  response: {
    200: {
      type: 'object',
      description: 'Os dias do período, em ordem, com os horários livres.',
      properties: {
        servicoId: { type: 'string', description: 'O serviço consultado.' },
        duracaoMinutos: { type: 'integer', description: `Duração usada: a do serviço, ou ${DURACAO_PADRAO_EM_MINUTOS} se ele não tiver.` },
        dias: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              data: { type: 'string', description: '"AAAA-MM-DD", no fuso da oficina.' },
              diaSemana: { type: 'integer', description: '0 = domingo ... 6 = sábado.' },
              horarios: {
                type: 'array',
                description: 'Vazia quando não há horário livre no dia.',
                items: {
                  type: 'object',
                  properties: {
                    horario: { type: 'string', description: '"HH:MM" do início, no fuso da oficina.' },
                    inicio: { type: 'string', format: 'date-time', description: 'Instante do início.' },
                    fim: { type: 'string', format: 'date-time', description: 'Instante do fim (exclusivo): início + duração.' },
                  },
                },
              },
            },
          },
        },
      },
      examples: [EXEMPLO_DE_HORARIOS],
    },
    400: RESPOSTAS_DE_ERRO.validacao(
      `servicoId ou data ausentes, data fora do formato AAAA-MM-DD ou que não existe, data no passado, dataFim antes de data, ` +
        `além de hoje + ${DIAS_MAXIMOS_A_FRENTE} dias ou período de mais de ${DIAS_MAXIMOS_POR_CONSULTA} dias.`,
    ),
    401: RESPOSTAS_DE_ERRO.naoAutenticado,
    403: RESPOSTAS_DE_ERRO.semPermissao,
    404: RESPOSTAS_DE_ERRO.naoEncontrado,
  },
} as const;
