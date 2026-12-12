import { RESPOSTAS_DE_ERRO, semCorpo } from './comuns.ts';

const TAG = ['Webhook do WhatsApp'];

export const ESQUEMA_ROTA_VERIFICAR_WEBHOOK = {
  summary: 'Verificação do webhook pela Meta',
  description:
    'Público, chamado pela Meta ao configurar o webhook. Se hub.mode for "subscribe" e hub.verify_token for igual a WHATSAPP_TOKEN_VERIFICACAO, responde o hub.challenge em texto puro; senão, 403 sem corpo.',
  tags: TAG,
  querystring: {
    type: 'object',
    properties: {
      'hub.mode': { type: 'string', description: 'Sempre "subscribe".', examples: ['subscribe'] },
      'hub.verify_token': { type: 'string', description: 'Token combinado com a Meta (WHATSAPP_TOKEN_VERIFICACAO).' },
      'hub.challenge': { type: 'string', description: 'Valor que precisa voltar no corpo da resposta.', examples: ['1158201444'] },
    },
  },
  response: {
    200: { type: 'string', description: 'O hub.challenge, em text/plain.', examples: ['1158201444'] },
    403: semCorpo('Token de verificação não confere.'),
  },
} as const;

// Sem esquema de body: a rota precisa do corpo bruto (Buffer) para conferir a assinatura.
export const ESQUEMA_ROTA_RECEBER_WEBHOOK = {
  summary: 'Recebe mensagens e status do WhatsApp',
  description:
    'Público, chamado pela Meta (ou pelo simulador). Corpo no formato do webhook "messages" da WhatsApp Cloud API (object: "whatsapp_business_account", entry[].changes[].value com messages ou statuses), enviado como application/json. ' +
    'O cabeçalho X-Hub-Signature-256 ("sha256=" + HMAC-SHA256 do corpo bruto com o App Secret, WHATSAPP_SEGREDO_APP) é conferido sobre os bytes exatos recebidos. ' +
    'Com assinatura válida, o evento vai para a fila e a resposta sai na hora, sem esperar o processamento.',
  tags: TAG,
  response: {
    200: semCorpo('Recebido e enfileirado.'),
    400: semCorpo('Assinatura válida, mas o corpo não é JSON.'),
    401: semCorpo('Assinatura X-Hub-Signature-256 ausente ou inválida.'),
    500: { ...RESPOSTAS_DE_ERRO.inesperado, description: 'Não foi possível enfileirar (ex.: Redis fora); a Meta reenvia o webhook depois.' },
  },
} as const;
