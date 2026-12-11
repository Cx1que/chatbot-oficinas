import type { PoolDeConexoes } from '@oficinabot/banco';
import { atualizarStatusDeEntrega, registrarMensagemRecebida } from '@oficinabot/core';
import { extrairEventosDoWebhook } from '@oficinabot/whatsapp';
import type { ResponderMensagem } from './responder-mensagem.ts';

export interface ResumoProcessamentoWebhook {
  mensagensRegistradas: number;
  mensagensDuplicadas: number;
  mensagensDeOficinaDesconhecida: number;
  respostasEnfileiradas: number;
  statusAtualizados: number;
  statusIgnorados: number;
}

/**
 * Processa um webhook já validado pela API: grava as mensagens recebidas
 * (uma vez só por whatsapp_message_id) e atualiza os status de entrega.
 *
 * Pode rodar de novo para o mesmo payload (retentativa do BullMQ ou reenvio
 * da Meta) sem gravar nada em dobro.
 *
 * responderMensagem só é chamado para mensagem "registrada": duplicada ou de
 * oficina desconhecida nunca gera resposta. Sem ele, o worker só grava.
 */
export async function processarWebhookWhatsapp(
  pool: PoolDeConexoes,
  payload: unknown,
  responderMensagem?: ResponderMensagem,
): Promise<ResumoProcessamentoWebhook> {
  const resumo: ResumoProcessamentoWebhook = {
    mensagensRegistradas: 0,
    mensagensDuplicadas: 0,
    mensagensDeOficinaDesconhecida: 0,
    respostasEnfileiradas: 0,
    statusAtualizados: 0,
    statusIgnorados: 0,
  };

  for (const evento of extrairEventosDoWebhook(payload)) {
    if (evento.tipoEvento === 'mensagem_recebida') {
      const resultado = await registrarMensagemRecebida(pool, evento);
      switch (resultado.situacao) {
        case 'registrada':
          resumo.mensagensRegistradas += 1;
          if (
            responderMensagem &&
            (await responderMensagem({
              evento,
              oficinaId: resultado.oficinaId,
              conversaId: resultado.conversaId,
              mensagemId: resultado.mensagemId,
            }))
          ) {
            resumo.respostasEnfileiradas += 1;
          }
          break;
        case 'duplicada':
          resumo.mensagensDuplicadas += 1;
          break;
        case 'oficina_nao_encontrada':
          resumo.mensagensDeOficinaDesconhecida += 1;
          console.warn(`Mensagem para phone_number_id sem oficina ativa: ${evento.phoneNumberId}`);
          break;
      }
    } else {
      const atualizado = await atualizarStatusDeEntrega(pool, evento);
      if (atualizado) {
        resumo.statusAtualizados += 1;
      } else {
        resumo.statusIgnorados += 1;
      }
    }
  }

  return resumo;
}
