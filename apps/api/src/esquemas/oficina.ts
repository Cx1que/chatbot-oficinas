import {
  CAPACIDADE_MAXIMA_DE_ATENDIMENTOS,
  CAPACIDADE_MINIMA_DE_ATENDIMENTOS,
  FUSO_HORARIO_PADRAO,
  FUSOS_HORARIOS_DO_BRASIL,
  NICHOS_DE_OFICINA,
} from '@oficinabot/core';
import { EXIGE_LOGIN, RESPOSTAS_DE_ERRO } from './comuns.ts';

const TAG = ['Oficina'];

export const ESQUEMA_DADOS_DA_OFICINA = {
  type: 'object',
  description: 'Dados da oficina do usuário. Os campos de conexão com o WhatsApp não aparecem.',
  properties: {
    id: { type: 'string', description: 'UUID da oficina.' },
    nome: { type: 'string' },
    nichos: { type: 'array', items: { type: 'string', enum: NICHOS_DE_OFICINA }, description: 'Pelo menos um nicho.' },
    endereco: { type: ['string', 'null'] },
    formasPagamento: { type: ['string', 'null'], description: 'Texto livre, ex.: "Pix, cartão e dinheiro".' },
    capacidadeAtendimentosSimultaneos: { type: 'integer', description: 'Quantos carros a oficina atende ao mesmo tempo.' },
    fusoHorario: {
      type: 'string',
      enum: FUSOS_HORARIOS_DO_BRASIL,
      description: `Fuso horário IANA da oficina (padrão ${FUSO_HORARIO_PADRAO}). O horário de funcionamento é lido nesse fuso.`,
    },
    botAtivo: { type: 'boolean', description: 'Se o bot está respondendo os clientes.' },
  },
  examples: [
    {
      id: '2b8e4c1d-7a3f-4b9e-8c6d-1e2f3a4b5c6d',
      nome: 'Borracharia da Bia',
      nichos: ['borracharia', 'mecanica'],
      endereco: 'Rua das Flores, 120 - Centro',
      formasPagamento: 'Pix, cartão e dinheiro',
      capacidadeAtendimentosSimultaneos: 2,
      fusoHorario: 'America/Sao_Paulo',
      botAtivo: true,
    },
  ],
} as const;

export const ESQUEMA_ROTA_LER_OFICINA = {
  summary: 'Dados da oficina do usuário logado',
  description: 'Dono e mecânico. A oficina vem do login, nunca da URL. Inclui o fuso horário (fusoHorario), em que o horário de funcionamento é lido. super_admin recebe 403.',
  tags: TAG,
  security: EXIGE_LOGIN,
  response: {
    200: ESQUEMA_DADOS_DA_OFICINA,
    401: RESPOSTAS_DE_ERRO.naoAutenticado,
    403: RESPOSTAS_DE_ERRO.semPermissao,
    404: RESPOSTAS_DE_ERRO.naoEncontrado,
  },
} as const;

export const ESQUEMA_ROTA_ALTERAR_OFICINA = {
  summary: 'Altera nome, nichos, endereço, formas de pagamento, capacidade de atendimentos e fuso horário da oficina',
  description:
    'Só o dono. Campo ausente não muda; null apaga endereço ou formas de pagamento. Nome não pode ficar vazio. Nichos: 1 ou mais, sem repetição. ' +
    `capacidadeAtendimentosSimultaneos é quantos carros a oficina atende ao mesmo tempo, um inteiro de ${CAPACIDADE_MINIMA_DE_ATENDIMENTOS} a ${CAPACIDADE_MAXIMA_DE_ATENDIMENTOS} (null, texto ou fração respondem 400): ` +
    'um horário fica livre para agendar enquanto os agendamentos que se cruzam com ele forem menos que a capacidade. Diminuir a capacidade não cancela agendamentos já feitos. ' +
    `fusoHorario é o fuso IANA da oficina, um dos fusos do Brasil (padrão ${FUSO_HORARIO_PADRAO}; fora da lista ou null respondem 400): o horário de funcionamento é lido nesse fuso. ` +
    'Mudar o fuso não altera agendamentos e bloqueios já gravados, que são instantes. ' +
    'Qualquer outro campo (ex.: oficinaId, ativa) responde 400.',
  tags: TAG,
  security: EXIGE_LOGIN,
  // additionalProperties: false recusa (400) qualquer campo fora destes, como
  // oficinaId, ativa ou whatsapp_phone_number_id. Ver ajv em app.ts.
  body: {
    type: 'object',
    additionalProperties: false,
    minProperties: 1,
    properties: {
      nome: { type: 'string', minLength: 1, maxLength: 200, description: 'Nome da oficina.', examples: ['Borracharia da Bia'] },
      // 1 ou mais nichos válidos, sem repetição (o core confere de novo).
      nichos: {
        type: 'array',
        minItems: 1,
        uniqueItems: true,
        items: { type: 'string', enum: NICHOS_DE_OFICINA },
        description: 'Nichos em que a oficina atua; define o catálogo padrão sugerido.',
        examples: [['borracharia', 'mecanica']],
      },
      endereco: { type: ['string', 'null'], maxLength: 500, description: 'null apaga.', examples: ['Rua das Flores, 120 - Centro'] },
      formasPagamento: { type: ['string', 'null'], maxLength: 500, description: 'null apaga.', examples: ['Pix, cartão e dinheiro'] },
      capacidadeAtendimentosSimultaneos: {
        type: 'integer',
        minimum: CAPACIDADE_MINIMA_DE_ATENDIMENTOS,
        maximum: CAPACIDADE_MAXIMA_DE_ATENDIMENTOS,
        description: `Quantos carros a oficina atende ao mesmo tempo, de ${CAPACIDADE_MINIMA_DE_ATENDIMENTOS} a ${CAPACIDADE_MAXIMA_DE_ATENDIMENTOS}. Não pode ser null.`,
        examples: [2],
      },
      fusoHorario: {
        type: 'string',
        enum: FUSOS_HORARIOS_DO_BRASIL,
        description: 'Fuso horário IANA da oficina; só fusos do Brasil. Não pode ser null.',
        examples: ['America/Manaus'],
      },
    },
  },
  response: {
    200: { ...ESQUEMA_DADOS_DA_OFICINA, description: 'Dados atualizados.' },
    400: RESPOSTAS_DE_ERRO.validacao(`Campo não permitido, corpo vazio, nome vazio, nichos inválidos, capacidade fora de ${CAPACIDADE_MINIMA_DE_ATENDIMENTOS} a ${CAPACIDADE_MAXIMA_DE_ATENDIMENTOS} ou fuso que não é do Brasil.`),
    401: RESPOSTAS_DE_ERRO.naoAutenticado,
    403: RESPOSTAS_DE_ERRO.semPermissao,
    404: RESPOSTAS_DE_ERRO.naoEncontrado,
  },
} as const;
