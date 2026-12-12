import { DURACAO_MAXIMA_DO_BLOQUEIO_EM_DIAS, PADRAO_DE_DATA, PADRAO_DE_HORARIO, TAMANHO_MAXIMO_DO_MOTIVO_DO_BLOQUEIO } from '@oficinabot/core';
import { EXIGE_LOGIN, PARAMETRO_ID, RESPOSTAS_DE_ERRO, semCorpo } from './comuns.ts';

const TAG = ['Agenda'];

const COMO_FUNCIONA_O_BLOQUEIO =
  'Bloqueios são feriados, folgas e horários em que a oficina não atende. Datas "AAAA-MM-DD" e horários "HH:MM" são da oficina, no fuso dela (fusoHorario do GET /oficina). ' +
  'O fim é exclusivo: o bloqueio vale do início até antes do fim. Bloqueios podem se sobrepor. ' +
  'O motivo é interno: o bot não mostra ao cliente.';

const EXEMPLO_DE_BLOQUEIO = {
  id: '6c1f2e3d-4b5a-4c9d-8e7f-0a1b2c3d4e5f',
  dataInicio: '2026-12-25',
  horarioInicio: null,
  dataFim: '2026-12-25',
  horarioFim: null,
  motivo: 'Natal',
  inicio: '2026-12-25T03:00:00.000Z',
  fim: '2026-12-26T03:00:00.000Z',
};

export const ESQUEMA_BLOQUEIO_DA_AGENDA = {
  type: 'object',
  description:
    'Bloqueio como o dono digitou, no fuso atual da oficina, e os instantes gravados. horarioInicio null: começa às 00:00 de dataInicio. horarioFim null: vai até o fim do dia dataFim.',
  properties: {
    id: { type: 'string', description: 'UUID do bloqueio.' },
    dataInicio: { type: 'string', description: 'Data do início, "AAAA-MM-DD".' },
    horarioInicio: { type: ['string', 'null'], description: 'Horário do início, "HH:MM"; null quando começa às 00:00.' },
    dataFim: { type: 'string', description: 'Último dia do bloqueio, "AAAA-MM-DD".' },
    horarioFim: { type: ['string', 'null'], description: 'Horário do fim, "HH:MM" (exclusivo); null quando vai até o fim do dia dataFim.' },
    motivo: { type: ['string', 'null'], description: 'Interno (o bot não mostra ao cliente); null se não foi informado.' },
    inicio: { type: 'string', format: 'date-time', description: 'Instante do início.' },
    fim: { type: 'string', format: 'date-time', description: 'Instante do fim (exclusivo).' },
  },
  examples: [EXEMPLO_DE_BLOQUEIO],
} as const;

export const ESQUEMA_ROTA_LISTAR_BLOQUEIOS = {
  summary: 'Bloqueios da agenda (feriados, folgas e horários sem atendimento)',
  description: `Dono e mecânico. Sem ?todos, só os que ainda não terminaram (atuais e futuros); com ?todos=true, também os que já terminaram. Ordem: início. ${COMO_FUNCIONA_O_BLOQUEIO}`,
  tags: TAG,
  security: EXIGE_LOGIN,
  querystring: {
    type: 'object',
    properties: {
      todos: { type: 'boolean', description: 'true inclui os bloqueios que já terminaram.', examples: [true] },
    },
  },
  response: {
    200: { type: 'array', items: ESQUEMA_BLOQUEIO_DA_AGENDA, examples: [[EXEMPLO_DE_BLOQUEIO]] },
    400: RESPOSTAS_DE_ERRO.validacao('Valor de ?todos que não é true nem false.'),
    401: RESPOSTAS_DE_ERRO.naoAutenticado,
    403: RESPOSTAS_DE_ERRO.semPermissao,
  },
} as const;

