import { createHash, randomBytes } from 'node:crypto';

/** Valor opaco e aleatório (256 bits). Só o cliente o conhece; o banco guarda o hash. */
export function gerarTokenDeRenovacao(): string {
  return randomBytes(32).toString('base64url');
}

/**
 * SHA-256 do token. Basta um hash rápido: o token já é aleatório e longo, então
 * não há o que adivinhar por força bruta (diferente de uma senha).
 */
export function calcularHashDoTokenDeRenovacao(tokenDeRenovacao: string): string {
  return createHash('sha256').update(tokenDeRenovacao).digest('hex');
}
