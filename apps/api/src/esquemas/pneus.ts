import {
  ARO_MAXIMO_DO_PNEU,
  ARO_MINIMO_DO_PNEU,
  LARGURA_MAXIMA_DO_PNEU,
  LARGURA_MINIMA_DO_PNEU,
  PERFIL_MAXIMO_DO_PNEU,
  PERFIL_MINIMO_DO_PNEU,
  TAMANHO_MAXIMO_DA_MARCA_DO_PNEU,
} from '@oficinabot/core';
import { EXIGE_LOGIN, PARAMETRO_ID, RESPOSTAS_DE_ERRO, semCorpo } from './comuns.ts';

const TAG = ['Pneus'];

const REGRAS_DO_PNEU =
  `Regras: largura de ${LARGURA_MINIMA_DO_PNEU} a ${LARGURA_MAXIMA_DO_PNEU}, perfil de ${PERFIL_MINIMO_DO_PNEU} a ${PERFIL_MAXIMO_DO_PNEU} e aro de ${ARO_MINIMO_DO_PNEU} a ${ARO_MAXIMO_DO_PNEU} (inteiros); ` +
  `marca opcional, até ${TAMANHO_MAXIMO_DA_MARCA_DO_PNEU} caracteres (vazia vira null); precoCentavos é o preço por unidade, em centavos (inteiro ≥ 0); quantidade inteira ≥ 0. ` +
  'A mesma medida e marca existe uma vez por oficina (marca sem diferenciar maiúsculas; sem marca conta como uma marca).';

const EXEMPLO_DE_PNEU = {
  id: '3f2e1d0c-9b8a-4c7d-8e6f-5a4b3c2d1e0f',
  largura: 175,
  perfil: 65,
  aro: 14,
  medida: '175/65 R14',
  marca: 'Pirelli',
  precoCentavos: 35000,
  quantidade: 4,
  atualizadoEm: '2026-12-12T13:45:00.000Z',
};

export const ESQUEMA_PNEU_DA_OFICINA = {
  type: 'object',
  description: 'Pneu do estoque da oficina.',
  properties: {
    id: { type: 'string', description: 'UUID do pneu.' },
    largura: { type: 'integer', description: 'Largura em milímetros (175 em 175/65 R14).' },
    perfil: { type: 'integer', description: 'Altura do flanco em % da largura (65 em 175/65 R14).' },
    aro: { type: 'integer', description: 'Diâmetro da roda em polegadas (14 em 175/65 R14).' },
    medida: { type: 'string', description: 'Medida formatada, ex.: "175/65 R14".' },
    marca: { type: ['string', 'null'], description: 'null quando o pneu não tem marca informada.' },
    precoCentavos: { type: 'integer', description: 'Preço por unidade, em centavos (35000 = R$ 350,00).' },
    quantidade: { type: 'integer', description: 'Unidades em estoque; 0 também aparece na lista.' },
    atualizadoEm: { type: 'string', format: 'date-time', description: 'Última alteração.' },
  },
  examples: [EXEMPLO_DE_PNEU],
} as const;

// Os esquemas conferem só o formato (inteiros, texto); as faixas e a marca são conferidas
// no core, com mensagens em português.
const PROPRIEDADES_DO_PNEU = {
  largura: { type: 'integer', description: `Largura, de ${LARGURA_MINIMA_DO_PNEU} a ${LARGURA_MAXIMA_DO_PNEU}.`, examples: [175] },
  perfil: { type: 'integer', description: `Perfil, de ${PERFIL_MINIMO_DO_PNEU} a ${PERFIL_MAXIMO_DO_PNEU}.`, examples: [65] },
  aro: { type: 'integer', description: `Aro, de ${ARO_MINIMO_DO_PNEU} a ${ARO_MAXIMO_DO_PNEU}.`, examples: [14] },
  marca: {
    type: ['string', 'null'],
    maxLength: 200,
    description: `Até ${TAMANHO_MAXIMO_DA_MARCA_DO_PNEU} caracteres (o core confere); null ou vazia: sem marca.`,
    examples: ['Pirelli'],
  },
  precoCentavos: { type: 'integer', description: 'Preço por unidade, em centavos (35000 = R$ 350,00); inteiro ≥ 0.', examples: [35000] },
  quantidade: { type: 'integer', description: 'Unidades em estoque; inteiro ≥ 0.', examples: [4] },
} as const;

const CONFLITO_DE_MEDIDA = RESPOSTAS_DE_ERRO.conflito(
  'Já existe um pneu com a mesma medida e marca nesta oficina.',
  'Já existe o pneu 175/65 R14 da marca "Pirelli" nesta oficina',
);

