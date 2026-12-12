import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { criarPoolDeConexoes, type PoolDeConexoes } from '@oficinabot/banco';
import { ErroDeValidacao } from '../erros.ts';
import { atualizarDadosDaOficina, buscarDadosDaOficina, validarCapacidadeDeAtendimentos, type AlteracoesDaOficina } from './dados-da-oficina.ts';

const MENSAGEM_DA_CAPACIDADE = /^A capacidade precisa ser um inteiro de 1 a 20 \(quantos carros a oficina atende ao mesmo tempo\)$/;

function esperarCapacidadeRecusada(capacidade: unknown): void {
  assert.throws(
    () => validarCapacidadeDeAtendimentos(capacidade),
    (erro: unknown) => {
      assert.ok(erro instanceof ErroDeValidacao, `esperava ErroDeValidacao para ${JSON.stringify(capacidade)}, veio ${String(erro)}`);
      assert.match(erro.message, MENSAGEM_DA_CAPACIDADE);
      return true;
    },
  );
}

describe('capacidade de atendimentos simultâneos (#30)', () => {
  it('aceita de 1 a 20', () => {
    assert.equal(validarCapacidadeDeAtendimentos(1), 1);
    assert.equal(validarCapacidadeDeAtendimentos(20), 20);
  });

  it('recusa 0, 21, fração, null e texto', () => {
    for (const capacidadeInvalida of [0, 21, -1, 1.5, null, '2', Number.NaN]) {
      esperarCapacidadeRecusada(capacidadeInvalida);
    }
  });
});

// Teste de integração: precisa do Postgres com as migrações aplicadas.
describe('alteração da capacidade no banco (#30)', { skip: !process.env.DATABASE_URL && 'DATABASE_URL não definida' }, () => {
  let pool: PoolDeConexoes;
  let oficinaId: string;

  before(async () => {
    pool = criarPoolDeConexoes(process.env.DATABASE_URL!);
    const oficina = await pool.query<{ id: string }>(`INSERT INTO oficina (nome, nichos) VALUES ('Capacidade (core)', '{mecanica}') RETURNING id`);
    oficinaId = oficina.rows[0]!.id;
  });

  after(async () => {
    await pool.query('DELETE FROM oficina WHERE id = $1', [oficinaId]);
    await pool.end();
  });

  it('grava a capacidade nova; campo ausente não muda', async () => {
    assert.equal((await atualizarDadosDaOficina(pool, oficinaId, { capacidadeAtendimentosSimultaneos: 3 }))?.capacidadeAtendimentosSimultaneos, 3);

    const depoisDeMudarOutroCampo = await atualizarDadosDaOficina(pool, oficinaId, { endereco: 'Rua A, 1' });

    assert.equal(depoisDeMudarOutroCampo?.capacidadeAtendimentosSimultaneos, 3);
  });

  it('capacidade inválida (inclusive null) lança ErroDeValidacao e não muda nada', async () => {
    await atualizarDadosDaOficina(pool, oficinaId, { capacidadeAtendimentosSimultaneos: 4 });

    for (const capacidadeInvalida of [0, 21, 1.5, null]) {
      const alteracoes = { nome: 'Não deveria gravar', capacidadeAtendimentosSimultaneos: capacidadeInvalida } as AlteracoesDaOficina;
      await assert.rejects(atualizarDadosDaOficina(pool, oficinaId, alteracoes), ErroDeValidacao);
    }

    const oficina = await buscarDadosDaOficina(pool, oficinaId);
    assert.equal(oficina?.capacidadeAtendimentosSimultaneos, 4);
    assert.equal(oficina?.nome, 'Capacidade (core)');
  });

  it('o banco recusa capacidade 0 gravada direto por SQL', async () => {
    await assert.rejects(
      pool.query('UPDATE oficina SET capacidade_atendimentos_simultaneos = 0 WHERE id = $1', [oficinaId]),
      (erro: { code?: string; constraint?: string }) => {
        assert.equal(erro.code, '23514'); // check_violation
        assert.equal(erro.constraint, 'oficina_capacidade_atendimentos_pelo_menos_um');
        return true;
      },
    );
  });
});
