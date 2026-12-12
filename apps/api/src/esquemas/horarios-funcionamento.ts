import { MAXIMO_DE_FAIXAS_POR_DIA, PADRAO_DE_HORARIO, QUANTIDADE_DE_DIAS_DA_SEMANA } from '@oficinabot/core';
import { EXIGE_LOGIN, RESPOSTAS_DE_ERRO } from './comuns.ts';

const TAG = ['Agenda'];

const COMO_FUNCIONA_A_SEMANA =
  'A semana vem sempre com os 7 dias (diaSemana de 0 = domingo a 6 = sábado). Cada dia tem uma lista de faixas de horário em que a oficina atende, ' +
  'em texto "HH:MM" (sem segundos), ordenadas pela abertura. O intervalo (ex.: almoço) é o espaço entre duas faixas: 08:00–12:00 e 13:00–18:00. ' +
  'Dia com faixas [] é dia fechado.';

const EXEMPLO_DE_SEMANA = {
  dias: [
    { diaSemana: 0, faixas: [] },
    { diaSemana: 1, faixas: [{ abertura: '08:00', fechamento: '12:00' }, { abertura: '13:00', fechamento: '18:00' }] },
    { diaSemana: 2, faixas: [{ abertura: '08:00', fechamento: '12:00' }, { abertura: '13:00', fechamento: '18:00' }] },
    { diaSemana: 3, faixas: [{ abertura: '08:00', fechamento: '12:00' }, { abertura: '13:00', fechamento: '18:00' }] },
    { diaSemana: 4, faixas: [{ abertura: '08:00', fechamento: '12:00' }, { abertura: '13:00', fechamento: '18:00' }] },
    { diaSemana: 5, faixas: [{ abertura: '08:00', fechamento: '12:00' }, { abertura: '13:00', fechamento: '18:00' }] },
    { diaSemana: 6, faixas: [{ abertura: '08:00', fechamento: '12:00' }] },
  ],
};

const ESQUEMA_DA_SEMANA = {
  type: 'object',
  description: `Horário de funcionamento da oficina. ${COMO_FUNCIONA_A_SEMANA}`,
  properties: {
    dias: {
      type: 'array',
      description: 'Os 7 dias, de 0 (domingo) a 6 (sábado), nessa ordem.',
      items: {
        type: 'object',
        properties: {
          diaSemana: { type: 'integer', description: '0 = domingo, 1 = segunda-feira ... 6 = sábado.' },
          faixas: {
            type: 'array',
            description: 'Faixas do dia, ordenadas pela abertura; vazia = dia fechado.',
            items: {
              type: 'object',
              properties: {
                abertura: { type: 'string', description: 'Início da faixa, "HH:MM".' },
                fechamento: { type: 'string', description: 'Fim da faixa, "HH:MM".' },
              },
            },
          },
        },
      },
    },
  },
  examples: [EXEMPLO_DE_SEMANA],
} as const;

// O esquema confere o formato (7 dias, até 3 faixas, HH:MM e nenhum campo extra);
// dia repetido, abertura antes do fechamento e faixas sobrepostas ficam no core,
// com mensagens em português que citam o dia.
const ESQUEMA_DO_HORARIO = {
  type: 'string',
  pattern: PADRAO_DE_HORARIO,
  description: 'Horário "HH:MM", de 00:00 a 23:59, com zero à esquerda e sem segundos.',
} as const;

const CORPO_DA_SEMANA = {
  type: 'object',
  additionalProperties: false,
  required: ['dias'],
  properties: {
    dias: {
      type: 'array',
      minItems: QUANTIDADE_DE_DIAS_DA_SEMANA,
      maxItems: QUANTIDADE_DE_DIAS_DA_SEMANA,
      description: 'Os 7 dias da semana, cada diaSemana de 0 a 6 uma vez (em qualquer ordem).',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['diaSemana', 'faixas'],
        properties: {
          diaSemana: { type: 'integer', minimum: 0, maximum: 6, description: '0 = domingo, 1 = segunda-feira ... 6 = sábado.', examples: [1] },
          faixas: {
            type: 'array',
            maxItems: MAXIMO_DE_FAIXAS_POR_DIA,
            description: `Até ${MAXIMO_DE_FAIXAS_POR_DIA} faixas no dia, em qualquer ordem (voltam ordenadas); [] = dia fechado.`,
            examples: [[{ abertura: '08:00', fechamento: '12:00' }, { abertura: '13:00', fechamento: '18:00' }]],
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['abertura', 'fechamento'],
              properties: {
                abertura: { ...ESQUEMA_DO_HORARIO, examples: ['08:00'] },
                fechamento: { ...ESQUEMA_DO_HORARIO, examples: ['12:00'] },
              },
            },
          },
        },
      },
    },
  },
  examples: [EXEMPLO_DE_SEMANA],
} as const;

export const ESQUEMA_ROTA_BUSCAR_HORARIOS_DE_FUNCIONAMENTO = {
  summary: 'Horário de funcionamento da semana',
  description: `Dono e mecânico. ${COMO_FUNCIONA_A_SEMANA} Oficina que ainda não cadastrou horário recebe os 7 dias com faixas [].`,
  tags: TAG,
  security: EXIGE_LOGIN,
  response: {
    200: ESQUEMA_DA_SEMANA,
    401: RESPOSTAS_DE_ERRO.naoAutenticado,
    403: RESPOSTAS_DE_ERRO.semPermissao,
  },
} as const;

export const ESQUEMA_ROTA_SUBSTITUIR_HORARIOS_DE_FUNCIONAMENTO = {
  summary: 'Substitui o horário de funcionamento da semana inteira',
  description:
    `Só o dono. O corpo traz a semana inteira, e ela substitui a anterior de uma vez: faixa que não vier é apagada (não é uma alteração parcial). ${COMO_FUNCIONA_A_SEMANA} ` +
    `Regras: os 7 dias, cada um uma vez; até ${MAXIMO_DE_FAIXAS_POR_DIA} faixas por dia; horários "HH:MM" de 00:00 a 23:59; abertura antes do fechamento (faixa que passa da meia-noite não é aceita); ` +
    'no mesmo dia, as faixas não podem se sobrepor nem se encostar (08:00–12:00 e 12:00–18:00 é uma faixa só, 08:00–18:00). ' +
    'Qualquer regra violada responde 400 e nada muda. oficinaId ou qualquer outro campo no corpo responde 400. Responde a semana gravada.',
  tags: TAG,
  security: EXIGE_LOGIN,
  body: CORPO_DA_SEMANA,
  response: {
    200: { ...ESQUEMA_DA_SEMANA, description: 'Semana gravada, no mesmo formato do GET.' },
    400: RESPOSTAS_DE_ERRO.validacao(
      'Formato fora do esquema, dia repetido, faixas sobrepostas ou encostadas, ou abertura depois do fechamento. Ex.: { "mensagem": "Segunda-feira: as faixas 08:00–12:00 e 11:00–14:00 se sobrepõem" }.',
    ),
    401: RESPOSTAS_DE_ERRO.naoAutenticado,
    403: RESPOSTAS_DE_ERRO.semPermissao,
  },
} as const;
