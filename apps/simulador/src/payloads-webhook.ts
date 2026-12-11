// Payloads do webhook no formato exato que a Cloud API envia, para o simulador
// fazer o papel da Meta. Referência: webhooks "messages" da WhatsApp Cloud API.

const ID_DA_CONTA_SIMULADA = 'WABA-SIMULADOR';
const NUMERO_DE_EXIBICAO_SIMULADO = '5500000000000';

export interface RemetenteSimulado {
  /** Número da oficina que recebe. */
  phoneNumberId: string;
  /** wa_id do cliente. */
  telefone: string;
  /** Nome do perfil do cliente no WhatsApp. */
  nome: string;
}

export type MensagemDoClienteSimulado =
  | { tipo: 'texto'; texto: string }
  | { tipo: 'resposta_botao'; idDaOpcao: string; tituloDaOpcao: string; idDaMensagemDoBot: string }
  | { tipo: 'resposta_lista'; idDaOpcao: string; tituloDaOpcao: string; descricaoDaOpcao?: string; idDaMensagemDoBot: string };

export type StatusSimulado = 'sent' | 'delivered' | 'read';

function envelopeDoWebhook(phoneNumberId: string, valor: Record<string, unknown>): object {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: ID_DA_CONTA_SIMULADA,
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: NUMERO_DE_EXIBICAO_SIMULADO, phone_number_id: phoneNumberId },
              ...valor,
            },
          },
        ],
      },
    ],
  };
}

function timestampEmSegundos(momento: Date): string {
  return String(Math.floor(momento.getTime() / 1000));
}

export function montarWebhookDeMensagem(
  remetente: RemetenteSimulado,
  whatsappMessageId: string,
  mensagem: MensagemDoClienteSimulado,
  momento: Date = new Date(),
): object {
  const camposComuns = { from: remetente.telefone, id: whatsappMessageId, timestamp: timestampEmSegundos(momento) };

  let mensagemMeta: Record<string, unknown>;
  switch (mensagem.tipo) {
    case 'texto':
      mensagemMeta = { ...camposComuns, type: 'text', text: { body: mensagem.texto } };
      break;
    case 'resposta_botao':
      mensagemMeta = {
        // context: a mensagem do bot que tinha o botão, como a Meta envia.
        context: { from: NUMERO_DE_EXIBICAO_SIMULADO, id: mensagem.idDaMensagemDoBot },
        ...camposComuns,
        type: 'interactive',
        interactive: { type: 'button_reply', button_reply: { id: mensagem.idDaOpcao, title: mensagem.tituloDaOpcao } },
      };
      break;
    case 'resposta_lista':
      mensagemMeta = {
        context: { from: NUMERO_DE_EXIBICAO_SIMULADO, id: mensagem.idDaMensagemDoBot },
        ...camposComuns,
        type: 'interactive',
        interactive: {
          type: 'list_reply',
          list_reply: {
            id: mensagem.idDaOpcao,
            title: mensagem.tituloDaOpcao,
            ...(mensagem.descricaoDaOpcao ? { description: mensagem.descricaoDaOpcao } : {}),
          },
        },
      };
      break;
  }

  return envelopeDoWebhook(remetente.phoneNumberId, {
    contacts: [{ profile: { name: remetente.nome }, wa_id: remetente.telefone }],
    messages: [mensagemMeta],
  });
}

export function montarWebhookDeStatus(
  phoneNumberId: string,
  telefoneDoCliente: string,
  whatsappMessageId: string,
  status: StatusSimulado,
  momento: Date = new Date(),
): object {
  return envelopeDoWebhook(phoneNumberId, {
    statuses: [{ id: whatsappMessageId, status, timestamp: timestampEmSegundos(momento), recipient_id: telefoneDoCliente }],
  });
}
