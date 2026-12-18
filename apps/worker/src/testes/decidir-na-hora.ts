import type { Queue } from 'bullmq';
import type { PoolDeConexoes } from '@oficinabot/banco';
import type { DadosJobEnvioWhatsapp } from '@oficinabot/whatsapp';
import { montarDadosDoJobDeDecisao, type AgendarDecisao } from '../agendar-decisao.ts';
import { criarDecidirResposta } from '../responder-mensagem.ts';

/**
 * Só para os testes: em vez de agendar a decisão na fila (com a espera para agrupar, #18),
 * decide na hora, ao registrar. Cada mensagem vira um grupo de uma, como antes da #18.
 */
export function criarAgendarDecisaoNaHora(opcoes: { pool: PoolDeConexoes; filaDeEnvio: Queue<DadosJobEnvioWhatsapp> }): AgendarDecisao {
  const decidirResposta = criarDecidirResposta(opcoes);
  return async (mensagemRegistrada) => {
    await decidirResposta(montarDadosDoJobDeDecisao(mensagemRegistrada));
  };
}