// O esquema confere o formato (data, HH:MM, texto); se a data existe, a ordem, o passado,
// a duração e o tamanho do motivo ficam no core, com mensagens em português.
export const ESQUEMA_ROTA_CRIAR_BLOQUEIO = {
  summary: 'Bloqueia dias ou horários da agenda',
  description:
    `Só o dono. ${COMO_FUNCIONA_O_BLOQUEIO} ` +
    'Só dataInicio é obrigatória: sem horarioInicio, começa às 00:00; sem dataFim, termina no mesmo dia; sem horarioFim, vai até o fim do dia dataFim. ' +
    'Ex.: feriado de um dia: { dataInicio }; "a partir das 15:00": { dataInicio, horarioInicio }; "das 09:00 às 11:00": { dataInicio, horarioInicio, horarioFim }; vários dias: { dataInicio, dataFim }. ' +
    `Regras: fim depois do início; período que já terminou não é aceito (começar no passado e terminar no futuro, sim); até ${DURACAO_MAXIMA_DO_BLOQUEIO_EM_DIAS} dias; ` +
    `motivo até ${TAMANHO_MAXIMO_DO_MOTIVO_DO_BLOQUEIO} caracteres (vazio vira null). Bloquear não cancela agendamentos já feitos. ` +
    'Não há edição: para mudar, exclua e crie de novo. oficinaId, inicio, fim ou qualquer outro campo no corpo responde 400.',
  tags: TAG,
  security: EXIGE_LOGIN,
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['dataInicio'],
    properties: {
      dataInicio: { type: 'string', pattern: PADRAO_DE_DATA, description: 'Primeiro dia, "AAAA-MM-DD".', examples: ['2026-12-20'] },
      horarioInicio: { type: 'string', pattern: PADRAO_DE_HORARIO, description: 'Início, "HH:MM"; ausente = 00:00.', examples: ['15:00'] },
      dataFim: { type: 'string', pattern: PADRAO_DE_DATA, description: 'Último dia, "AAAA-MM-DD"; ausente = dataInicio.', examples: ['2026-12-20'] },
      horarioFim: {
        type: 'string',
        pattern: PADRAO_DE_HORARIO,
        description: 'Fim, "HH:MM" (exclusivo); ausente = fim do dia dataFim.',
        examples: ['18:00'],
      },
      motivo: {
        type: ['string', 'null'],
        maxLength: 500,
        description: `Interno, até ${TAMANHO_MAXIMO_DO_MOTIVO_DO_BLOQUEIO} caracteres (o core confere); null ou vazio: sem motivo.`,
        examples: ['Fecha mais cedo'],
      },
    },
    examples: [
      { dataInicio: '2026-12-20', horarioInicio: '15:00', dataFim: '2026-12-20', horarioFim: '18:00', motivo: 'Fecha mais cedo' },
      { dataInicio: '2026-12-25', motivo: 'Natal' },
      { dataInicio: '2026-12-26', dataFim: '2027-01-02', motivo: 'Férias coletivas' },
    ],
  },
  response: {
    201: { ...ESQUEMA_BLOQUEIO_DA_AGENDA, description: 'Bloqueio criado.' },
    400: RESPOSTAS_DE_ERRO.validacao(
      'Formato fora do esquema, data que não existe, fim antes do início, período que já terminou, mais de 366 dias ou motivo longo. Ex.: { "mensagem": "Este período já terminou" }.',
    ),
    401: RESPOSTAS_DE_ERRO.naoAutenticado,
    403: RESPOSTAS_DE_ERRO.semPermissao,
  },
} as const;

export const ESQUEMA_ROTA_EXCLUIR_BLOQUEIO = {
  summary: 'Exclui um bloqueio da agenda',
  description: 'Só o dono. Exclui de verdade. Outra oficina, inexistente ou id inválido: 404.',
  tags: TAG,
  security: EXIGE_LOGIN,
  params: PARAMETRO_ID,
  response: {
    204: semCorpo('Bloqueio excluído.'),
    401: RESPOSTAS_DE_ERRO.naoAutenticado,
    403: RESPOSTAS_DE_ERRO.semPermissao,
    404: RESPOSTAS_DE_ERRO.naoEncontrado,
  },
} as const;
