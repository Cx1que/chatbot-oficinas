import type { Queue } from 'bullmq';
import { gerarIdDoJobDeResposta, type DadosJobEnvioWhatsapp, type EventoMensagemRecebida } from '@oficinabot/whatsapp';
import { montarRespostaEco } from './resposta-eco.ts';

/** Mensagem que acabou de ser gravada (registrarMensagemRecebida devolveu "registrada"). */
export interface MensagemRegistrada {
  evento: EventoMensagemRecebida;
  oficinaId: string;
  conversaId: string;
  mensagemId: string;
}

/** Decide a resposta e a coloca na fila de envio. Devolve true se enfileirou. */
export type ResponderMensagem = (mensagemRegistrada: MensagemRegistrada) => Promise<boolean>;

export const OPCOES_PADRAO_DO_JOB_DE_ENVIO = {
  attempts: 5,
  backoff: { type: 'exponential', delay: 5_000 },
  // Guardado por um dia: enquanto o job existe, o jobId impede uma segunda resposta
  // para a mesma mensagem recebida.
  removeOnComplete: { age: 24 * 60 * 60 },
  removeOnFail: { age: 7 * 24 * 60 * 60 },
} as const;

/**
 * Sem resposta configurada (eco desligado), devolve undefined: o worker só grava,
 * como antes da #78. Os fluxos reais do bot (#10 em diante) entram aqui.
 */
export function criarResponderMensagem(opcoes: {
  respostaEco: boolean;
  filaDeEnvio: Queue<DadosJobEnvioWhatsapp>;
}): ResponderMensagem | undefined {
  if (!opcoes.respostaEco) {
    return undefined;
  }

  return async (mensagemRegistrada) => {
    const dadosDoJob: DadosJobEnvioWhatsapp = {
      oficinaId: mensagemRegistrada.oficinaId,
      conversaId: mensagemRegistrada.conversaId,
      destino: {
        phoneNumberId: mensagemRegistrada.evento.phoneNumberId,
        telefoneWhatsapp: mensagemRegistrada.evento.telefoneWhatsapp,
      },
      conteudo: montarRespostaEco(mensagemRegistrada.evento),
      mensagemRecebidaId: mensagemRegistrada.mensagemId,
    };
    await opcoes.filaDeEnvio.add('resposta', dadosDoJob, {
      jobId: gerarIdDoJobDeResposta(mensagemRegistrada.mensagemId),
    });
    return true;
  };
}
