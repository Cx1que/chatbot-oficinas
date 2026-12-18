import { lerInteiroOpcional, lerVariavelObrigatoria } from '@oficinabot/configuracao';

export interface ConfiguracaoDoWorker {
  urlRedis: string;
  urlBanco: string;
  jobsSimultaneos: number;
  /** Espera antes de decidir a resposta, para juntar as mensagens picadas do cliente (#18). */
  esperaParaAgruparMs: number;
  /** Base da Cloud API: o simulador no desenvolvimento, a Meta em produção. */
  urlApiWhatsapp: string;
  tokenDeAcessoWhatsapp: string;
}

export function lerConfiguracaoDoWorker(): ConfiguracaoDoWorker {
  return {
    urlRedis: lerVariavelObrigatoria('REDIS_URL'),
    urlBanco: lerVariavelObrigatoria('DATABASE_URL'),
    jobsSimultaneos: lerInteiroOpcional('WORKER_JOBS_SIMULTANEOS', 5, 1),
    esperaParaAgruparMs: lerInteiroOpcional('WORKER_ESPERA_PARA_AGRUPAR_MS', 4000, 0, 60_000),
    urlApiWhatsapp: lerVariavelObrigatoria('WHATSAPP_API_URL'),
    tokenDeAcessoWhatsapp: lerVariavelObrigatoria('WHATSAPP_TOKEN_ACESSO'),
  };
}
