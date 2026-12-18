import type { PoolDeConexoes } from '@oficinabot/banco';
import { atualizarStatusDeEntrega, marcarRespostaDecidida, registrarMensagemRecebida } from '@oficinabot/core';
import { extrairEventosDoWebhook } from '@oficinabot/whatsapp';
import type { AgendarDecisao } from './agendar-decisao.ts';

export interface ResumoProcessamentoWebhook {
  mensagensRegistradas: number;
  mensagensDuplicadas: number;
  mensagensDeOficinaDesconhecida: number;
  /** Decisões de resposta agendadas (#18): a resposta sai depois da espera, pelo grupo. */
  decisoesAgendadas: number;
  /** Duplicadas cuja resposta não tinha sido decidida (ex.: o agendamento falhou antes). */
  respostasRetomadas: number;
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
 * Não decide a resposta (#18): para mensagem "registrada" e para "duplicada" com resposta
 * ainda pendente, só agenda a decisão (agendarDecisao), que roda depois da espera e responde
 * uma vez ao grupo de mensagens picadas. A pausa do bot é relida na decisão. Se o agendamento
 * lançar erro, a decisão fica pendente e o erro sobe: o BullMQ repete o job do webhook e a
 * mensagem, agora duplicada, é agendada de novo (o jobId impede job em dobro). Duplicada já
 * decidida e oficina desconhecida nunca geram resposta. Sem agendarDecisao, o worker só grava
 * (e marca a decisão de não responder).
 */
export async function processarWebhookWhatsapp(
  pool: PoolDeConexoes,
  payload: unknown,
  agendarDecisao?: AgendarDecisao,
): Promise<ResumoProcessamentoWebhook> {
  const resumo: ResumoProcessamentoWebhook = {
    mensagensRegistradas: 0,
    mensagensDuplicadas: 0,
    mensagensDeOficinaDesconhecida: 0,
    decisoesAgendadas: 0,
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
          if (!agendarDecisao) {
            await marcarRespostaDecidida(pool, resultado.oficinaId, resultado.mensagemId);
            break;
          }
          await agendarDecisao({ evento, oficinaId: resultado.oficinaId, conversaId: resultado.conversaId, mensagemId: resultado.mensagemId });
          resumo.decisoesAgendadas += 1;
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
