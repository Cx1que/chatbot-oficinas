import type { Queue } from 'bullmq';
import type { PoolDeConexoes } from '@oficinabot/banco';
import { carregarDadosParaOBot, gravarEtapaDaConversa, responderMensagemDoBot } from '@oficinabot/core';
import { gerarIdDoJobDeResposta, type DadosJobEnvioWhatsapp, type EventoMensagemRecebida } from '@oficinabot/whatsapp';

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
 * Resposta do bot (#10): carrega a oficina e a conversa, decide com a função pura do core,
 * enfileira o envio e só depois grava a nova etapa da conversa.
 *
 * Se o processo cair entre enfileirar e gravar a etapa, a mensagem continua sem a resposta
 * marcada como decidida: a repetição do job do webhook decide de novo a partir da etapa
 * antiga (mesmo resultado), o jobId determinístico descarta o segundo envio e a etapa é gravada.
 */
export function criarResponderMensagem(opcoes: {
  pool: PoolDeConexoes;
  filaDeEnvio: Queue<DadosJobEnvioWhatsapp>;
}): ResponderMensagem {
  return async (mensagemRegistrada) => {
    const { oficinaId, conversaId, evento } = mensagemRegistrada;
    const dadosParaOBot = await carregarDadosParaOBot(opcoes.pool, oficinaId, conversaId, {
      conteudoTexto: evento.conteudoTexto,
      idDaOpcaoEscolhida: evento.idDaOpcaoEscolhida,
      recebidaEm: evento.recebidaEm,
      mensagemId: mensagemRegistrada.mensagemId,
    });
    if (dadosParaOBot === null) {
      throw new Error(`Conversa ${conversaId} não encontrada na oficina ${oficinaId}`);
    }
    const respostaDoBot = responderMensagemDoBot({
      mensagem: {
        tipo: evento.tipo,
        conteudoTexto: evento.conteudoTexto,
        idDaOpcaoEscolhida: evento.idDaOpcaoEscolhida,
        recebidaEm: evento.recebidaEm,
      },
      conversa: dadosParaOBot.conversa,
      oficina: dadosParaOBot.oficina,
    });

    const dadosDoJob: DadosJobEnvioWhatsapp = {
      oficinaId,
      conversaId,
      destino: {
        phoneNumberId: evento.phoneNumberId,
        telefoneWhatsapp: evento.telefoneWhatsapp,
      },
      conteudo: respostaDoBot.conteudo,
      mensagemRecebidaId: mensagemRegistrada.mensagemId,
    };
    await opcoes.filaDeEnvio.add('resposta', dadosDoJob, {
      jobId: gerarIdDoJobDeResposta(mensagemRegistrada.mensagemId),
    });

    // Com o aviso de fora do horário na resposta (#17), grava quando ele foi dado, junto com a etapa.
    await gravarEtapaDaConversa(
      opcoes.pool,
      oficinaId,
      conversaId,
      respostaDoBot.novaEtapa,
      respostaDoBot.novoContexto,
      respostaDoBot.avisoForaDoHorarioDado ? evento.recebidaEm : null,
    );
    return true;
  };
}
