import { lerInteiroOpcional, lerVariavelObrigatoria } from '@oficinabot/configuracao';

export interface ConfiguracaoDoWorker {
  urlRedis: string;
  urlBanco: string;
  jobsSimultaneos: number;
  /** Base da Cloud API: o simulador no desenvolvimento, a Meta em produção. */
  urlApiWhatsapp: string;
  tokenDeAcessoWhatsapp: string;
  /** Resposta provisória de desenvolvimento (WORKER_RESPOSTA_ECO=1). Sai com o menu da #10. */
  respostaEco: boolean;
}

export function lerConfiguracaoDoWorker(): ConfiguracaoDoWorker {
  return {
    urlRedis: lerVariavelObrigatoria('REDIS_URL'),
    urlBanco: lerVariavelObrigatoria('DATABASE_URL'),
    jobsSimultaneos: lerInteiroOpcional('WORKER_JOBS_SIMULTANEOS', 5, 1),
    urlApiWhatsapp: lerVariavelObrigatoria('WHATSAPP_API_URL'),
    tokenDeAcessoWhatsapp: lerVariavelObrigatoria('WHATSAPP_TOKEN_ACESSO'),
    respostaEco: lerInteiroOpcional('WORKER_RESPOSTA_ECO', 0, 0, 1) === 1,
  };
}
