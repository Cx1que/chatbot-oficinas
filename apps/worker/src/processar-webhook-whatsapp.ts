import type { PoolDeConexoes } from '@oficinabot/banco';
import { atualizarStatusDeEntrega, buscarDadosDaOficina, marcarRespostaDecidida, registrarMensagemRecebida } from '@oficinabot/core';
import { extrairEventosDoWebhook, type EventoMensagemRecebida } from '@oficinabot/whatsapp';
import type { ResponderMensagem } from './responder-mensagem.ts';

export interface ResumoProcessamentoWebhook {
  mensagensRegistradas: number;
  mensagensDuplicadas: number;
  mensagensDeOficinaDesconhecida: number;
  respostasEnfileiradas: number;
  /** Duplicadas cuja resposta não tinha sido decidida (ex.: o enfileiramento falhou antes). */
  respostasRetomadas: number;
  statusAtualizados: number;
  statusIgnorados: number;
}

/**
 * Decide a resposta (enfileira ou decide não responder) e só então marca a decisão
 * no banco. Se o enfileiramento lançar erro, a decisão fica pendente e o erro sobe:
 * o BullMQ repete o job do webhook e a mensagem, agora duplicada, é decidida de novo.
 * O jobId determinístico impede que isso gere duas respostas.
 */
async function decidirResposta(
  pool: PoolDeConexoes,
  responderMensagem: ResponderMensagem | undefined,
  mensagemRegistrada: { evento: EventoMensagemRecebida; oficinaId: string; conversaId: string; mensagemId: string },
): Promise<boolean> {
  const enfileirou = responderMensagem ? await responderMensagem(mensagemRegistrada) : false;
  await marcarRespostaDecidida(pool, mensagemRegistrada.oficinaId, mensagemRegistrada.mensagemId);
  return enfileirou;
}

/**
 * Processa um webhook já validado pela API: grava as mensagens recebidas
 * (uma vez só por whatsapp_message_id) e atualiza os status de entrega.
 *
 * Pode rodar de novo para o mesmo payload (retentativa do BullMQ ou reenvio
 * da Meta) sem gravar nada em dobro.
 *
 * responderMensagem é chamado para mensagem "registrada" e para "duplicada" com
 * resposta ainda pendente; duplicada já decidida e oficina desconhecida nunca
 * geram resposta. Sem ele, ou com o bot da oficina pausado (bot_ativo = false), o worker
 * só grava (e marca a decisão de não responder). Uma resposta que já estava na fila de
 * envio antes da pausa continua sendo enviada.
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
    respostasRetomadas: 0,
    statusAtualizados: 0,
    statusIgnorados: 0,
  };

  for (const evento of extrairEventosDoWebhook(payload)) {
    if (evento.tipoEvento === 'mensagem_recebida') {
      const resultado = await registrarMensagemRecebida(pool, evento);
      switch (resultado.situacao) {
        case 'registrada':
        case 'duplicada': {
          if (resultado.situacao === 'registrada') {
            resumo.mensagensRegistradas += 1;
          } else {
            resumo.mensagensDuplicadas += 1;
            if (!resultado.respostaPendente) {
              break;
            }
            resumo.respostasRetomadas += 1;
          }
          // Bot pausado (oficina.bot_ativo = false): a mensagem fica gravada e aparece no
          // painel, mas o bot não responde; a decisão de não responder é marcada mesmo assim.
          // Vale para qualquer resposta (menu e fluxos do bot). A duplicada com resposta
          // pendente é rara (o enfileiramento falhou antes) e relê o bot_ativo agora.
          const botAtivo =
            resultado.situacao === 'registrada'
              ? resultado.botAtivo
              : ((await buscarDadosDaOficina(pool, resultado.oficinaId))?.botAtivo ?? false);
          const enfileirou = await decidirResposta(pool, botAtivo ? responderMensagem : undefined, {
            evento,
            oficinaId: resultado.oficinaId,
            conversaId: resultado.conversaId,
            mensagemId: resultado.mensagemId,
          });
          if (enfileirou) {
            resumo.respostasEnfileiradas += 1;
          }
          break;
        }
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
