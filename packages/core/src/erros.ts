/**
 * O pedido conflita com um dado que já existe (ex.: nome de serviço repetido).
 * A rota responde 409; a mensagem pode ser mostrada como está.
 */
export class ErroDeConflito extends Error {
  name = 'ErroDeConflito';
}
