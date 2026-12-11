import { lerInteiroOpcional, lerVariavelObrigatoria } from '@oficinabot/configuracao';

export interface ConfiguracaoDoSimulador {
  porta: number;
  /** Webhook da API, para onde vão as mensagens do "cliente" e os status. */
  urlDoWebhook: string;
  /** App Secret usado para assinar os webhooks. Fica só no servidor, nunca vai ao navegador. */
  segredoDoApp: string;
  /** Token que o worker manda no Authorization ao "enviar" pela Cloud API. */
  tokenDeAcesso: string;
}

export function lerConfiguracaoDoSimulador(): ConfiguracaoDoSimulador {
  return {
    porta: lerInteiroOpcional('SIMULADOR_PORTA', 3100, 1, 65535),
    urlDoWebhook: process.env.SIMULADOR_URL_WEBHOOK?.trim() || 'http://127.0.0.1:3000/webhooks/whatsapp',
    segredoDoApp: lerVariavelObrigatoria('WHATSAPP_SEGREDO_APP'),
    tokenDeAcesso: lerVariavelObrigatoria('WHATSAPP_TOKEN_ACESSO'),
  };
}
