import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { criarPoolDeConexoes, type PoolDeConexoes } from '@oficinabot/banco';
import { janelaDeAtendimentoEstaAberta, registrarMensagemEnviada } from './registrar-mensagem-enviada.ts';

// Teste de integração: precisa do Postgres do docker-compose com as migrações aplicadas.
describe('registrarMensagemEnviada e janela de 24h', { skip: !process.env.DATABASE_URL && 'DATABASE_URL não definida' }, () => {
  const sufixoUnico = randomUUID();
  let pool: PoolDeConexoes;
  let oficinaAId: string;
  let oficinaBId: string;
  let conversaAId: string;

  before(async () => {
    pool = criarPoolDeConexoes(process.env.DATABASE_URL!);
    const oficinas = await pool.query<{ id: string; nome: string }>(
      `INSERT INTO oficina (nome, nichos) VALUES ($1, '{mecanica}'), ($2, '{mecanica}') RETURNING id, nome`,
      [`Envio A ${sufixoUnico}`, `Envio B ${sufixoUnico}`],
    );
    oficinaAId = oficinas.rows.find((oficina) => oficina.nome.startsWith('Envio A'))!.id;
    oficinaBId = oficinas.rows.find((oficina) => oficina.nome.startsWith('Envio B'))!.id;
    const cliente = await pool.query<{ id: string }>(
      `INSERT INTO cliente (oficina_id, telefone_whatsapp) VALUES ($1, '5511900001111') RETURNING id`,
      [oficinaAId],
    );
    const conversa = await pool.query<{ id: string }>(
      `INSERT INTO conversa (oficina_id, cliente_id, janela_atendimento_expira_em) VALUES ($1, $2, now() + interval '23 hours') RETURNING id`,
      [oficinaAId, cliente.rows[0]!.id],
    );
    conversaAId = conversa.rows[0]!.id;
  });

  after(async () => {
    for (const tabela of ['mensagem', 'conversa', 'cliente']) {
      await pool.query(`DELETE FROM ${tabela} WHERE oficina_id = ANY($1)`, [[oficinaAId, oficinaBId]]);
    }
    await pool.query('DELETE FROM oficina WHERE id = ANY($1)', [[oficinaAId, oficinaBId]]);
    await pool.end();
  });

  it('grava a saída do bot com categoria servico e status enviada', async () => {
    const whatsappMessageId = `wamid.saida-${randomUUID()}`;
    const resultado = await registrarMensagemEnviada(pool, oficinaAId, {
      conversaId: conversaAId,
      whatsappMessageId,
      tipo: 'interactive',
      conteudoTexto: 'Escolha uma opção',
    });

    assert.equal(resultado.situacao, 'registrada');
    const gravada = await pool.query(
      `SELECT direcao, autor, tipo, conteudo_texto, categoria_cobranca, status_entrega, oficina_id, conversa_id
       FROM mensagem WHERE whatsapp_message_id = $1`,
      [whatsappMessageId],
    );
    assert.deepEqual(gravada.rows[0], {
      direcao: 'saida',
      autor: 'bot',
      tipo: 'interactive',
      conteudo_texto: 'Escolha uma opção',
      categoria_cobranca: 'servico',
      status_entrega: 'enviada',
      oficina_id: oficinaAId,
      conversa_id: conversaAId,
    });
  });

  it('o mesmo whatsapp_message_id não é gravado duas vezes', async () => {
    const dados = { conversaId: conversaAId, whatsappMessageId: `wamid.saida-${randomUUID()}`, tipo: 'text', conteudoTexto: 'Oi' };
    assert.equal((await registrarMensagemEnviada(pool, oficinaAId, dados)).situacao, 'registrada');
    assert.deepEqual(await registrarMensagemEnviada(pool, oficinaAId, dados), { situacao: 'duplicada' });
  });

  it('com o oficinaId de outra oficina não grava nada', async () => {
    const whatsappMessageId = `wamid.saida-${randomUUID()}`;
    const resultado = await registrarMensagemEnviada(pool, oficinaBId, { conversaId: conversaAId, whatsappMessageId, tipo: 'text', conteudoTexto: 'x' });

    assert.deepEqual(resultado, { situacao: 'conversa_nao_encontrada' });
    const gravadas = await pool.query('SELECT 1 FROM mensagem WHERE whatsapp_message_id = $1', [whatsappMessageId]);
    assert.equal(gravadas.rowCount, 0);
  });

  it('janelaDeAtendimentoEstaAberta: aberta, fechada, de outra oficina e id inválido', async () => {
    assert.equal(await janelaDeAtendimentoEstaAberta(pool, oficinaAId, conversaAId), true);
    assert.equal(await janelaDeAtendimentoEstaAberta(pool, oficinaBId, conversaAId), false);
    assert.equal(await janelaDeAtendimentoEstaAberta(pool, oficinaAId, 'nao-e-uuid'), false);

    await pool.query(`UPDATE conversa SET janela_atendimento_expira_em = now() - interval '1 minute' WHERE id = $1`, [conversaAId]);
    assert.equal(await janelaDeAtendimentoEstaAberta(pool, oficinaAId, conversaAId), false);
  });
});
