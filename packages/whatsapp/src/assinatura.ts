import { createHmac, timingSafeEqual } from 'node:crypto';

const PREFIXO_ASSINATURA = 'sha256=';

/**
 * Assinatura que a Meta envia no cabeçalho X-Hub-Signature-256:
 * "sha256=" + HMAC-SHA256 do corpo bruto, com o App Secret como chave.
 */
export function calcularAssinaturaDoWebhook(corpoBruto: Buffer, segredoDoApp: string): string {
  const assinaturaHex = createHmac('sha256', segredoDoApp).update(corpoBruto).digest('hex');
  return PREFIXO_ASSINATURA + assinaturaHex;
}

/**
 * Confere o cabeçalho X-Hub-Signature-256 contra o corpo bruto da requisição.
 * O corpo precisa ser exatamente o recebido: o JSON reformatado muda o HMAC.
 */
export function assinaturaDoWebhookEhValida(
  corpoBruto: Buffer,
  cabecalhoAssinatura: string | undefined,
  segredoDoApp: string,
): boolean {
  if (!cabecalhoAssinatura?.startsWith(PREFIXO_ASSINATURA)) {
    return false;
  }

  const assinaturaRecebida = Buffer.from(cabecalhoAssinatura.slice(PREFIXO_ASSINATURA.length), 'hex');
  const assinaturaEsperada = createHmac('sha256', segredoDoApp).update(corpoBruto).digest();

  // timingSafeEqual exige o mesmo tamanho; hex inválido gera um buffer menor.
  if (assinaturaRecebida.length !== assinaturaEsperada.length) {
    return false;
  }
  return timingSafeEqual(assinaturaRecebida, assinaturaEsperada);
}
