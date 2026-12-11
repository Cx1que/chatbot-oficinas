import { UnrecoverableError } from 'bullmq';
import { ErroDeEnvioDoWhatsapp, ErroDeLimiteDoWhatsapp } from '@oficinabot/whatsapp';

// Erros de envio que não se resolvem com o tempo: repetir o job só atrasa o
// aviso e gasta tentativas. Os demais (rede, tempo limite, 401, 403, 429, 5xx)
// podem se resolver (configuração corrigida, limite de taxa, instabilidade) e
// seguem com as tentativas e a espera exponencial do BullMQ.

const STATUS_HTTP_DEFINITIVOS = new Set([400]);

/** Motivo, se o erro for definitivo; null se vale tentar de novo. */
export function motivoDoErroDefinitivo(erro: unknown): string | null {
  if (erro instanceof ErroDeLimiteDoWhatsapp) {
    return `conteúdo fora dos limites do WhatsApp: ${erro.message}`;
  }
  if (erro instanceof ErroDeEnvioDoWhatsapp && STATUS_HTTP_DEFINITIVOS.has(erro.statusHttp)) {
    return `requisição recusada pela API do WhatsApp: ${erro.message}`;
  }
  return null;
}

/**
 * Erro definitivo vira UnrecoverableError (o BullMQ encerra o job sem novas
 * tentativas); qualquer outro volta como veio.
 */
export function classificarErroDeEnvio(erro: unknown): unknown {
  const motivo = motivoDoErroDefinitivo(erro);
  return motivo === null ? erro : new UnrecoverableError(motivo);
}
