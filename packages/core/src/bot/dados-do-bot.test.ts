import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { criarPoolDeConexoes, type PoolDeConexoes } from '@oficinabot/banco';
import { carregarDadosParaOBot, gravarEtapaDaConversa } from './dados-do-bot.ts';

describe('dados do bot (#10)', { skip: !process.env.DATABASE_URL && 'DATABASE_URL não definida' }, () => {
  const sufixoUnico = randomUUID();
  let pool: PoolDeConexoes;
  let oficinaAId: string;
  let oficinaBId: string;
  let conversaAId: string;

  before(async () => {
    pool = criarPoolDeConexoes(process.env.DATABASE_URL!);
    const resultadoOficinas = await pool.query<{ id: string; nome: string }>(
      `INSERT INTO oficina (nome, nichos) VALUES ($1, '{mecanica}'), ($2, '{borracharia}') RETURNING id, nome`,
      [`Bot A ${sufixoUnico}`, `Bot B ${sufixoUnico}`],
    );
    oficinaAId = resultadoOficinas.rows.find((oficina) => oficina.nome.startsWith('Bot A'))!.id;
    oficinaBId = resultadoOficinas.rows.find((oficina) => oficina.nome.startsWith('Bot B'))!.id;
    const resultadoCliente = await pool.query<{ id: string }>(
      `INSERT INTO cliente (oficina_id, telefone_whatsapp, nome) VALUES ($1, '5511900000002', 'Cliente Bot') RETURNING id`,
      [oficinaAId],
    );
    const resultadoConversa = await pool.query<{ id: string }>(
      `INSERT INTO conversa (oficina_id, cliente_id) VALUES ($1, $2) RETURNING id`,
      [oficinaAId, resultadoCliente.rows[0]!.id],
    );
    conversaAId = resultadoConversa.rows[0]!.id;
  });

  after(async () => {
    const oficinas = [[oficinaAId, oficinaBId]];
    await pool.query('DELETE FROM pneu_estoque WHERE oficina_id = ANY($1)', oficinas);
    await pool.query('DELETE FROM conversa WHERE oficina_id = ANY($1)', oficinas);
    await pool.query('DELETE FROM cliente WHERE oficina_id = ANY($1)', oficinas);
    await pool.query('DELETE FROM oficina WHERE id = ANY($1)', oficinas);
    await pool.end();
  });

  it('carrega a oficina e a conversa nova (sem etapa); temPneusCadastrados vira true com um pneu de quantidade 0', async () => {
    const antes = await carregarDadosParaOBot(pool, oficinaAId, conversaAId);
    assert.deepEqual(antes, {
      oficina: { nome: `Bot A ${sufixoUnico}`, mensagemBoasVindas: null, temPneusCadastrados: false },
      conversa: { etapaAtual: null, contextoEtapa: {} },
    });

    await pool.query(
      `INSERT INTO pneu_estoque (oficina_id, largura, perfil, aro, preco_centavos, quantidade) VALUES ($1, 175, 65, 14, 35000, 0)`,
      [oficinaAId],
    );
    assert.equal((await carregarDadosParaOBot(pool, oficinaAId, conversaAId))?.oficina.temPneusCadastrados, true);
  });

  it('pneu de outra oficina não conta', async () => {
    const resultadoCliente = await pool.query<{ id: string }>(
      `INSERT INTO cliente (oficina_id, telefone_whatsapp) VALUES ($1, '5511900000003') RETURNING id`,
      [oficinaBId],
    );
    const resultadoConversa = await pool.query<{ id: string }>(
      `INSERT INTO conversa (oficina_id, cliente_id) VALUES ($1, $2) RETURNING id`,
      [oficinaBId, resultadoCliente.rows[0]!.id],
    );
    const dadosDaOficinaB = await carregarDadosParaOBot(pool, oficinaBId, resultadoConversa.rows[0]!.id);
    assert.equal(dadosDaOficinaB?.oficina.temPneusCadastrados, false);
  });

  it('grava a etapa e o contexto, e lê de volta', async () => {
    assert.equal(await gravarEtapaDaConversa(pool, oficinaAId, conversaAId, 'menu', { passo: 1 }), true);
    const dados = await carregarDadosParaOBot(pool, oficinaAId, conversaAId);
    assert.deepEqual(dados?.conversa, { etapaAtual: 'menu', contextoEtapa: { passo: 1 } });
  });

  it('com o oficinaId de outra oficina, não lê nem grava a conversa', async () => {
    assert.equal(await carregarDadosParaOBot(pool, oficinaBId, conversaAId), null);
    assert.equal(await gravarEtapaDaConversa(pool, oficinaBId, conversaAId, 'invadida', {}), false);
    const dados = await carregarDadosParaOBot(pool, oficinaAId, conversaAId);
    assert.notEqual(dados?.conversa.etapaAtual, 'invadida');
    assert.equal(await carregarDadosParaOBot(pool, randomUUID(), conversaAId), null);
  });
});
