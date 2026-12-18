import type { Queue } from 'bullmq';
import { gerarIdDoJobDeDecisao, type DadosJobDecisaoResposta } from '@oficinabot/whatsapp';
import type { MensagemRegistrada } from './responder-mensagem.ts';

/** Agenda a decisão da resposta a uma mensagem recebida (#18). */
export type AgendarDecisao = (mensagemRegistrada: MensagemRegistrada) => Promise<void>;

export const OPCOES_PADRAO_DO_JOB_DE_DECISAO = {
  attempts: 5,
  backoff: { type: 'exponential', delay: 2_000 },
  removeOnComplete: { age: 24 * 60 * 60 },
  removeOnFail: { age: 7 * 24 * 60 * 60 },
} as const;

export function montarDadosDoJobDeDecisao(mensagemRegistrada: MensagemRegistrada): DadosJobDecisaoResposta {
  const { evento, oficinaId, conversaId, mensagemId } = mensagemRegistrada;
  return {
    oficinaId,
    conversaId,
    mensagemId,
    idDaOpcaoEscolhida: evento.idDaOpcaoEscolhida,
    destino: { phoneNumberId: evento.phoneNumberId, telefoneWhatsapp: evento.telefoneWhatsapp },
  };
}

/**
 * Debounce das mensagens picadas (#18): cada mensagem agenda a sua decisão para daqui a
 * esperaParaAgruparMs. Quando ela roda, só a mais nova das pendentes da conversa responde, pelo
 * grupo todo (ver criarDecidirResposta). O jobId "decidir-<mensagemId>" faz o webhook repetido
 * (duplicada com resposta pendente) agendar de novo sem criar um segundo job.
 */
export function criarAgendarDecisao(opcoes: { filaDeDecisao: Queue<DadosJobDecisaoResposta>; esperaParaAgruparMs: number }): AgendarDecisao {
  return async (mensagemRegistrada) => {
    await opcoes.filaDeDecisao.add('decidir', montarDadosDoJobDeDecisao(mensagemRegistrada), {
      jobId: gerarIdDoJobDeDecisao(mensagemRegistrada.mensagemId),
      delay: opcoes.esperaParaAgruparMs,
    });
  };
}
