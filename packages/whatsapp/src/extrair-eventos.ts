import type { MensagemMeta, PayloadWebhookMeta, StatusMeta, ValorAlteracaoMeta } from './tipos-webhook-meta.ts';

export interface EventoMensagemRecebida {
  tipoEvento: 'mensagem_recebida';
  phoneNumberId: string;
  telefoneWhatsapp: string; // wa_id: fonte da verdade, inclusive para o nono dígito
  nomePerfil: string | null;
  whatsappMessageId: string;
  tipo: string; // text, interactive, button, image, audio...
  conteudoTexto: string | null;
  /** Id do botão ou da linha da lista clicada (o título vai em conteudoTexto); null nos outros tipos. */
  idDaOpcaoEscolhida: string | null;
  recebidaEm: Date;
}

export type StatusEntrega = 'enviada' | 'entregue' | 'lida' | 'falhou';

export interface EventoStatusEntrega {
  tipoEvento: 'status_entrega';
  phoneNumberId: string;
  whatsappMessageId: string;
  status: StatusEntrega;
  atualizadoEm: Date;
}

export type EventoWebhookWhatsapp = EventoMensagemRecebida | EventoStatusEntrega;

const STATUS_META_PARA_STATUS_ENTREGA: Record<string, StatusEntrega> = {
  sent: 'enviada',
  delivered: 'entregue',
  read: 'lida',
  failed: 'falhou',
};

/**
 * Transforma o payload da Meta numa lista plana de eventos.
 * Itens incompletos ou de tipos desconhecidos são descartados, sem erro.
 */
export function extrairEventosDoWebhook(payload: unknown): EventoWebhookWhatsapp[] {
  const payloadMeta = payload as PayloadWebhookMeta | null;
  if (payloadMeta?.object !== 'whatsapp_business_account' || !Array.isArray(payloadMeta.entry)) {
    return [];
  }

  const eventos: EventoWebhookWhatsapp[] = [];
  for (const entrada of payloadMeta.entry) {
    for (const alteracao of entrada.changes ?? []) {
      if (alteracao.field !== 'messages' || !alteracao.value) {
        continue;
      }
      eventos.push(...extrairEventosDaAlteracao(alteracao.value));
    }
  }
  return eventos;
}

function extrairEventosDaAlteracao(valorAlteracao: ValorAlteracaoMeta): EventoWebhookWhatsapp[] {
  const phoneNumberId = valorAlteracao.metadata?.phone_number_id;
  if (!phoneNumberId) {
    return [];
  }

  const eventos: EventoWebhookWhatsapp[] = [];

  for (const mensagemMeta of valorAlteracao.messages ?? []) {
    const evento = converterMensagem(mensagemMeta, phoneNumberId, valorAlteracao);
    if (evento) {
      eventos.push(evento);
    }
  }

  for (const statusMeta of valorAlteracao.statuses ?? []) {
    const evento = converterStatus(statusMeta, phoneNumberId);
    if (evento) {
      eventos.push(evento);
    }
  }

  return eventos;
}

function converterMensagem(
  mensagemMeta: MensagemMeta,
  phoneNumberId: string,
  valorAlteracao: ValorAlteracaoMeta,
): EventoMensagemRecebida | null {
  if (!mensagemMeta.id || !mensagemMeta.from || !mensagemMeta.type) {
    return null;
  }

  const contatoDoRemetente = valorAlteracao.contacts?.find((contato) => contato.wa_id === mensagemMeta.from);

  return {
    tipoEvento: 'mensagem_recebida',
    phoneNumberId,
    telefoneWhatsapp: mensagemMeta.from,
    nomePerfil: contatoDoRemetente?.profile?.name ?? null,
    whatsappMessageId: mensagemMeta.id,
    tipo: mensagemMeta.type,
    conteudoTexto: extrairTextoDaMensagem(mensagemMeta),
    idDaOpcaoEscolhida: extrairIdDaOpcaoEscolhida(mensagemMeta),
    recebidaEm: converterTimestampMeta(mensagemMeta.timestamp),
  };
}

function extrairTextoDaMensagem(mensagemMeta: MensagemMeta): string | null {
  switch (mensagemMeta.type) {
    case 'text':
      return mensagemMeta.text?.body ?? null;
    case 'interactive':
      return mensagemMeta.interactive?.button_reply?.title ?? mensagemMeta.interactive?.list_reply?.title ?? null;
    case 'button':
      return mensagemMeta.button?.text ?? null;
    default:
      return null;
  }
}

function extrairIdDaOpcaoEscolhida(mensagemMeta: MensagemMeta): string | null {
  switch (mensagemMeta.type) {
    case 'interactive':
      return mensagemMeta.interactive?.button_reply?.id ?? mensagemMeta.interactive?.list_reply?.id ?? null;
    case 'button':
      return mensagemMeta.button?.payload ?? null;
    default:
      return null;
  }
}

function converterStatus(statusMeta: StatusMeta, phoneNumberId: string): EventoStatusEntrega | null {
  const statusEntrega = statusMeta.status ? STATUS_META_PARA_STATUS_ENTREGA[statusMeta.status] : undefined;
  if (!statusMeta.id || !statusEntrega) {
    return null;
  }

  return {
    tipoEvento: 'status_entrega',
    phoneNumberId,
    whatsappMessageId: statusMeta.id,
    status: statusEntrega,
    atualizadoEm: converterTimestampMeta(statusMeta.timestamp),
  };
}

/** A Meta manda segundos em texto. Sem valor válido, usa o momento atual. */
function converterTimestampMeta(timestampEmSegundos: string | undefined): Date {
  const segundos = Number(timestampEmSegundos);
  return Number.isFinite(segundos) && segundos > 0 ? new Date(segundos * 1000) : new Date();
}
