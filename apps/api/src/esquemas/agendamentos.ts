import {
  DIAS_MAXIMOS_A_FRENTE,
  DIAS_MAXIMOS_NA_LISTA_DE_AGENDAMENTOS,
  DURACAO_PADRAO_EM_MINUTOS,
  ORIGENS_DE_AGENDAMENTO,
  PADRAO_DE_DATA,
  PADRAO_DE_HORARIO,
  PADRAO_DE_TELEFONE_WHATSAPP,
  STATUS_DE_AGENDAMENTO,
  TAMANHO_MAXIMO_DA_DESCRICAO_DO_PROBLEMA,
  TAMANHO_MAXIMO_DO_NOME_DO_CLIENTE,
  TRANSICOES_DE_STATUS,
} from '@oficinabot/core';
import { EXIGE_LOGIN, PARAMETRO_ID, RESPOSTAS_DE_ERRO } from './comuns.ts';

const TAG = ['Agenda'];

const DATA_E_HORARIO_NO_FUSO =
  'Datas "AAAA-MM-DD" e horários "HH:MM" são da oficina, no fuso dela (fusoHorario do GET /oficina); inicio e fim são os instantes (ISO 8601, UTC).';

const REGRAS_DO_HORARIO_NO_PAINEL =
  'O horário passa pelas mesmas regras do bot, com a agenda travada e conferida na hora de gravar: o serviço precisa caber inteiro no horário de funcionamento ' +
  `(sem atravessar o almoço, o fechamento ou um bloqueio), terminar até o fim do dia de hoje + ${DIAS_MAXIMOS_A_FRENTE} dias e caber nas vagas ` +
  '(capacidadeAtendimentosSimultaneos). Diferenças do painel: não há antecedência mínima (o dono pode marcar para daqui a 10 minutos), mas o início não pode estar no passado; ' +
  'e, com "encaixe": true, as vagas não contam (marca mesmo com a capacidade completa), mas o funcionamento, os bloqueios e o limite de dias continuam valendo. ' +
  `O fim é o início + a duração do serviço (ou ${DURACAO_PADRAO_EM_MINUTOS} minutos se ele não tiver). A grade de 30 minutos é só a dos horários oferecidos: o painel aceita qualquer HH:MM.`;

const TABELA_DE_TRANSICOES = Object.entries(TRANSICOES_DE_STATUS)
  .map(([de, para]) => `${de} → ${para.length > 0 ? para.join(', ') : 'nenhum (final)'}`)
  .join('; ');

const EXEMPLO_DE_AGENDAMENTO = {
  id: '9b2c4d6e-8f10-4a2b-9c3d-4e5f6a7b8c9d',
  inicio: '2026-12-21T12:00:00.000Z',
  fim: '2026-12-21T12:40:00.000Z',
  data: '2026-12-21',
  horario: '09:00',
  status: 'agendado',
  origem: 'painel',
  descricaoProblema: 'Barulho na roda dianteira',
  cliente: { id: '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d', nome: 'Maria Souza', telefoneWhatsapp: '5511988887777' },
  servico: { id: '3f2a1b4c-5d6e-4f70-8a9b-0c1d2e3f4a5b', nome: 'Alinhamento' },
  veiculoId: null,
  criadoEm: '2026-12-18T14:03:12.000Z',
  atualizadoEm: '2026-12-18T14:03:12.000Z',
};

export const ESQUEMA_AGENDAMENTO = {
  type: 'object',
  description: `O card da agenda. ${DATA_E_HORARIO_NO_FUSO}`,
  properties: {
    id: { type: 'string', description: 'UUID do agendamento.' },
    inicio: { type: 'string', format: 'date-time', description: 'Instante do início.' },
    fim: { type: 'string', format: 'date-time', description: 'Instante do fim (exclusivo): início + a duração do serviço.' },
    data: { type: 'string', description: 'Data do início, "AAAA-MM-DD", no fuso da oficina.' },
    horario: { type: 'string', description: 'Horário do início, "HH:MM", no fuso da oficina.' },
    status: { type: 'string', enum: [...STATUS_DE_AGENDAMENTO], description: `Status. Transições: ${TABELA_DE_TRANSICOES}.` },
    origem: { type: 'string', enum: [...ORIGENS_DE_AGENDAMENTO], description: 'bot: o cliente agendou pelo WhatsApp; painel: alguém da oficina agendou.' },
    descricaoProblema: { type: ['string', 'null'], description: 'O que o cliente contou do problema; null se não foi informado.' },
    cliente: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'UUID do cliente.' },
        nome: { type: ['string', 'null'], description: 'null se o cliente não tem nome (ou foi anonimizado).' },
        telefoneWhatsapp: { type: 'string', description: 'Só dígitos, com o DDI.' },
      },
    },
    servico: {
      type: ['object', 'null'],
      description: 'null se o agendamento não tem serviço.',
      properties: {
        id: { type: 'string', description: 'UUID do serviço.' },
        nome: { type: 'string', description: 'Nome do serviço.' },
      },
    },
    veiculoId: { type: ['string', 'null'], description: 'UUID do veículo; null se não foi informado.' },
    criadoEm: { type: 'string', format: 'date-time', description: 'Quando foi criado.' },
    atualizadoEm: { type: 'string', format: 'date-time', description: 'Última alteração (remarcação ou status).' },
  },
  examples: [EXEMPLO_DE_AGENDAMENTO],
} as const;

