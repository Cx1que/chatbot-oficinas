import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { lerConfiguracaoDoWorker } from './configuracao.ts';

const VARIAVEIS_USADAS = [
  'WORKER_JOBS_SIMULTANEOS',
  'WORKER_ESPERA_PARA_AGRUPAR_MS',
  'REDIS_URL',
  'DATABASE_URL',
  'WHATSAPP_API_URL',
  'WHATSAPP_TOKEN_ACESSO',
];

let valoresOriginais: Record<string, string | undefined>;

beforeEach(() => {
  valoresOriginais = Object.fromEntries(VARIAVEIS_USADAS.map((nomeDaVariavel) => [nomeDaVariavel, process.env[nomeDaVariavel]]));
  process.env.REDIS_URL = 'redis://ficticio:6379';
  process.env.DATABASE_URL = 'postgres://ficticio:ficticio@ficticio:5432/ficticio';
  process.env.WHATSAPP_API_URL = 'http://ficticio/v23.0';
  process.env.WHATSAPP_TOKEN_ACESSO = 'token-ficticio';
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

describe('lerConfiguracaoDoWorker: WORKER_JOBS_SIMULTANEOS', () => {
  it('usa 5 quando a variável não está definida', () => {
    delete process.env.WORKER_JOBS_SIMULTANEOS;
    assert.equal(lerConfiguracaoDoWorker().jobsSimultaneos, 5);
  });

  it('usa o valor quando é um inteiro válido', () => {
    process.env.WORKER_JOBS_SIMULTANEOS = '10';
    assert.equal(lerConfiguracaoDoWorker().jobsSimultaneos, 10);
  });

  // Os casos gerais (vazio, espaços, texto, decimal) estão nos testes de @oficinabot/configuracao.
  // Aqui só a faixa própria: pelo menos 1 job, sem máximo.
  it('lança erro para "0", abaixo do mínimo de 1', () => {
    process.env.WORKER_JOBS_SIMULTANEOS = '0';
    assert.throws(() => lerConfiguracaoDoWorker(), {
      message: 'Variável de ambiente WORKER_JOBS_SIMULTANEOS inválida: "0". Use um inteiro maior ou igual a 1 (veja o .env.example)',
    });
  });
});

describe('lerConfiguracaoDoWorker: WORKER_ESPERA_PARA_AGRUPAR_MS (#18)', () => {
  it('usa 4000 quando a variável não está definida ou está vazia', () => {
    delete process.env.WORKER_ESPERA_PARA_AGRUPAR_MS;
    assert.equal(lerConfiguracaoDoWorker().esperaParaAgruparMs, 4000);
    process.env.WORKER_ESPERA_PARA_AGRUPAR_MS = '';
    assert.equal(lerConfiguracaoDoWorker().esperaParaAgruparMs, 4000);
  });

  it('aceita de 0 (sem espera) a 60000', () => {
    process.env.WORKER_ESPERA_PARA_AGRUPAR_MS = '0';
    assert.equal(lerConfiguracaoDoWorker().esperaParaAgruparMs, 0);
    process.env.WORKER_ESPERA_PARA_AGRUPAR_MS = '60000';
    assert.equal(lerConfiguracaoDoWorker().esperaParaAgruparMs, 60_000);
  });

  it('lança erro para negativo e acima de 60000', () => {
    for (const valorInvalido of ['-1', '60001']) {
      process.env.WORKER_ESPERA_PARA_AGRUPAR_MS = valorInvalido;
      assert.throws(() => lerConfiguracaoDoWorker(), /WORKER_ESPERA_PARA_AGRUPAR_MS inválida/);
    }
  });
});

describe('lerConfiguracaoDoWorker: envio pelo WhatsApp', () => {
  it('exige WHATSAPP_API_URL e WHATSAPP_TOKEN_ACESSO', () => {
    delete process.env.WHATSAPP_TOKEN_ACESSO;
    assert.throws(() => lerConfiguracaoDoWorker(), /WHATSAPP_TOKEN_ACESSO não definida/);
    process.env.WHATSAPP_TOKEN_ACESSO = 'token-ficticio';
    delete process.env.WHATSAPP_API_URL;
    assert.throws(() => lerConfiguracaoDoWorker(), /WHATSAPP_API_URL não definida/);
  });
});
