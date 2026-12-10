import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { lerConfiguracaoDaApi } from './configuracao.ts';

const VARIAVEIS_USADAS = ['API_PORTA', 'REDIS_URL', 'WHATSAPP_TOKEN_VERIFICACAO', 'WHATSAPP_SEGREDO_APP'];

describe('lerConfiguracaoDaApi: API_PORTA', () => {
  let valoresOriginais: Record<string, string | undefined>;

  beforeEach(() => {
    valoresOriginais = Object.fromEntries(VARIAVEIS_USADAS.map((nomeDaVariavel) => [nomeDaVariavel, process.env[nomeDaVariavel]]));
    process.env.REDIS_URL = 'redis://ficticio:6379';
    process.env.WHATSAPP_TOKEN_VERIFICACAO = 'token-ficticio';
    process.env.WHATSAPP_SEGREDO_APP = 'segredo-ficticio';
  });

  afterEach(() => {
    for (const [nomeDaVariavel, valorOriginal] of Object.entries(valoresOriginais)) {
      if (valorOriginal === undefined) {
        delete process.env[nomeDaVariavel];
      } else {
        process.env[nomeDaVariavel] = valorOriginal;
      }
    }
  });

  it('usa 3000 quando a variável não está definida', () => {
    delete process.env.API_PORTA;
    assert.equal(lerConfiguracaoDaApi().porta, 3000);
  });

  it('usa 3000 quando a variável está vazia', () => {
    process.env.API_PORTA = '';
    assert.equal(lerConfiguracaoDaApi().porta, 3000);
  });

  it('usa 3000 quando a variável só tem espaços', () => {
    process.env.API_PORTA = '   ';
    assert.equal(lerConfiguracaoDaApi().porta, 3000);
  });

  it('usa o valor quando é um inteiro válido', () => {
    process.env.API_PORTA = '4000';
    assert.equal(lerConfiguracaoDaApi().porta, 4000);
  });

  for (const valorInvalido of ['abc', '0', '-1', '3.5', '70000']) {
    it(`lança erro para "${valorInvalido}"`, () => {
      process.env.API_PORTA = valorInvalido;
      assert.throws(() => lerConfiguracaoDaApi(), {
        message: `Variável de ambiente API_PORTA inválida: "${valorInvalido}". Use um inteiro de 1 a 65535 (veja o .env.example)`,
      });
    });
  }
});