const CAMPO_ENCAIXE = {
  type: 'boolean',
  description: 'true: marca mesmo com as vagas ocupadas (ignora a capacidade); o funcionamento, os bloqueios, o passado e o limite de dias continuam valendo. Padrão false.',
  examples: [true],
} as const;

const CAMPO_DESCRICAO_DO_PROBLEMA = {
  type: ['string', 'null'],
  maxLength: TAMANHO_MAXIMO_DA_DESCRICAO_DO_PROBLEMA,
  description: `Até ${TAMANHO_MAXIMO_DA_DESCRICAO_DO_PROBLEMA} caracteres; null ou vazio: sem descrição.`,
  examples: ['Barulho na roda dianteira'],
} as const;

const CAMPO_VEICULO_ID = {
  type: ['string', 'null'],
  description: 'UUID de um veículo da oficina; null: sem veículo. De outra oficina ou inexistente: 400.',
  examples: ['7c8d9e0f-1a2b-4c3d-8e4f-5a6b7c8d9e0f'],
} as const;

const CONFLITO_DO_HORARIO = RESPOSTAS_DE_ERRO.conflito(
  'O horário não cabe na agenda, com o motivo: já passou, além de 30 dias, fora do funcionamento ou num bloqueio, ou sem vaga (sem vaga: use encaixe).',
  'Não há vaga nesse horário: a capacidade de atendimentos simultâneos está completa (marque como encaixe para agendar mesmo assim)',
);

export const ESQUEMA_ROTA_LISTAR_AGENDAMENTOS = {
  summary: 'Agendamentos de um dia ou de um período',
  description:
    `Dono e mecânico. Os agendamentos que começam de data até dataFim (inclusive; dias no fuso da oficina), no máximo ${DIAS_MAXIMOS_NA_LISTA_DE_AGENDAMENTOS} dias, ` +
    'de qualquer status ou só dos pedidos em ?status (repetido, ?status=agendado&status=confirmado, ou separado por vírgula, ?status=agendado,confirmado). ' +
    `Sem data: hoje na oficina. Datas no passado valem (histórico). Ordem: início. ${DATA_E_HORARIO_NO_FUSO}`,
  tags: TAG,
  security: EXIGE_LOGIN,
  querystring: {
    type: 'object',
    properties: {
      data: { type: 'string', pattern: PADRAO_DE_DATA, description: 'Primeiro dia, "AAAA-MM-DD"; ausente = hoje na oficina.', examples: ['2026-12-21'] },
      dataFim: {
        type: 'string',
        pattern: PADRAO_DE_DATA,
        description: `Último dia, "AAAA-MM-DD"; ausente = data. Até ${DIAS_MAXIMOS_NA_LISTA_DE_AGENDAMENTOS} dias contando data.`,
        examples: ['2026-12-27'],
      },
      status: {
        type: 'array',
        items: { type: 'string' },
        description: `Só esses status (${STATUS_DE_AGENDAMENTO.join(', ')}); repetido ou separado por vírgula. Ausente: todos.`,
        examples: [['agendado', 'confirmado']],
      },
    },
  },
  response: {
    200: { type: 'array', items: ESQUEMA_AGENDAMENTO, examples: [[EXEMPLO_DE_AGENDAMENTO]] },
    400: RESPOSTAS_DE_ERRO.validacao(
      `Data fora do formato ou que não existe, dataFim antes de data, mais de ${DIAS_MAXIMOS_NA_LISTA_DE_AGENDAMENTOS} dias ou status desconhecido.`,
    ),
    401: RESPOSTAS_DE_ERRO.naoAutenticado,
    403: RESPOSTAS_DE_ERRO.semPermissao,
  },
} as const;

