import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { lerConfiguracaoDoWorker } from './configuracao.ts';

const VARIAVEIS_USADAS = [
  'WORKER_JOBS_SIMULTANEOS',
  'WORKER_RESPOSTA_ECO',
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

describe('lerConfiguracaoDoWorker: envio pelo WhatsApp', () => {
  it('WORKER_RESPOSTA_ECO desligado por padrão, ligado com 1 e recusa outros valores', () => {
    delete process.env.WORKER_RESPOSTA_ECO;
    assert.equal(lerConfiguracaoDoWorker().respostaEco, false);
    process.env.WORKER_RESPOSTA_ECO = '1';
    assert.equal(lerConfiguracaoDoWorker().respostaEco, true);
    process.env.WORKER_RESPOSTA_ECO = '2';
    assert.throws(() => lerConfiguracaoDoWorker(), /WORKER_RESPOSTA_ECO inválida: "2". Use um inteiro de 0 a 1/);
  });

  it('exige WHATSAPP_API_URL e WHATSAPP_TOKEN_ACESSO', () => {
    delete process.env.WHATSAPP_TOKEN_ACESSO;
    assert.throws(() => lerConfiguracaoDoWorker(), /WHATSAPP_TOKEN_ACESSO não definida/);
    process.env.WHATSAPP_TOKEN_ACESSO = 'token-ficticio';
    delete process.env.WHATSAPP_API_URL;
    assert.throws(() => lerConfiguracaoDoWorker(), /WHATSAPP_API_URL não definida/);
  });
});
