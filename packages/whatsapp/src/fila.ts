import type { ConteudoDaMensagem, DestinoDaMensagem } from './envio/tipos-envio.ts';

// Contratos das filas do WhatsApp.

// Webhook: a API (produtora) enfileira, o worker (consumidor) processa.
export const NOME_FILA_WEBHOOK_WHATSAPP = 'webhook-whatsapp';

export interface DadosJobWebhookWhatsapp {
  /** Corpo do webhook já validado pela assinatura, ainda no formato da Meta. */
  payload: unknown;
  /** ISO 8601. Momento em que a API recebeu o webhook. */
  recebidoEm: string;
}

// Envio: o worker enfileira a resposta ao processar o webhook e outro consumidor
// do worker envia. Fila separada: falha ou lentidão da Meta não segura o
// processamento das mensagens recebidas, e o envio tem as próprias tentativas.
export const NOME_FILA_ENVIO_WHATSAPP = 'envio-whatsapp';

export interface DadosJobEnvioWhatsapp {
  oficinaId: string;
  conversaId: string;
  destino: DestinoDaMensagem;
  conteudo: ConteudoDaMensagem;
  /** Id (em `mensagem`) da mensagem recebida que originou esta resposta. */
  mensagemRecebidaId: string;
  /**
   * Preenchido pelo worker logo depois do envio dar certo. Numa repetição do job
   * (ex.: a gravação da saída falhou), indica que a mensagem já saiu: não reenviar.
   */
  whatsappMessageIdEnviado?: string;
}

// Decisão da resposta (#18): ao registrar a mensagem, o worker agenda um job atrasado nesta
// fila. Ao rodar, ele decide a resposta ao grupo de mensagens picadas: só a mais nova da
// conversa responde, pelo grupo todo. Fila própria: o job do webhook só grava e agenda (termina
// rápido), e a espera e as tentativas da decisão não se misturam com as do webhook nem do envio.
export const NOME_FILA_DECISAO_RESPOSTA = 'decisao-resposta';

export interface DadosJobDecisaoResposta {
  oficinaId: string;
  conversaId: string;
  /** Id (em `mensagem`) da mensagem recebida que agendou esta decisão. */
  mensagemId: string;
  /** Id do botão ou da linha clicada (não fica gravado em `mensagem`); null nos outros tipos. */
  idDaOpcaoEscolhida: string | null;
  destino: DestinoDaMensagem;
}

/** Uma decisão por mensagem recebida: agendar de novo (webhook repetido) não cria outro job. */
export function gerarIdDoJobDeDecisao(mensagemId: string): string {
  return `decidir-${mensagemId}`;
}

/**
 * jobId determinístico: a mesma mensagem recebida gera no máximo um job de resposta
 * enquanto o job estiver guardado no Redis, mesmo se o webhook for reprocessado.
 * Com hífen, não dois-pontos: o BullMQ recusa ":" em ids personalizados.
 */
export function gerarIdDoJobDeResposta(mensagemRecebidaId: string): string {
  return `resposta-${mensagemRecebidaId}`;
}
