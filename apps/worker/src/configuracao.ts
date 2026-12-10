export interface ConfiguracaoDoWorker {
  urlRedis: string;
  urlBanco: string;
  jobsSimultaneos: number;
}

export function lerConfiguracaoDoWorker(): ConfiguracaoDoWorker {
  return {
    urlRedis: lerVariavelObrigatoria('REDIS_URL'),
    urlBanco: lerVariavelObrigatoria('DATABASE_URL'),
    jobsSimultaneos: Number(process.env.WORKER_JOBS_SIMULTANEOS ?? 5),
  };
}

function lerVariavelObrigatoria(nomeDaVariavel: string): string {
  const valor = process.env[nomeDaVariavel];
  if (!valor) {
    throw new Error(`Variável de ambiente ${nomeDaVariavel} não definida (veja o .env.example)`);
  }
  return valor;
}
