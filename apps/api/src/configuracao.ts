import { lerInteiroOpcional, lerVariavelObrigatoria } from '@oficinabot/configuracao';

export interface ConfiguracaoDaApi {
  host: string;
  porta: number;
  urlRedis: string;
  tokenDeVerificacaoWhatsapp: string;
  segredoDoAppWhatsapp: string;
}

export function lerConfiguracaoDaApi(): ConfiguracaoDaApi {
  return {
    // Só a própria máquina por padrão. Em deploy ou container, use API_HOST=0.0.0.0.
    // Vazio ou só espaços também usa o padrão, como em lerInteiroOpcional.
    host: process.env.API_HOST?.trim() || '127.0.0.1',
    porta: lerInteiroOpcional('API_PORTA', 3000, 1, 65535),
    urlRedis: lerVariavelObrigatoria('REDIS_URL'),
    tokenDeVerificacaoWhatsapp: lerVariavelObrigatoria('WHATSAPP_TOKEN_VERIFICACAO'),
    segredoDoAppWhatsapp: lerVariavelObrigatoria('WHATSAPP_SEGREDO_APP'),
  };
}
