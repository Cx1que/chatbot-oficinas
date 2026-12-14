import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { criarPoolDeConexoes, type PoolDeConexoes } from '@oficinabot/banco';
import { carregarDadosParaOBot, gravarEtapaDaConversa } from './dados-do-bot.ts';

const MENSAGEM_SEM_MEDIDA = { conteudoTexto: 'oi', idDaOpcaoEscolhida: null };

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
    await pool.query('DELETE FROM servico WHERE oficina_id = ANY($1)', oficinas);
    await pool.query('DELETE FROM conversa WHERE oficina_id = ANY($1)', oficinas);
    await pool.query('DELETE FROM cliente WHERE oficina_id = ANY($1)', oficinas);
    await pool.query('DELETE FROM oficina WHERE id = ANY($1)', oficinas);
    await pool.end();
  });

  it('carrega a oficina e a conversa nova (sem etapa); temPneusCadastrados vira true com um pneu de quantidade 0', async () => {
    const antes = await carregarDadosParaOBot(pool, oficinaAId, conversaAId, MENSAGEM_SEM_MEDIDA);
    assert.deepEqual(antes, {
      oficina: { nome: `Bot A ${sufixoUnico}`, mensagemBoasVindas: null, temPneusCadastrados: false, servicosAtivos: [], pneusDaMedidaPedida: null },
      conversa: { etapaAtual: null, contextoEtapa: {} },
    });

    await pool.query(
      `INSERT INTO pneu_estoque (oficina_id, largura, perfil, aro, preco_centavos, quantidade) VALUES ($1, 175, 65, 14, 35000, 0)`,
      [oficinaAId],
    );
    assert.equal((await carregarDadosParaOBot(pool, oficinaAId, conversaAId, MENSAGEM_SEM_MEDIDA))?.oficina.temPneusCadastrados, true);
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
    const dadosDaOficinaB = await carregarDadosParaOBot(pool, oficinaBId, resultadoConversa.rows[0]!.id, MENSAGEM_SEM_MEDIDA);
    assert.equal(dadosDaOficinaB?.oficina.temPneusCadastrados, false);
  });

  it('grava a etapa e o contexto, e lê de volta', async () => {
    assert.equal(await gravarEtapaDaConversa(pool, oficinaAId, conversaAId, 'menu', { passo: 1 }), true);
    const dados = await carregarDadosParaOBot(pool, oficinaAId, conversaAId, MENSAGEM_SEM_MEDIDA);
    assert.deepEqual(dados?.conversa, { etapaAtual: 'menu', contextoEtapa: { passo: 1 } });
  });

  it('com o oficinaId de outra oficina, não lê nem grava a conversa', async () => {
    assert.equal(await carregarDadosParaOBot(pool, oficinaBId, conversaAId, MENSAGEM_SEM_MEDIDA), null);
    assert.equal(await gravarEtapaDaConversa(pool, oficinaBId, conversaAId, 'invadida', {}), false);
    const dados = await carregarDadosParaOBot(pool, oficinaAId, conversaAId, MENSAGEM_SEM_MEDIDA);
    assert.notEqual(dados?.conversa.etapaAtual, 'invadida');
    assert.equal(await carregarDadosParaOBot(pool, randomUUID(), conversaAId, MENSAGEM_SEM_MEDIDA), null);
  });

  it('traz só os serviços ativos da própria oficina, ordenados por nome (#11)', async () => {
    const inserirServico = (oficinaId: string, nome: string, ativo: boolean, preco: number | null, tipo = 'fixo', duracao: number | null = null) =>
      pool.query(
        `INSERT INTO servico (oficina_id, nome, descricao, tipo_preco, preco_centavos, duracao_estimada_minutos, ativo)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [oficinaId, nome, nome === 'balanceamento' ? 'Rodas dianteiras' : null, tipo, preco, duracao, ativo],
      );
    await inserirServico(oficinaAId, 'Troca de óleo', true, 8000, 'fixo', 40);
    await inserirServico(oficinaAId, 'balanceamento', true, 5000, 'a_partir_de');
    await inserirServico(oficinaAId, 'Funilaria', true, null, 'sob_avaliacao', 90);
    await inserirServico(oficinaAId, 'Alinhamento antigo', false, 7000);
    await inserirServico(oficinaBId, 'Alinhamento da B', true, 6000);

    const dadosDaOficinaA = await carregarDadosParaOBot(pool, oficinaAId, conversaAId, MENSAGEM_SEM_MEDIDA);
    const servicosDaA = dadosDaOficinaA!.oficina.servicosAtivos;

    assert.deepEqual(
      servicosDaA.map(({ id: _id, ...servicoSemId }) => servicoSemId),
      [
        { nome: 'balanceamento', descricao: 'Rodas dianteiras', tipoPreco: 'a_partir_de', precoCentavos: 5000, duracaoEstimadaMinutos: null },
        { nome: 'Funilaria', descricao: null, tipoPreco: 'sob_avaliacao', precoCentavos: null, duracaoEstimadaMinutos: 90 },
        { nome: 'Troca de óleo', descricao: null, tipoPreco: 'fixo', precoCentavos: 8000, duracaoEstimadaMinutos: 40 },
      ],
    );
    assert.ok(servicosDaA.every((servico) => typeof servico.id === 'string'));
    const servicosDaB = await pool.query<{ id: string }>('SELECT id FROM servico WHERE oficina_id = $1', [oficinaBId]);
    assert.ok(!servicosDaA.some((servico) => servico.id === servicosDaB.rows[0]!.id), 'serviço da oficina B apareceu para a A');
  });

  it('com medida no texto, traz só os pneus daquela medida e da própria oficina, inclusive zerados (#12)', async () => {
    // A oficina A já tem um 175/65 R14 com quantidade 0 (primeiro teste).
    await pool.query(
      `INSERT INTO pneu_estoque (oficina_id, largura, perfil, aro, marca, preco_centavos, quantidade)
       VALUES ($1, 175, 65, 14, 'Pirelli', 35000, 4), ($1, 205, 55, 16, 'Michelin', 52000, 2), ($2, 175, 65, 14, 'Da B', 10000, 9)`,
      [oficinaAId, oficinaBId],
    );

    const dados = await carregarDadosParaOBot(pool, oficinaAId, conversaAId, { conteudoTexto: 'tem 175/65 r14?', idDaOpcaoEscolhida: null });

    assert.deepEqual(dados?.oficina.pneusDaMedidaPedida?.medida, { largura: 175, perfil: 65, aro: 14 });
    assert.deepEqual(
      [...dados!.oficina.pneusDaMedidaPedida!.pneus].sort((primeiro, segundo) => primeiro.precoCentavos - segundo.precoCentavos),
      [
        { marca: null, precoCentavos: 35000, quantidade: 0 },
        { marca: 'Pirelli', precoCentavos: 35000, quantidade: 4 },
      ],
    );
  });

  it('sem medida no texto, ou num clique, não consulta pneus (#12)', async () => {
    for (const mensagem of [
      MENSAGEM_SEM_MEDIDA,
      { conteudoTexto: null, idDaOpcaoEscolhida: null },
      { conteudoTexto: '175/65 R14', idDaOpcaoEscolhida: 'menu:pneus' },
    ]) {
      const dados = await carregarDadosParaOBot(pool, oficinaAId, conversaAId, mensagem);
      assert.equal(dados?.oficina.pneusDaMedidaPedida, null, JSON.stringify(mensagem));
    }
  });

  it('oficina sem pneus cadastrados não consulta pneus mesmo com medida no texto (#12)', async () => {
    const resultadoOficina = await pool.query<{ id: string }>(`INSERT INTO oficina (nome, nichos) VALUES ($1, '{mecanica}') RETURNING id`, [`Bot C ${sufixoUnico}`]);
    const oficinaCId = resultadoOficina.rows[0]!.id;
    try {
      const resultadoCliente = await pool.query<{ id: string }>(`INSERT INTO cliente (oficina_id, telefone_whatsapp) VALUES ($1, '5511900000004') RETURNING id`, [oficinaCId]);
      const resultadoConversa = await pool.query<{ id: string }>(`INSERT INTO conversa (oficina_id, cliente_id) VALUES ($1, $2) RETURNING id`, [oficinaCId, resultadoCliente.rows[0]!.id]);
      const dados = await carregarDadosParaOBot(pool, oficinaCId, resultadoConversa.rows[0]!.id, { conteudoTexto: '175/65 R14', idDaOpcaoEscolhida: null });
      assert.equal(dados?.oficina.temPneusCadastrados, false);
      assert.equal(dados?.oficina.pneusDaMedidaPedida, null);
    } finally {
      await pool.query('DELETE FROM conversa WHERE oficina_id = $1', [oficinaCId]);
      await pool.query('DELETE FROM cliente WHERE oficina_id = $1', [oficinaCId]);
      await pool.query('DELETE FROM oficina WHERE id = $1', [oficinaCId]);
    }
  });
});
