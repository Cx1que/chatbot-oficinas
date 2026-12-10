// Formato do corpo que a WhatsApp Cloud API envia ao webhook.
// Só os campos que o OficinaBot usa; os nomes seguem a Meta.
// Todos opcionais: o payload vem de fora e é lido de forma defensiva.

export interface PayloadWebhookMeta {
  object?: string;
  entry?: EntradaWebhookMeta[];
}

export interface EntradaWebhookMeta {
  id?: string; // ID da conta WhatsApp Business (WABA)
  changes?: AlteracaoWebhookMeta[];
}

export interface AlteracaoWebhookMeta {
  field?: string;
  value?: ValorAlteracaoMeta;
}

export interface ValorAlteracaoMeta {
  messaging_product?: string;
  metadata?: {
    display_phone_number?: string;
    phone_number_id?: string;
  };
  contacts?: ContatoMeta[];
  messages?: MensagemMeta[];
  statuses?: StatusMeta[];
}

export interface ContatoMeta {
  wa_id?: string;
  profile?: { name?: string };
}

export interface MensagemMeta {
  id?: string;
  from?: string;
  timestamp?: string; // segundos desde 1970, em texto
  type?: string;
  text?: { body?: string };
  interactive?: {
    type?: string;
    button_reply?: { id?: string; title?: string };
    list_reply?: { id?: string; title?: string; description?: string };
  };
  button?: { payload?: string; text?: string };
}

export interface StatusMeta {
  id?: string;
  status?: string; // sent, delivered, read, failed
  timestamp?: string;
  recipient_id?: string;
}
