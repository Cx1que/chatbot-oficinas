import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { lerConfiguracaoDoWorker } from './configuracao.ts';

const VARIAVEIS_USADAS = ['WORKER_JOBS_SIMULTANEOS', 'REDIS_URL', 'DATABASE_URL'];

describe('lerConfiguracaoDoWorker: WORKER_JOBS_SIMULTANEOS', () => {
  let valoresOriginais: Record<string, string | undefined>;

  beforeEach(() => {
    valoresOriginais = Object.fromEntries(VARIAVEIS_USADAS.map((nomeDaVariavel) => [nomeDaVariavel, process.env[nomeDaVariavel]]));
    process.env.REDIS_URL = 'redis://ficticio:6379';
    process.env.DATABASE_URL = 'postgres://ficticio:ficticio@ficticio:5432/ficticio';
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

  it('usa 5 quando a variável não está definida', () => {
    delete process.env.WORKER_JOBS_SIMULTANEOS;
    assert.equal(lerConfiguracaoDoWorker().jobsSimultaneos, 5);
  });

  it('usa 5 quando a variável está vazia', () => {
    process.env.WORKER_JOBS_SIMULTANEOS = '';
    assert.equal(lerConfiguracaoDoWorker().jobsSimultaneos, 5);
  });

  it('usa 5 quando a variável só tem espaços', () => {
    process.env.WORKER_JOBS_SIMULTANEOS = '   ';
    assert.equal(lerConfiguracaoDoWorker().jobsSimultaneos, 5);
  });

  it('usa o valor quando é um inteiro válido', () => {
    process.env.WORKER_JOBS_SIMULTANEOS = '10';
    assert.equal(lerConfiguracaoDoWorker().jobsSimultaneos, 10);
  });

  for (const valorInvalido of ['abc', '0', '-1', '3.5']) {
    it(`lança erro para "${valorInvalido}"`, () => {
      process.env.WORKER_JOBS_SIMULTANEOS = valorInvalido;
      assert.throws(() => lerConfiguracaoDoWorker(), {
        message: `Variável de ambiente WORKER_JOBS_SIMULTANEOS inválida: "${valorInvalido}". Use um inteiro maior ou igual a 1 (veja o .env.example)`,
      });
    });
  }
});
