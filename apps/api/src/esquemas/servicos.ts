import { DURACAO_MAXIMA_EM_MINUTOS, DURACAO_MINIMA_EM_MINUTOS, NICHOS_DE_OFICINA, TIPOS_DE_PRECO } from '@oficinabot/core';
import { EXIGE_LOGIN, PARAMETRO_ID, RESPOSTAS_DE_ERRO } from './comuns.ts';

const TAG = ['Serviços'];

const REGRAS_DO_SERVICO =
  'Regras: nome de 1 a 24 caracteres e descrição até 72 (limites da lista do WhatsApp; emoji conta como um); fixo e a_partir_de exigem precoCentavos (inteiro ≥ 0, em centavos); sob_avaliacao não aceita preço; duração de 5 a 1440 minutos ou nula.';

const EXEMPLO_DE_SERVICO_DA_OFICINA = {
  id: '4c5d6e7f-8a9b-4c0d-9e1f-2a3b4c5d6e7f',
  nome: 'Balanceamento',
  descricao: 'Balanceamento das rodas para evitar vibração no volante',
  tipoPreco: 'fixo',
  precoCentavos: 4000,
  duracaoEstimadaMinutos: 15,
  ativo: true,
  servicoPadraoId: '7e8f9a0b-1c2d-4e3f-8a4b-5c6d7e8f9a0b',
};

export const ESQUEMA_SERVICO_DA_OFICINA = {
  type: 'object',
  description: 'Serviço da oficina (ativado do catálogo ou próprio).',
  properties: {
    id: { type: 'string', description: 'UUID do serviço.' },
    nome: { type: 'string' },
    descricao: { type: ['string', 'null'] },
    tipoPreco: { type: 'string', enum: TIPOS_DE_PRECO },
    precoCentavos: { type: ['integer', 'null'], description: 'Em centavos (5000 = R$ 50,00); null em sob_avaliacao.' },
    duracaoEstimadaMinutos: { type: ['integer', 'null'] },
    ativo: { type: 'boolean', description: 'Desativado não aparece para o bot, mas continua no banco.' },
    servicoPadraoId: { type: ['string', 'null'], description: 'Modelo do catálogo de onde veio; null para serviço próprio.' },
  },
  examples: [EXEMPLO_DE_SERVICO_DA_OFICINA],
} as const;

export const ESQUEMA_SERVICO_DO_CATALOGO = {
  type: 'object',
  properties: {
    id: { type: 'string', description: 'UUID do modelo (servicoPadraoId no POST /servicos).' },
    nicho: { type: 'string', enum: NICHOS_DE_OFICINA },
    nome: { type: 'string' },
    descricao: { type: ['string', 'null'] },
    tipoPrecoSugerido: { type: 'string', enum: TIPOS_DE_PRECO, description: 'Só sugestão; o preço nunca vem do catálogo.' },
    duracaoEstimadaMinutosSugerida: { type: ['integer', 'null'] },
    servicoIdDaOficina: { type: ['string', 'null'], description: 'Serviço da oficina criado a partir deste modelo; null se ainda não foi ativado.' },
  },
} as const;

/** Campos editáveis do serviço, com o formato. As regras (limites, tipo de preço) ficam no core. */
const PROPRIEDADES_EDITAVEIS_DO_SERVICO = {
  nome: { type: 'string', maxLength: 200, description: 'De 1 a 24 caracteres (o core confere).', examples: ['Alinhamento'] },
  descricao: { type: ['string', 'null'], maxLength: 500, description: 'Até 72 caracteres (o core confere); null ou vazio apaga.', examples: ['Ajuste da geometria da suspensão'] },
  tipoPreco: { type: 'string', enum: TIPOS_DE_PRECO, description: 'fixo, a_partir_de ou sob_avaliacao.' },
  precoCentavos: {
    type: ['integer', 'null'],
    minimum: 0,
    maximum: 2_147_483_647,
    description: 'Preço em centavos (8000 = R$ 80,00). Obrigatório para fixo e a_partir_de; proibido em sob_avaliacao.',
    examples: [8000],
  },
  duracaoEstimadaMinutos: { type: ['integer', 'null'], minimum: DURACAO_MINIMA_EM_MINUTOS, maximum: DURACAO_MAXIMA_EM_MINUTOS, description: `De ${DURACAO_MINIMA_EM_MINUTOS} a ${DURACAO_MAXIMA_EM_MINUTOS} minutos, ou null.`, examples: [40] },
} as const;

export const ESQUEMA_ROTA_CATALOGO_PADRAO = {
  summary: 'Catálogo padrão de serviços para ativar',
  description:
    'Dono e mecânico. Por padrão, só os modelos dos nichos da oficina; com ?todos=true, o catálogo inteiro. Tipo de preço e duração são sugestões; o preço nunca vem do catálogo. Ordenado por nicho e nome.',
  tags: TAG,
  security: EXIGE_LOGIN,
  querystring: {
    type: 'object',
    properties: {
      todos: { type: 'boolean', description: 'true mostra os modelos de todos os nichos.', examples: [true] },
    },
  },
  response: {
    200: {
      type: 'array',
      items: ESQUEMA_SERVICO_DO_CATALOGO,
      examples: [
        [
          {
            id: '7e8f9a0b-1c2d-4e3f-8a4b-5c6d7e8f9a0b',
            nicho: 'borracharia',
            nome: 'Balanceamento',
            descricao: 'Balanceamento das rodas para evitar vibração no volante',
            tipoPrecoSugerido: 'fixo',
            duracaoEstimadaMinutosSugerida: 15,
            servicoIdDaOficina: null,
          },
        ],
      ],
    },
    400: RESPOSTAS_DE_ERRO.validacao('Valor de ?todos que não é true nem false.'),
    401: RESPOSTAS_DE_ERRO.naoAutenticado,
    403: RESPOSTAS_DE_ERRO.semPermissao,
  },
} as const;

