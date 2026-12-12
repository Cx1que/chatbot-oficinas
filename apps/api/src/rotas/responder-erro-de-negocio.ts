import type { FastifyReply } from 'fastify';
import { ErroDeConflito, ErroDeValidacao } from '@oficinabot/core';

/**
 * Traduz os erros de negócio do core em resposta HTTP, com o corpo { mensagem }:
 * ErroDeValidacao → 400 e ErroDeConflito → 409. Qualquer outro erro sobe (500).
 *
 * Uso nas rotas: try { ... } catch (erro) { return responderErroDeNegocio(erro, resposta); }
 */
export function responderErroDeNegocio(erro: unknown, resposta: FastifyReply) {
  if (erro instanceof ErroDeValidacao) {
    return resposta.code(400).send({ mensagem: erro.message });
  }
  if (erro instanceof ErroDeConflito) {
    return resposta.code(409).send({ mensagem: erro.message });
  }
  throw erro;
}
