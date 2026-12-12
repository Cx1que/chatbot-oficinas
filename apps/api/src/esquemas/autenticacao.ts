import { EXIGE_LOGIN, RESPOSTAS_DE_ERRO, semCorpo } from './comuns.ts';

const TAG = ['Autenticação'];

/** Dados públicos do usuário: login, refresh e GET /auth/me. */
export const ESQUEMA_DADOS_PUBLICOS_DO_USUARIO = {
  type: 'object',
  description: 'Dados do usuário logado que o painel pode mostrar.',
  properties: {
    id: { type: 'string', description: 'UUID do usuário.' },
    nome: { type: 'string' },
    email: { type: 'string', description: 'Sempre em minúsculas.' },
    perfil: { type: 'string', enum: ['super_admin', 'dono', 'mecanico'], description: 'O painel monta o menu conforme o perfil.' },
    oficina: {
      type: ['object', 'null'],
      description: 'Oficina do usuário; null para super_admin.',
      properties: {
        id: { type: 'string', description: 'UUID da oficina.' },
        nome: { type: 'string' },
      },
    },
  },
  examples: [
    {
      id: '6f1c2a9e-3b7d-4e1a-9c2f-8d5b4a3e2f10',
      nome: 'Maria Souza',
      email: 'maria@borrachariadabia.com.br',
      perfil: 'dono',
      oficina: { id: '2b8e4c1d-7a3f-4b9e-8c6d-1e2f3a4b5c6d', nome: 'Borracharia da Bia' },
    },
  ],
} as const;

const COOKIES_DE_SESSAO =
  'Define os cookies httpOnly e SameSite=Strict: token_acesso (JWT, 15 minutos, path /) e token_renovacao (opaco, 30 dias, path /auth).';

export const ESQUEMA_ROTA_LOGIN = {
  summary: 'Entra no painel com e-mail e senha',
  description:
    `Público. ${COOKIES_DE_SESSAO} Qualquer falha (e-mail inexistente, senha errada, usuário inativo ou oficina inativa para dono e mecânico) responde 401 com a mesma mensagem, sem revelar o motivo.`,
  tags: TAG,
  body: {
    type: 'object',
    required: ['email', 'senha'],
    properties: {
      email: { type: 'string', maxLength: 320, description: 'E-mail do usuário; maiúsculas e espaços em volta são ignorados.', examples: ['maria@borrachariadabia.com.br'] },
      senha: { type: 'string', maxLength: 1024, description: 'Senha (mínimo de 10 caracteres no cadastro).', examples: ['minha-senha-secreta'] },
    },
  },
  response: {
    200: { ...ESQUEMA_DADOS_PUBLICOS_DO_USUARIO, description: 'Login feito; os cookies de sessão vêm no Set-Cookie.' },
    400: RESPOSTAS_DE_ERRO.validacao('Falta e-mail ou senha.'),
    401: { ...RESPOSTAS_DE_ERRO.naoAutenticado, description: 'E-mail ou senha inválidos (qualquer motivo).', examples: [{ mensagem: 'E-mail ou senha inválidos' }] },
  },
} as const;

export const ESQUEMA_ROTA_REFRESH = {
  summary: 'Renova a sessão (troca o token de renovação)',
  description:
    `Lê o cookie token_renovacao, revoga-o e emite novos cookies (rotação). ${COOKIES_DE_SESSAO} Se chegar um token já usado (reuso), todas as sessões do usuário são revogadas. Sem cookie, expirado, revogado ou usuário/oficina inativos: 401 e os cookies são apagados.`,
  tags: TAG,
  response: {
    200: { ...ESQUEMA_DADOS_PUBLICOS_DO_USUARIO, description: 'Sessão renovada; novos cookies no Set-Cookie.' },
    401: { ...RESPOSTAS_DE_ERRO.naoAutenticado, description: 'Sessão inválida ou expirada; os cookies são apagados.', examples: [{ mensagem: 'Sessão inválida ou expirada' }] },
  },
} as const;

export const ESQUEMA_ROTA_LOGOUT = {
  summary: 'Sai do painel',
  description: 'Revoga a sessão do cookie token_renovacao (se houver) e apaga os dois cookies. Idempotente: funciona mesmo sem cookie.',
  tags: TAG,
  response: {
    204: semCorpo('Sessão encerrada e cookies apagados.'),
  },
} as const;

export const ESQUEMA_ROTA_ME = {
  summary: 'Dados do usuário logado',
  description:
    'Qualquer perfil logado. Relê o usuário do banco: responde 401 se ele ou a oficina dele foram desativados, mesmo com o token de acesso ainda válido.',
  tags: TAG,
  security: EXIGE_LOGIN,
  response: {
    200: ESQUEMA_DADOS_PUBLICOS_DO_USUARIO,
    401: RESPOSTAS_DE_ERRO.naoAutenticado,
  },
} as const;
