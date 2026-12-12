import { EXIGE_LOGIN, PARAMETRO_ID, RESPOSTAS_DE_ERRO } from './comuns.ts';

const TAG = ['Clientes'];

export const ESQUEMA_CLIENTE_COM_VEICULOS = {
  type: 'object',
  description: 'Cliente da oficina com os veículos. Cliente anonimizado (LGPD) vem com nome, telefone e placa nulos.',
  properties: {
    id: { type: 'string', description: 'UUID do cliente.' },
    nome: { type: ['string', 'null'], description: 'Nome do perfil do WhatsApp ou corrigido pela oficina.' },
    telefoneWhatsapp: { type: ['string', 'null'], description: 'wa_id do WhatsApp, só dígitos.' },
    criadoEm: { type: 'string', format: 'date-time', description: 'Primeira mensagem do cliente para a oficina.' },
    veiculos: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'UUID do veículo.' },
          modelo: { type: 'string' },
          ano: { type: ['integer', 'null'] },
          placa: { type: ['string', 'null'] },
        },
      },
    },
  },
  examples: [
    {
      id: '9a7b6c5d-4e3f-4a1b-8c2d-0e1f2a3b4c5d',
      nome: 'João Pereira',
      telefoneWhatsapp: '5511988887777',
      criadoEm: '2026-12-10T14:32:00.000Z',
      veiculos: [{ id: '1b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e', modelo: 'Gol', ano: 2015, placa: 'ABC1D23' }],
    },
  ],
} as const;

export const ESQUEMA_ROTA_LER_CLIENTE = {
  summary: 'Detalhe do cliente com os veículos',
  description: 'Dono e mecânico. Só clientes da oficina do usuário; de outra oficina, inexistente ou id inválido: 404.',
  tags: TAG,
  security: EXIGE_LOGIN,
  params: PARAMETRO_ID,
  response: {
    200: ESQUEMA_CLIENTE_COM_VEICULOS,
    401: RESPOSTAS_DE_ERRO.naoAutenticado,
    403: RESPOSTAS_DE_ERRO.semPermissao,
    404: RESPOSTAS_DE_ERRO.naoEncontrado,
  },
} as const;
