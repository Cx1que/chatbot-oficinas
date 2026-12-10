import type { PoolDeConexoes } from '@oficinabot/banco';

export interface DadosStatusEntrega {
  phoneNumberId: string;
  whatsappMessageId: string;
  status: 'enviada' | 'entregue' | 'lida' | 'falhou';
}

/**
 * Atualiza o status de entrega de uma mensagem enviada pela oficina.
 *
 * A Meta pode mandar os status fora de ordem (ex.: "lida" antes de "entregue").
 * O status só avança, seguindo a ordem do enum status_entrega no banco:
 * enviada < entregue < lida < falhou.
 *
 * Retorna false quando não havia o que atualizar (mensagem desconhecida ou status antigo).
 */
export async function atualizarStatusDeEntrega(pool: PoolDeConexoes, dadosStatus: DadosStatusEntrega): Promise<boolean> {
  const resultado = await pool.query(
    `UPDATE mensagem
     SET status_entrega = $2::status_entrega
     WHERE whatsapp_message_id = $1
       AND direcao = 'saida'
       AND oficina_id = (SELECT id FROM oficina WHERE whatsapp_phone_number_id = $3)
       AND (status_entrega IS NULL OR status_entrega < $2::status_entrega)`,
    [dadosStatus.whatsappMessageId, dadosStatus.status, dadosStatus.phoneNumberId],
  );
  return (resultado.rowCount ?? 0) > 0;
}
