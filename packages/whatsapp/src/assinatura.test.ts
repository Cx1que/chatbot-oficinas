import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { assinaturaDoWebhookEhValida, calcularAssinaturaDoWebhook } from './assinatura.ts';

const SEGREDO_DO_APP = 'segredo-de-teste';
const CORPO_BRUTO = Buffer.from('{"object":"whatsapp_business_account","entry":[]}');

describe('assinaturaDoWebhookEhValida', () => {
  it('aceita a assinatura calculada com o mesmo segredo e o mesmo corpo', () => {
    const assinatura = calcularAssinaturaDoWebhook(CORPO_BRUTO, SEGREDO_DO_APP);
    assert.equal(assinaturaDoWebhookEhValida(CORPO_BRUTO, assinatura, SEGREDO_DO_APP), true);
  });

  it('rejeita assinatura feita com outro segredo', () => {
    const assinatura = calcularAssinaturaDoWebhook(CORPO_BRUTO, 'outro-segredo');
    assert.equal(assinaturaDoWebhookEhValida(CORPO_BRUTO, assinatura, SEGREDO_DO_APP), false);
  });

  it('rejeita quando o corpo foi alterado depois de assinado', () => {
    const assinatura = calcularAssinaturaDoWebhook(CORPO_BRUTO, SEGREDO_DO_APP);
    const corpoAlterado = Buffer.from('{"object":"whatsapp_business_account","entry":[{}]}');
    assert.equal(assinaturaDoWebhookEhValida(corpoAlterado, assinatura, SEGREDO_DO_APP), false);
  });

  it('rejeita cabeçalho ausente, sem prefixo ou com hex inválido', () => {
    const assinaturaHex = calcularAssinaturaDoWebhook(CORPO_BRUTO, SEGREDO_DO_APP).slice('sha256='.length);
    assert.equal(assinaturaDoWebhookEhValida(CORPO_BRUTO, undefined, SEGREDO_DO_APP), false);
    assert.equal(assinaturaDoWebhookEhValida(CORPO_BRUTO, assinaturaHex, SEGREDO_DO_APP), false);
    assert.equal(assinaturaDoWebhookEhValida(CORPO_BRUTO, 'sha256=xyz', SEGREDO_DO_APP), false);
  });
});
