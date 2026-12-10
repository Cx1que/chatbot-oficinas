import { lerInteiroOpcional, lerVariavelObrigatoria } from '@oficinabot/configuracao';

export interface ConfiguracaoDoWorker {
  urlRedis: string;
  urlBanco: string;
  jobsSimultaneos: number;
}

export function lerConfiguracaoDoWorker(): ConfiguracaoDoWorker {
  return {
    urlRedis: lerVariavelObrigatoria('REDIS_URL'),
    urlBanco: lerVariavelObrigatoria('DATABASE_URL'),
    jobsSimultaneos: lerInteiroOpcional('WORKER_JOBS_SIMULTANEOS', 5, 1),
  };
}