export const ESQUEMA_ROTA_BUSCAR_AGENDAMENTO = {
  summary: 'Um agendamento',
  description: 'Dono e mecânico. Outra oficina, inexistente ou id inválido: 404.',
  tags: TAG,
  security: EXIGE_LOGIN,
  params: PARAMETRO_ID,
  response: {
    200: ESQUEMA_AGENDAMENTO,
    401: RESPOSTAS_DE_ERRO.naoAutenticado,
    403: RESPOSTAS_DE_ERRO.semPermissao,
    404: RESPOSTAS_DE_ERRO.naoEncontrado,
  },
} as const;

// O esquema confere o formato; se a data existe, o cliente, o serviço, o veículo e a agenda ficam no core.
export const ESQUEMA_ROTA_CRIAR_AGENDAMENTO = {
  summary: 'Agenda um horário pelo painel',
  description:
    `Só o dono. Cria com origem "painel" e status "agendado". ${DATA_E_HORARIO_NO_FUSO} ` +
    'Cliente: exatamente um entre clienteId (cliente já cadastrado) e cliente { telefoneWhatsapp, nome } (cliente novo). ' +
    `Cliente novo: telefoneWhatsapp só com os dígitos do WhatsApp, com DDI e DDD (10 a 15 dígitos, ex.: 5511988887777); nome até ${TAMANHO_MAXIMO_DO_NOME_DO_CLIENTE} caracteres. ` +
    'Se já existe um cliente com esse telefone na oficina, o agendamento vai para ele e o nome cadastrado não muda. O cliente novo só é gravado se o agendamento for criado. ' +
    `${REGRAS_DO_HORARIO_NO_PAINEL} Nenhum aviso é mandado ao cliente pelo WhatsApp (V2). oficinaId, origem, status ou qualquer outro campo no corpo responde 400.`,
  tags: TAG,
  security: EXIGE_LOGIN,
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['servicoId', 'data', 'horario'],
    properties: {
      clienteId: { type: 'string', description: 'UUID de um cliente da oficina (ou use cliente).', examples: ['1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d'] },
      cliente: {
        type: 'object',
        additionalProperties: false,
        required: ['telefoneWhatsapp', 'nome'],
        description: 'Cliente novo (ou use clienteId).',
        properties: {
          telefoneWhatsapp: {
            type: 'string',
            description: `Só dígitos, com DDI e DDD (${PADRAO_DE_TELEFONE_WHATSAPP}; o core confere).`,
            examples: ['5511988887777'],
          },
          nome: {
            type: 'string',
            maxLength: 200,
            description: `Até ${TAMANHO_MAXIMO_DO_NOME_DO_CLIENTE} caracteres, sem os espaços das pontas (o core confere).`,
            examples: ['Maria Souza'],
          },
        },
      },
      servicoId: { type: 'string', description: 'UUID de um serviço ativo da oficina.', examples: ['3f2a1b4c-5d6e-4f70-8a9b-0c1d2e3f4a5b'] },
      data: { type: 'string', pattern: PADRAO_DE_DATA, description: 'Dia, "AAAA-MM-DD", no fuso da oficina.', examples: ['2026-12-21'] },
      horario: { type: 'string', pattern: PADRAO_DE_HORARIO, description: 'Início, "HH:MM", no fuso da oficina.', examples: ['09:00'] },
      descricaoProblema: CAMPO_DESCRICAO_DO_PROBLEMA,
      veiculoId: CAMPO_VEICULO_ID,
      encaixe: CAMPO_ENCAIXE,
    },
    examples: [
      { clienteId: '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d', servicoId: '3f2a1b4c-5d6e-4f70-8a9b-0c1d2e3f4a5b', data: '2026-12-21', horario: '09:00' },
      {
        cliente: { telefoneWhatsapp: '5511988887777', nome: 'Maria Souza' },
        servicoId: '3f2a1b4c-5d6e-4f70-8a9b-0c1d2e3f4a5b',
        data: '2026-12-21',
        horario: '09:00',
        descricaoProblema: 'Barulho na roda dianteira',
        encaixe: true,
      },
    ],
  },
  response: {
    201: { ...ESQUEMA_AGENDAMENTO, description: 'Agendamento criado.' },
    400: RESPOSTAS_DE_ERRO.validacao(
      'Campo fora do esquema, data que não existe, nenhum ou os dois entre clienteId e cliente, telefone ou nome inválidos, ' +
        'cliente, serviço (ou inativo) ou veículo que não são da oficina, descrição longa. Ex.: { "mensagem": "Serviço não encontrado ou inativo" }.',
    ),
    401: RESPOSTAS_DE_ERRO.naoAutenticado,
    403: RESPOSTAS_DE_ERRO.semPermissao,
    409: CONFLITO_DO_HORARIO,
  },
} as const;

