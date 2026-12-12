import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { criarPoolDeConexoes, type PoolDeConexoes } from '@oficinabot/banco';
import { buscarClienteComVeiculos } from './clientes/buscar-cliente.ts';
import { atualizarDadosDaOficina, buscarDadosDaOficina } from './oficina/dados-da-oficina.ts';

// As funções do core recebem (pool, oficinaId, ...) e filtram pelo oficinaId no SQL:
// com o oficinaId de outra oficina, não leem nem alteram nada.
describe('isolamento por oficina no core', { skip: !process.env.DATABASE_URL && 'DATABASE_URL não definida' }, () => {
  const sufixoUnico = randomUUID();
  let pool: PoolDeConexoes;
  let oficinaAId: string;
  let oficinaBId: string;
  let clienteAId: string;

  before(async () => {
    pool = criarPoolDeConexoes(process.env.DATABASE_URL!);
    const resultadoOficinas = await pool.query<{ id: string; nome: string }>(
      `INSERT INTO oficina (nome, nichos) VALUES ($1, '{mecanica}'), ($2, '{borracharia}') RETURNING id, nome`,
      [`Core A ${sufixoUnico}`, `Core B ${sufixoUnico}`],
    );
    oficinaAId = resultadoOficinas.rows.find((oficina) => oficina.nome.startsWith('Core A'))!.id;
    oficinaBId = resultadoOficinas.rows.find((oficina) => oficina.nome.startsWith('Core B'))!.id;

    const resultadoCliente = await pool.query<{ id: string }>(
      `INSERT INTO cliente (oficina_id, telefone_whatsapp, nome) VALUES ($1, '5511900000001', 'Cliente A') RETURNING id`,
      [oficinaAId],
    );
    clienteAId = resultadoCliente.rows[0]!.id;
    await pool.query(`INSERT INTO veiculo (oficina_id, cliente_id, modelo) VALUES ($1, $2, 'Uno')`, [oficinaAId, clienteAId]);
  });

  after(async () => {
    await pool.query('DELETE FROM veiculo WHERE oficina_id = ANY($1)', [[oficinaAId, oficinaBId]]);
    await pool.query('DELETE FROM cliente WHERE oficina_id = ANY($1)', [[oficinaAId, oficinaBId]]);
    await pool.query('DELETE FROM oficina WHERE id = ANY($1)', [[oficinaAId, oficinaBId]]);
    await pool.end();
  });

  it('buscarClienteComVeiculos só encontra o cliente com o oficinaId dono dele', async () => {
    const pelaOficinaA = await buscarClienteComVeiculos(pool, oficinaAId, clienteAId);
    const pelaOficinaB = await buscarClienteComVeiculos(pool, oficinaBId, clienteAId);

    assert.equal(pelaOficinaA?.id, clienteAId);
    assert.equal(pelaOficinaA?.veiculos.length, 1);
    assert.equal(pelaOficinaB, null);
  });

  it('buscarClienteComVeiculos devolve null para id que não é UUID, sem erro do Postgres', async () => {
    assert.equal(await buscarClienteComVeiculos(pool, oficinaAId, 'nao-e-uuid'), null);
  });

  it('buscarDadosDaOficina devolve só a oficina pedida', async () => {
    assert.equal((await buscarDadosDaOficina(pool, oficinaAId))?.id, oficinaAId);
    assert.equal((await buscarDadosDaOficina(pool, oficinaBId))?.id, oficinaBId);
    assert.equal(await buscarDadosDaOficina(pool, randomUUID()), null);
  });

  it('atualizarDadosDaOficina altera só a oficina do oficinaId e mais nenhuma', async () => {
    const oficinaBAntes = await buscarDadosDaOficina(pool, oficinaBId);

    const oficinaAAtualizada = await atualizarDadosDaOficina(pool, oficinaAId, { nome: `Core A nova ${sufixoUnico}` });
    const oficinaInexistente = await atualizarDadosDaOficina(pool, randomUUID(), { nome: 'Não deve gravar' });

    assert.equal(oficinaAAtualizada?.nome, `Core A nova ${sufixoUnico}`);
    assert.equal(oficinaInexistente, null);
    assert.deepEqual(await buscarDadosDaOficina(pool, oficinaBId), oficinaBAntes);
    const resultado = await pool.query(`SELECT count(*)::int AS total FROM oficina WHERE nome = 'Não deve gravar'`);
    assert.equal(resultado.rows[0].total, 0);
  });
});
