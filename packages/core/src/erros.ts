// Erros de negócio do core. As rotas traduzem cada um num código HTTP
// (veja apps/api/src/rotas/responder-erro-de-negocio.ts); a mensagem pode ser
// mostrada como está para quem usa o painel ou o terminal.

/**
 * Dado inválido (ex.: nome vazio, preço negativo, perfil desconhecido).
 * A rota responde 400.
 */
export class ErroDeValidacao extends Error {
  name = 'ErroDeValidacao';
}

/**
 * O pedido conflita com um dado que já existe (ex.: nome de serviço repetido).
 * A rota responde 409.
 */
export class ErroDeConflito extends Error {
  name = 'ErroDeConflito';
}
