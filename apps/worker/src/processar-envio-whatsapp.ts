import type { PoolDeConexoes } from '@oficinabot/banco';
import { janelaDeAtendimentoEstaAberta, registrarMensagemEnviada } from '@oficinabot/core';
import {
  enviarConteudo,
  resumirConteudoParaRegistro,
  type CanalDeMensagens,
  type DadosJobEnvioWhatsapp,
} from '@oficinabot/whatsapp';

export type ResultadoDoJobDeEnvio =
  | { situacao: 'enviada'; whatsappMessageId: string }
  | { situacao: 'janela_fechada' };

/**
 * Processa um job da fila envio-whatsapp, nesta ordem:
 *   1. confere a janela de 24h; fechada, não envia (só template aprovado poderia) e conclui sem erro;
 *   2. envia pelo CanalDeMensagens;
 *   3. grava a mensagem de saída com o whatsapp_message_id devolvido.
 *
 * Erro no envio lança exceção: o BullMQ tenta de novo com espera exponencial.
 */
export async function processarEnvioWhatsapp(
  pool: PoolDeConexoes,
  canal: CanalDeMensagens,
  dadosDoJob: DadosJobEnvioWhatsapp,
): Promise<ResultadoDoJobDeEnvio> {
  if (!(await janelaDeAtendimentoEstaAberta(pool, dadosDoJob.oficinaId, dadosDoJob.conversaId))) {
    console.warn(
      `Resposta não enviada: janela de 24h fechada (conversa ${dadosDoJob.conversaId}, mensagem recebida ${dadosDoJob.mensagemRecebidaId})`,
    );
    return { situacao: 'janela_fechada' };
  }

  const { whatsappMessageId } = await enviarConteudo(canal, dadosDoJob.destino, dadosDoJob.conteudo);

  const { tipo, texto } = resumirConteudoParaRegistro(dadosDoJob.conteudo);
  const registro = await registrarMensagemEnviada(pool, dadosDoJob.oficinaId, {
    conversaId: dadosDoJob.conversaId,
    whatsappMessageId,
    tipo,
    conteudoTexto: texto,
  });
  if (registro.situacao === 'conversa_nao_encontrada') {
    // A mensagem já saiu; só não ficou no histórico. Não lança: repetir enviaria de novo.
    console.error(`Mensagem ${whatsappMessageId} enviada, mas a conversa ${dadosDoJob.conversaId} não foi encontrada para gravar`);
  }
  return { situacao: 'enviada', whatsappMessageId };
}
