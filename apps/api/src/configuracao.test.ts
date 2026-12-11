import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { lerConfiguracaoDaApi } from './configuracao.ts';

const VARIAVEIS_USADAS = [
  'API_PORTA',
  'COOKIE_SEGURO',
  'REDIS_URL',
  'WHATSAPP_TOKEN_VERIFICACAO',
  'WHATSAPP_SEGREDO_APP',
  'DATABASE_URL',
  'JWT_SEGREDO',
];

let valoresOriginais: Record<string, string | undefined>;

beforeEach(() => {
  valoresOriginais = Object.fromEntries(VARIAVEIS_USADAS.map((nomeDaVariavel) => [nomeDaVariavel, process.env[nomeDaVariavel]]));
  process.env.REDIS_URL = 'redis://ficticio:6379';
  process.env.WHATSAPP_TOKEN_VERIFICACAO = 'token-ficticio';
  process.env.WHATSAPP_SEGREDO_APP = 'segredo-ficticio';
  process.env.DATABASE_URL = 'postgres://ficticio:ficticio@ficticio:5432/ficticio';
  process.env.JWT_SEGREDO = 'segredo-jwt-ficticio';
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

describe('lerConfiguracaoDaApi: API_PORTA', () => {
  it('usa 3000 quando a variável não está definida', () => {
    delete process.env.API_PORTA;
    assert.equal(lerConfiguracaoDaApi().porta, 3000);
  });

  it('usa o valor quando é um inteiro válido', () => {
    process.env.API_PORTA = '4000';
    assert.equal(lerConfiguracaoDaApi().porta, 4000);
  });

  // Os casos gerais (vazio, espaços, texto, decimal) estão nos testes de @oficinabot/configuracao.
  // Aqui só a faixa própria da porta: de 1 a 65535.
  for (const valorForaDaFaixa of ['0', '70000']) {
    it(`lança erro para "${valorForaDaFaixa}", fora da faixa de 1 a 65535`, () => {
      process.env.API_PORTA = valorForaDaFaixa;
      assert.throws(() => lerConfiguracaoDaApi(), {
        message: `Variável de ambiente API_PORTA inválida: "${valorForaDaFaixa}". Use um inteiro de 1 a 65535 (veja o .env.example)`,
      });
    });
  }
});

describe('lerConfiguracaoDaApi: login', () => {
  it('exige JWT_SEGREDO', () => {
    delete process.env.JWT_SEGREDO;
    assert.throws(() => lerConfiguracaoDaApi(), {
      message: 'Variável de ambiente JWT_SEGREDO não definida (veja o .env.example)',
    });
  });

  it('COOKIE_SEGURO desligado por padrão e ligado com 1', () => {
    delete process.env.COOKIE_SEGURO;
    assert.equal(lerConfiguracaoDaApi().cookieSeguro, false);
    process.env.COOKIE_SEGURO = '1';
    assert.equal(lerConfiguracaoDaApi().cookieSeguro, true);
  });

  it('COOKIE_SEGURO só aceita 0 ou 1', () => {
    process.env.COOKIE_SEGURO = '2';
    assert.throws(() => lerConfiguracaoDaApi(), {
      message: 'Variável de ambiente COOKIE_SEGURO inválida: "2". Use um inteiro de 0 a 1 (veja o .env.example)',
    });
  });
});
