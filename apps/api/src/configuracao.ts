export interface ConfiguracaoDaApi {
  porta: number;
  urlRedis: string;
  tokenDeVerificacaoWhatsapp: string;
  segredoDoAppWhatsapp: string;
}

export function lerConfiguracaoDaApi(): ConfiguracaoDaApi {
  return {
    porta: Number(process.env.API_PORTA ?? 3000),
    urlRedis: lerVariavelObrigatoria('REDIS_URL'),
    tokenDeVerificacaoWhatsapp: lerVariavelObrigatoria('WHATSAPP_TOKEN_VERIFICACAO'),
    segredoDoAppWhatsapp: lerVariavelObrigatoria('WHATSAPP_SEGREDO_APP'),
  };
}

function lerVariavelObrigatoria(nomeDaVariavel: string): string {
  const valor = process.env[nomeDaVariavel];
  if (!valor) {
    throw new Error(`Variável de ambiente ${nomeDaVariavel} não definida (veja o .env.example)`);
  }
  return valor;
}
