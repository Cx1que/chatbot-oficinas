// Esquemas compartilhados pela documentação da API (OpenAPI, issue #83).
//
// CUIDADO: no Fastify, o esquema de resposta FILTRA a resposta. Campo que não está
// no esquema some sem aviso, e tipo errado pode converter o valor. Todo esquema de
// resposta lista todos os campos que a rota devolve, com os tipos certos (inclusive null).

/** Nome do esquema de segurança: login pelo cookie token_acesso. */
export const NOME_DA_SEGURANCA_POR_COOKIE = 'cookieDeAcesso';

/** Declara, na rota, que ela exige login (cookie token_acesso). */
export const EXIGE_LOGIN = [{ [NOME_DA_SEGURANCA_POR_COOKIE]: [] }];

/**
 * Erro da API. Há dois formatos, e o esquema aceita os dois sem perder campos:
 * - regras da aplicação: { "mensagem": "..." };
 * - validação do Fastify (corpo, query ou parâmetros fora do esquema) e erros
 *   inesperados: { "statusCode": 400, "code": "FST_ERR_VALIDATION", "error": "Bad Request", "message": "..." }.
 * Nenhum campo é obrigatório: o filtro do esquema de resposta mantém o que vier.
 */
export const ESQUEMA_DE_ERRO = {
  type: 'object',
  properties: {
    mensagem: { type: 'string', description: 'Motivo do erro, em português, para mostrar ao usuário.' },
    statusCode: { type: 'integer', description: 'Só nos erros de validação e inesperados do Fastify.' },
    code: { type: 'string', description: 'Código do Fastify, ex.: FST_ERR_VALIDATION.' },
    error: { type: 'string', description: 'Nome do status HTTP, ex.: Bad Request.' },
    message: { type: 'string', description: 'Detalhe do erro de validação do Fastify (em inglês).' },
  },
} as const;

function erro(descricao: string, exemplo: object) {
  return { ...ESQUEMA_DE_ERRO, description: descricao, examples: [exemplo] };
}

/** Respostas de erro mais comuns, para montar o response das rotas. */
export const RESPOSTAS_DE_ERRO = {
  validacao: (descricaoExtra = '') =>
    erro(`Dados inválidos.${descricaoExtra ? ` ${descricaoExtra}` : ''} Formato do Fastify quando o corpo ou a query não seguem o esquema; { mensagem } quando uma regra de negócio recusa.`, {
      statusCode: 400,
      code: 'FST_ERR_VALIDATION',
      error: 'Bad Request',
      message: 'body must NOT have additional properties',
    }),
  naoAutenticado: erro('Sem login válido: cookie token_acesso ausente, expirado ou adulterado.', { mensagem: 'Não autenticado' }),
  semPermissao: erro('O perfil do usuário não pode usar esta rota, ou o usuário não tem oficina (super_admin).', { mensagem: 'Sem permissão' }),
  naoEncontrado: erro('Não existe, é de outra oficina ou o id não é UUID: a resposta é a mesma nos três casos.', { mensagem: 'Não encontrado' }),
  conflito: (descricao: string, exemplo: string) => erro(descricao, { mensagem: exemplo }),
  inesperado: erro('Erro inesperado no servidor.', { statusCode: 500, error: 'Internal Server Error', message: 'Redis fora do ar' }),
} as const;

/** Resposta sem corpo (204, ou os 4xx do webhook que não mandam corpo). */
export function semCorpo(descricao: string) {
  return { type: 'null', description: descricao } as const;
}

/** Parâmetro :id das rotas: texto; um id que não é UUID responde 404 (não 400). */
export const PARAMETRO_ID = {
  type: 'object',
  properties: {
    id: { type: 'string', description: 'UUID do registro. Um valor que não é UUID responde 404, igual a um id inexistente.' },
  },
  required: ['id'],
} as const;
