// Contrato da fila entre a API (produtora) e o worker (consumidor).

export const NOME_FILA_WEBHOOK_WHATSAPP = 'webhook-whatsapp';

export interface DadosJobWebhookWhatsapp {
  /** Corpo do webhook já validado pela assinatura, ainda no formato da Meta. */
  payload: unknown;
  /** ISO 8601. Momento em que a API recebeu o webhook. */
  recebidoEm: string;
}
