const FORMATO_DE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Confere o formato antes de consultar: um id que não é UUID levaria o Postgres
 * a lançar erro (viraria 500). Quem chama trata como "não encontrado".
 */
export function ehUuid(valor: string): boolean {
  return FORMATO_DE_UUID.test(valor);
}