export const ESQUEMA_ROTA_LISTAR_SERVICOS = {
  summary: 'Serviços da oficina',
  description: 'Dono e mecânico. Só os serviços da oficina do usuário, ordenados por nome. ?ativo=true|false filtra.',
  tags: TAG,
  security: EXIGE_LOGIN,
  querystring: {
    type: 'object',
    properties: {
      ativo: { type: 'boolean', description: 'true: só ativos; false: só desativados; ausente: todos.', examples: [true] },
    },
  },
  response: {
    200: { type: 'array', items: ESQUEMA_SERVICO_DA_OFICINA, examples: [[EXEMPLO_DE_SERVICO_DA_OFICINA]] },
    400: RESPOSTAS_DE_ERRO.validacao('Valor de ?ativo que não é true nem false.'),
    401: RESPOSTAS_DE_ERRO.naoAutenticado,
    403: RESPOSTAS_DE_ERRO.semPermissao,
  },
} as const;

export const ESQUEMA_ROTA_CRIAR_SERVICO = {
  summary: 'Ativa um serviço do catálogo ou cria um serviço próprio',
  description:
    `Só o dono. Com servicoPadraoId: copia nome, descrição, tipo e duração do modelo, e os campos enviados substituem os do modelo (modelo de outro nicho é permitido). Sem servicoPadraoId: serviço próprio, com nome e tipoPreco obrigatórios. As regras valem sobre o resultado final. ${REGRAS_DO_SERVICO} oficinaId e ativo não são aceitos no corpo.`,
  tags: TAG,
  security: EXIGE_LOGIN,
  // additionalProperties: false recusa (400) oficinaId, ativo e qualquer outro campo.
  body: {
    type: 'object',
    additionalProperties: false,
    properties: {
      servicoPadraoId: { type: 'string', description: 'UUID do modelo do catálogo (GET /servicos-padrao). Ausente: serviço próprio.' },
      ...PROPRIEDADES_EDITAVEIS_DO_SERVICO,
    },
    examples: [
      { servicoPadraoId: '7e8f9a0b-1c2d-4e3f-8a4b-5c6d7e8f9a0b', precoCentavos: 4000 },
      { nome: 'Lavagem de motor', tipoPreco: 'a_partir_de', precoCentavos: 6000, duracaoEstimadaMinutos: 45 },
      { nome: 'Funilaria leve', tipoPreco: 'sob_avaliacao', descricao: 'Pequenos amassados' },
    ],
  },
  response: {
    201: { ...ESQUEMA_SERVICO_DA_OFICINA, description: 'Serviço criado.' },
    400: RESPOSTAS_DE_ERRO.validacao('Modelo do catálogo inexistente, regra de nome, preço ou duração violada, ou campo não permitido.'),
    401: RESPOSTAS_DE_ERRO.naoAutenticado,
    403: RESPOSTAS_DE_ERRO.semPermissao,
    409: RESPOSTAS_DE_ERRO.conflito('Nome repetido na oficina (sem diferenciar maiúsculas) ou modelo do catálogo já ativado.', 'Já existe um serviço com o nome "Alinhamento" nesta oficina'),
  },
} as const;

export const ESQUEMA_ROTA_ALTERAR_SERVICO = {
  summary: 'Altera um serviço da oficina (inclusive desativa e reativa)',
  description:
    `Só o dono. Campo ausente não muda. As regras valem sobre o estado final: mudar para sob_avaliacao apaga o preço; mudar para fixo ou a_partir_de exige que o serviço já tenha preço ou que precoCentavos venha no corpo. Desativar não apaga. ${REGRAS_DO_SERVICO}`,
  tags: TAG,
  security: EXIGE_LOGIN,
  params: PARAMETRO_ID,
  body: {
    type: 'object',
    additionalProperties: false,
    minProperties: 1,
    properties: {
      ...PROPRIEDADES_EDITAVEIS_DO_SERVICO,
      ativo: { type: 'boolean', description: 'false desativa (o serviço continua no banco); true reativa.' },
    },
    examples: [{ precoCentavos: 4500 }, { tipoPreco: 'sob_avaliacao' }, { ativo: false }],
  },
  response: {
    200: { ...ESQUEMA_SERVICO_DA_OFICINA, description: 'Serviço atualizado.' },
    400: RESPOSTAS_DE_ERRO.validacao('Corpo vazio, campo não permitido ou regra violada.'),
    401: RESPOSTAS_DE_ERRO.naoAutenticado,
    403: RESPOSTAS_DE_ERRO.semPermissao,
    404: RESPOSTAS_DE_ERRO.naoEncontrado,
    409: RESPOSTAS_DE_ERRO.conflito('Nome repetido na oficina (sem diferenciar maiúsculas).', 'Já existe um serviço com o nome "Alinhamento" nesta oficina'),
  },
} as const;
