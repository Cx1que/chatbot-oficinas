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

function lerVariavelObrigatoria(nomeDaVariavel: string): string {
  const valor = process.env[nomeDaVariavel];
  if (!valor) {
    throw new Error(`Variável de ambiente ${nomeDaVariavel} não definida (veja o .env.example)`);
  }
  return valor;
}

/**
 * Lê um inteiro opcional. Ausente, vazio ou só espaços usa o padrão (o .env.example
 * traz as variáveis vazias, e o --env-file as carrega como ""). Qualquer outro valor
 * fora de um inteiro no intervalo interrompe a inicialização.
 */
function lerInteiroOpcional(
  nomeDaVariavel: string,
  valorPadrao: number,
  valorMinimo: number,
  valorMaximo: number = Number.MAX_SAFE_INTEGER,
): number {
  const valorRecebido = process.env[nomeDaVariavel];
  const valorSemEspacos = valorRecebido?.trim() ?? '';
  if (valorSemEspacos === '') {
    return valorPadrao;
  }

  const valorNumerico = Number(valorSemEspacos);
  const ehInteiroNoIntervalo =
    /^\d+$/.test(valorSemEspacos) &&
    Number.isSafeInteger(valorNumerico) &&
    valorNumerico >= valorMinimo &&
    valorNumerico <= valorMaximo;

  if (!ehInteiroNoIntervalo) {
    const faixaAceita =
      valorMaximo === Number.MAX_SAFE_INTEGER
        ? `um inteiro maior ou igual a ${valorMinimo}`
        : `um inteiro de ${valorMinimo} a ${valorMaximo}`;
    throw new Error(
      `Variável de ambiente ${nomeDaVariavel} inválida: "${valorRecebido}". Use ${faixaAceita} (veja o .env.example)`,
    );
  }
  return valorNumerico;
}
