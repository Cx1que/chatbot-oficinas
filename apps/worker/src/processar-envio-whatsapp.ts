import type { PoolDeConexoes } from '@oficinabot/banco';
import { janelaDeAtendimentoEstaAberta, registrarMensagemEnviada } from '@oficinabot/core';
import {
  enviarConteudo,
  resumirConteudoParaRegistro,
  type CanalDeMensagens,
  type DadosJobEnvioWhatsapp,
} from '@oficinabot/whatsapp';
import { classificarErroDeEnvio, motivoDoErroDefinitivo } from './erros-de-envio.ts';

export type ResultadoDoJobDeEnvio =
  | { situacao: 'enviada'; whatsappMessageId: string }
  | { situacao: 'janela_fechada' };

/**
 * Guarda o whatsapp_message_id nos dados do próprio job, logo depois do envio.
 * No worker é o job.updateData do BullMQ; nos testes, qualquer função.
 */
export type SalvarIdDoEnvio = (whatsappMessageId: string) => Promise<void>;

/**
 * Processa um job da fila envio-whatsapp, nesta ordem:
 *   1. confere a janela de 24h; fechada, não envia (só template aprovado poderia) e conclui sem erro;
 *   2. envia pelo CanalDeMensagens;
 *   3. guarda o whatsapp_message_id no job (salvarIdDoEnvio);
 *   4. grava a mensagem de saída.
 *
 * Repetição (o BullMQ tenta de novo depois de um erro):
 *   - se o job já tem whatsappMessageIdEnviado, a mensagem já saiu: não confere a
 *     janela nem envia de novo, só conclui a gravação (que é idempotente);
 *   - erro de envio definitivo (limite do WhatsApp, HTTP 400) vira UnrecoverableError
 *     e o job acaba sem novas tentativas; os demais erros são repetidos.
 */
export async function processarEnvioWhatsapp(
  pool: PoolDeConexoes,
  canal: CanalDeMensagens,
  dadosDoJob: DadosJobEnvioWhatsapp,
  salvarIdDoEnvio: SalvarIdDoEnvio,
): Promise<ResultadoDoJobDeEnvio> {
  let whatsappMessageId = dadosDoJob.whatsappMessageIdEnviado;

  if (!whatsappMessageId) {
    if (!(await janelaDeAtendimentoEstaAberta(pool, dadosDoJob.oficinaId, dadosDoJob.conversaId))) {
      console.warn(
        `Resposta não enviada: janela de 24h fechada (conversa ${dadosDoJob.conversaId}, mensagem recebida ${dadosDoJob.mensagemRecebidaId})`,
      );
      return { situacao: 'janela_fechada' };
    }

    try {
      ({ whatsappMessageId } = await enviarConteudo(canal, dadosDoJob.destino, dadosDoJob.conteudo));
    } catch (erro) {
      const motivo = motivoDoErroDefinitivo(erro);
      if (motivo) {
        console.error(`Envio da resposta à mensagem ${dadosDoJob.mensagemRecebidaId} abandonado, sem novas tentativas: ${motivo}`);
      }
      throw classificarErroDeEnvio(erro);
    }

    // Antes de gravar: se a gravação falhar, a repetição sabe que a mensagem já saiu.
    await salvarIdDoEnvio(whatsappMessageId);
  }

  const { tipo, texto } = resumirConteudoParaRegistro(dadosDoJob.conteudo);
  const registro = await registrarMensagemEnviada(pool, dadosDoJob.oficinaId, {
    conversaId: dadosDoJob.conversaId,
    whatsappMessageId,
    tipo,
    conteudoTexto: texto,
  });
  if (registro.situacao === 'conversa_nao_encontrada') {
    // A mensagem já saiu; só não ficou no histórico. Não lança: repetir não resolveria.
    console.error(`Mensagem ${whatsappMessageId} enviada, mas a conversa ${dadosDoJob.conversaId} não foi encontrada para gravar`);
  }
  return { situacao: 'enviada', whatsappMessageId };
}
