import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { UnrecoverableError } from 'bullmq';
import { ErroDeEnvioDoWhatsapp, ErroDeLimiteDoWhatsapp } from '@oficinabot/whatsapp';
import { classificarErroDeEnvio, motivoDoErroDefinitivo } from './erros-de-envio.ts';

describe('classificação dos erros de envio', () => {
  it('limite do WhatsApp estourado é definitivo (UnrecoverableError, sem novas tentativas)', () => {
    const erro = new ErroDeLimiteDoWhatsapp('A mensagem tem 4 botões; o WhatsApp aceita de 1 a 3');
    const classificado = classificarErroDeEnvio(erro);
    assert.ok(classificado instanceof UnrecoverableError);
    assert.match((classificado as Error).message, /fora dos limites do WhatsApp: A mensagem tem 4 botões/);
  });

  it('HTTP 400 é definitivo', () => {
    const classificado = classificarErroDeEnvio(new ErroDeEnvioDoWhatsapp(400, '(#100) Invalid parameter'));
    assert.ok(classificado instanceof UnrecoverableError);
    assert.match((classificado as Error).message, /recusada pela API do WhatsApp: .*HTTP 400: \(#100\) Invalid parameter/);
  });

  it('rede, tempo limite, 401, 403, 429 e 5xx continuam repetíveis (o erro volta como veio)', () => {
    const errosRepetiveis: unknown[] = [
      new TypeError('fetch failed'),
      new DOMException('The operation was aborted due to timeout', 'TimeoutError'),
      new ErroDeEnvioDoWhatsapp(401, 'Invalid OAuth access token.'),
      new ErroDeEnvioDoWhatsapp(403, 'Permissão negada'),
      new ErroDeEnvioDoWhatsapp(429, 'Limite de taxa'),
      new ErroDeEnvioDoWhatsapp(500, 'Erro interno'),
      new ErroDeEnvioDoWhatsapp(503, 'Indisponível'),
    ];
    for (const erro of errosRepetiveis) {
      assert.equal(motivoDoErroDefinitivo(erro), null, `deveria ser repetível: ${String(erro)}`);
      assert.equal(classificarErroDeEnvio(erro), erro);
    }
  });
});
