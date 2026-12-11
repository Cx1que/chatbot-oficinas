import type { ConexaoDoBanco, PoolDeConexoes } from '@oficinabot/banco';
import { ehUuid } from '../identificadores.ts';

type ExecutorDeConsultas = PoolDeConexoes | ConexaoDoBanco;

export interface DadosMensagemEnviada {
  conversaId: string;
  whatsappMessageId: string;
  tipo: string; // text, interactive...
  /** Texto enviado; para botões e lista, o corpo. */
  conteudoTexto: string | null;
}

export type ResultadoRegistroMensagemEnviada =
  | { situacao: 'registrada'; mensagemId: string }
  | { situacao: 'duplicada' }
  | { situacao: 'conversa_nao_encontrada' };

/**
 * Grava uma mensagem que o bot enviou (direção saida, autor bot, categoria de
 * cobrança servico). Só grava se a conversa for da oficina informada.
 *
 * O status começa como "enviada": a Meta (ou o simulador) pode mandar o status
 * "sent" antes desta gravação terminar, e ele só faria avançar para o mesmo valor.
 */
export async function registrarMensagemEnviada(
  executor: ExecutorDeConsultas,
  oficinaId: string,
  mensagem: DadosMensagemEnviada,
): Promise<ResultadoRegistroMensagemEnviada> {
  if (!ehUuid(mensagem.conversaId)) {
    return { situacao: 'conversa_nao_encontrada' };
  }

  const conversa = await executor.query('SELECT 1 FROM conversa WHERE oficina_id = $1 AND id = $2', [oficinaId, mensagem.conversaId]);
  if (conversa.rowCount === 0) {
    return { situacao: 'conversa_nao_encontrada' };
  }

  const resultado = await executor.query<{ id: string }>(
    `INSERT INTO mensagem
       (oficina_id, conversa_id, whatsapp_message_id, direcao, autor, tipo, conteudo_texto, categoria_cobranca, status_entrega)
     VALUES ($1, $2, $3, 'saida', 'bot', $4, $5, 'servico', 'enviada')
     ON CONFLICT (whatsapp_message_id) DO NOTHING
     RETURNING id`,
    [oficinaId, mensagem.conversaId, mensagem.whatsappMessageId, mensagem.tipo, mensagem.conteudoTexto],
  );
  const mensagemInserida = resultado.rows[0];
  return mensagemInserida ? { situacao: 'registrada', mensagemId: mensagemInserida.id } : { situacao: 'duplicada' };
}

/**
 * A janela de 24h da Meta está aberta? Fora dela, só template aprovado (pago);
 * texto livre, botões e lista não podem ser enviados.
 * Conversa inexistente ou de outra oficina conta como fechada.
 */
export async function janelaDeAtendimentoEstaAberta(
  executor: ExecutorDeConsultas,
  oficinaId: string,
  conversaId: string,
): Promise<boolean> {
  if (!ehUuid(conversaId)) {
    return false;
  }
  const resultado = await executor.query<{ aberta: boolean }>(
    `SELECT janela_atendimento_expira_em > now() AS aberta
     FROM conversa
     WHERE oficina_id = $1 AND id = $2`,
    [oficinaId, conversaId],
  );
  return resultado.rows[0]?.aberta === true;
}