export const ESQUEMA_ROTA_LISTAR_PNEUS = {
  summary: 'Pneus do estoque da oficina, com busca por medida',
  description:
    'Dono e mecânico. Só os pneus da oficina do usuário, inclusive os com quantidade 0. largura, perfil e aro são opcionais e se combinam (busca exata em cada um informado). Ordem: largura, perfil, aro e marca.',
  tags: TAG,
  security: EXIGE_LOGIN,
  querystring: {
    type: 'object',
    properties: {
      largura: { type: 'integer', description: 'Busca exata pela largura.', examples: [175] },
      perfil: { type: 'integer', description: 'Busca exata pelo perfil.', examples: [65] },
      aro: { type: 'integer', description: 'Busca exata pelo aro.', examples: [14] },
    },
  },
  response: {
    200: { type: 'array', items: ESQUEMA_PNEU_DA_OFICINA, examples: [[EXEMPLO_DE_PNEU]] },
    400: RESPOSTAS_DE_ERRO.validacao('largura, perfil ou aro que não é inteiro.'),
    401: RESPOSTAS_DE_ERRO.naoAutenticado,
    403: RESPOSTAS_DE_ERRO.semPermissao,
  },
} as const;

export const ESQUEMA_ROTA_CRIAR_PNEU = {
  summary: 'Cadastra um pneu no estoque',
  description: `Só o dono. largura, perfil, aro e precoCentavos são obrigatórios; quantidade começa em 0 se não vier. ${REGRAS_DO_PNEU} oficinaId, id ou qualquer outro campo no corpo responde 400.`,
  tags: TAG,
  security: EXIGE_LOGIN,
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['largura', 'perfil', 'aro', 'precoCentavos'],
    properties: PROPRIEDADES_DO_PNEU,
    examples: [
      { largura: 175, perfil: 65, aro: 14, marca: 'Pirelli', precoCentavos: 35000, quantidade: 4 },
      { largura: 205, perfil: 55, aro: 16, precoCentavos: 52000 },
    ],
  },
  response: {
    201: { ...ESQUEMA_PNEU_DA_OFICINA, description: 'Pneu cadastrado.' },
    400: RESPOSTAS_DE_ERRO.validacao('Campo obrigatório ausente, fora da faixa ou não permitido.'),
    401: RESPOSTAS_DE_ERRO.naoAutenticado,
    403: RESPOSTAS_DE_ERRO.semPermissao,
    409: CONFLITO_DE_MEDIDA,
  },
} as const;

export const ESQUEMA_ROTA_ALTERAR_PNEU = {
  summary: 'Altera um pneu do estoque (preço, quantidade, medida ou marca)',
  description: `Só o dono. Campo ausente não muda; atualizadoEm passa a ser o momento da alteração. ${REGRAS_DO_PNEU} Outra oficina, inexistente ou id inválido: 404.`,
  tags: TAG,
  security: EXIGE_LOGIN,
  params: PARAMETRO_ID,
  body: {
    type: 'object',
    additionalProperties: false,
    minProperties: 1,
    properties: PROPRIEDADES_DO_PNEU,
    examples: [{ quantidade: 8 }, { precoCentavos: 33000 }, { marca: null }],
  },
  response: {
    200: { ...ESQUEMA_PNEU_DA_OFICINA, description: 'Pneu atualizado.' },
    400: RESPOSTAS_DE_ERRO.validacao('Corpo vazio, campo fora da faixa ou não permitido.'),
    401: RESPOSTAS_DE_ERRO.naoAutenticado,
    403: RESPOSTAS_DE_ERRO.semPermissao,
    404: RESPOSTAS_DE_ERRO.naoEncontrado,
    409: CONFLITO_DE_MEDIDA,
  },
} as const;

export const ESQUEMA_ROTA_EXCLUIR_PNEU = {
  summary: 'Exclui um pneu do estoque',
  description: 'Só o dono. Exclui de verdade (nada no sistema aponta para o pneu). Outra oficina, inexistente ou id inválido: 404.',
  tags: TAG,
  security: EXIGE_LOGIN,
  params: PARAMETRO_ID,
  response: {
    204: semCorpo('Pneu excluído.'),
    401: RESPOSTAS_DE_ERRO.naoAutenticado,
    403: RESPOSTAS_DE_ERRO.semPermissao,
    404: RESPOSTAS_DE_ERRO.naoEncontrado,
  },
} as const;
