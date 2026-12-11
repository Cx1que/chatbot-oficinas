import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto';

// Formato guardado em usuario.senha_hash:
//   scrypt$N$r$p$saltBase64$hashBase64
// Os parâmetros ficam junto do hash: dá para endurecê-los no futuro sem
// invalidar as senhas antigas (cada hash é conferido com os próprios parâmetros).

const PREFIXO_ALGORITMO = 'scrypt';
const PARAMETROS_ATUAIS = { custo: 2 ** 15, tamanhoDoBloco: 8, paralelismo: 1 };
const TAMANHO_DO_SALT_EM_BYTES = 16;
const TAMANHO_DO_HASH_EM_BYTES = 64;

interface ParametrosScrypt {
  custo: number; // N
  tamanhoDoBloco: number; // r
  paralelismo: number; // p
}

function calcularScrypt(senha: string, salt: Buffer, parametros: ParametrosScrypt, tamanho: number): Promise<Buffer> {
  const opcoes: ScryptOptions = {
    N: parametros.custo,
    r: parametros.tamanhoDoBloco,
    p: parametros.paralelismo,
    // Memória usada: 128 * N * r. O dobro dá folga sobre o limite padrão de 32 MiB.
    maxmem: 2 * 128 * parametros.custo * parametros.tamanhoDoBloco,
  };
  return new Promise((resolver, rejeitar) => {
    scrypt(senha.normalize('NFC'), salt, tamanho, opcoes, (erro, hashDerivado) => {
      if (erro) {
        rejeitar(erro);
      } else {
        resolver(hashDerivado);
      }
    });
  });
}

export async function gerarHashDeSenha(senha: string): Promise<string> {
  const salt = randomBytes(TAMANHO_DO_SALT_EM_BYTES);
  const hashDerivado = await calcularScrypt(senha, salt, PARAMETROS_ATUAIS, TAMANHO_DO_HASH_EM_BYTES);
  return [
    PREFIXO_ALGORITMO,
    PARAMETROS_ATUAIS.custo,
    PARAMETROS_ATUAIS.tamanhoDoBloco,
    PARAMETROS_ATUAIS.paralelismo,
    salt.toString('base64'),
    hashDerivado.toString('base64'),
  ].join('$');
}

/** Confere a senha contra o hash guardado. Hash em formato desconhecido nunca confere. */
export async function senhaConfere(senha: string, hashGuardado: string): Promise<boolean> {
  const partes = hashGuardado.split('$');
  if (partes.length !== 6 || partes[0] !== PREFIXO_ALGORITMO) {
    return false;
  }
  const [, custoTexto, tamanhoDoBlocoTexto, paralelismoTexto, saltBase64, hashBase64] = partes as [
    string, string, string, string, string, string,
  ];
  const parametros: ParametrosScrypt = {
    custo: Number(custoTexto),
    tamanhoDoBloco: Number(tamanhoDoBlocoTexto),
    paralelismo: Number(paralelismoTexto),
  };
  if (!Object.values(parametros).every((valor) => Number.isSafeInteger(valor) && valor > 0)) {
    return false;
  }

  const hashEsperado = Buffer.from(hashBase64, 'base64');
  if (hashEsperado.length === 0) {
    return false;
  }
  let hashCalculado: Buffer;
  try {
    hashCalculado = await calcularScrypt(senha, Buffer.from(saltBase64, 'base64'), parametros, hashEsperado.length);
  } catch {
    return false; // parâmetros que o scrypt recusa (ex.: N que não é potência de 2)
  }
  return timingSafeEqual(hashCalculado, hashEsperado);
}

let hashFicticioEmCache: Promise<string> | undefined;

/**
 * Hash de uma senha aleatória, com os parâmetros atuais. Quando o e-mail não
 * existe, o login confere a senha contra ele: o tempo de resposta fica igual
 * ao de um e-mail cadastrado e não denuncia quais e-mails existem.
 */
export function obterHashFicticio(): Promise<string> {
  hashFicticioEmCache ??= gerarHashDeSenha(randomBytes(32).toString('base64'));
  return hashFicticioEmCache;
}