export const ESQUEMA_ROTA_REMARCAR_AGENDAMENTO = {
  summary: 'Remarca ou corrige um agendamento',
  description:
    'Só o dono. Muda data, horário, serviço, descrição do problema ou veículo; campo ausente não muda (horario sem data mantém o dia; data sem horario mantém a hora). ' +
    'Só agendamento que ocupa vaga (agendado, confirmado, em_andamento ou aguardando_aprovacao); cancelado, concluído ou não compareceu: 409. ' +
    'O fim é recalculado pela duração do serviço. Mudando o início ou o fim, o horário é conferido de novo SEM contar o próprio agendamento ' +
    `(remarcar para um horário que se sobrepõe a ele mesmo não conflita). ${REGRAS_DO_HORARIO_NO_PAINEL} ` +
    'Só a descrição ou o veículo: o horário não é conferido. "encaixe" sozinho não muda nada (400). Corpo vazio ou campo fora do esquema: 400. ' +
    `Para mudar o status, use PATCH /agendamentos/{id}/status. Outra oficina, inexistente ou id inválido: 404. ${DATA_E_HORARIO_NO_FUSO}`,
  tags: TAG,
  security: EXIGE_LOGIN,
  params: PARAMETRO_ID,
  body: {
    type: 'object',
    additionalProperties: false,
    minProperties: 1,
    properties: {
      data: { type: 'string', pattern: PADRAO_DE_DATA, description: 'Novo dia, "AAAA-MM-DD".', examples: ['2026-12-22'] },
      horario: { type: 'string', pattern: PADRAO_DE_HORARIO, description: 'Novo início, "HH:MM".', examples: ['14:00'] },
      servicoId: { type: 'string', description: 'UUID de um serviço ativo da oficina; o fim é recalculado.', examples: ['3f2a1b4c-5d6e-4f70-8a9b-0c1d2e3f4a5b'] },
      descricaoProblema: CAMPO_DESCRICAO_DO_PROBLEMA,
      veiculoId: CAMPO_VEICULO_ID,
      encaixe: CAMPO_ENCAIXE,
    },
    examples: [{ data: '2026-12-22', horario: '14:00' }, { horario: '10:00', encaixe: true }, { descricaoProblema: 'Também trocar a palheta' }],
  },
  response: {
    200: { ...ESQUEMA_AGENDAMENTO, description: 'Agendamento como ficou.' },
    400: RESPOSTAS_DE_ERRO.validacao('Corpo vazio, só encaixe, campo fora do esquema, data que não existe, serviço (ou inativo) ou veículo que não são da oficina.'),
    401: RESPOSTAS_DE_ERRO.naoAutenticado,
    403: RESPOSTAS_DE_ERRO.semPermissao,
    404: RESPOSTAS_DE_ERRO.naoEncontrado,
    409: RESPOSTAS_DE_ERRO.conflito(
      'O horário não cabe na agenda (com o motivo), ou o agendamento não ocupa mais vaga (cancelado, concluído ou não compareceu).',
      'Não dá para alterar um agendamento com status "cancelado"',
    ),
  },
} as const;

export const ESQUEMA_ROTA_ALTERAR_STATUS_DO_AGENDAMENTO = {
  summary: 'Muda o status de um agendamento',
  description:
    `Só o dono. Transições permitidas: ${TABELA_DE_TRANSICOES}. ` +
    'Outra transição: 409 com o motivo (ex.: "Não dá para passar de concluído para agendado"). O mesmo status responde 200 sem mudar nada. ' +
    'Voltar a um status que ocupa vaga (aguardando_aprovacao → em_andamento) não confere a capacidade: o carro já está na oficina. ' +
    'Cancelar ou marcar não compareceu libera a vaga. Nenhum aviso é mandado ao cliente pelo WhatsApp (V2). Outra oficina, inexistente ou id inválido: 404.',
  tags: TAG,
  security: EXIGE_LOGIN,
  params: PARAMETRO_ID,
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['status'],
    properties: {
      status: { type: 'string', enum: [...STATUS_DE_AGENDAMENTO], description: 'O novo status.', examples: ['confirmado'] },
    },
    examples: [{ status: 'confirmado' }, { status: 'cancelado' }],
  },
  response: {
    200: { ...ESQUEMA_AGENDAMENTO, description: 'Agendamento com o status novo (ou o mesmo, se já estava nele).' },
    400: RESPOSTAS_DE_ERRO.validacao('status ausente, desconhecido ou campo fora do esquema.'),
    401: RESPOSTAS_DE_ERRO.naoAutenticado,
    403: RESPOSTAS_DE_ERRO.semPermissao,
    404: RESPOSTAS_DE_ERRO.naoEncontrado,
    409: RESPOSTAS_DE_ERRO.conflito('Transição de status não permitida.', 'Não dá para passar de concluído para agendado'),
  },
} as const;
