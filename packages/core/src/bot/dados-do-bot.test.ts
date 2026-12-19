import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { criarPoolDeConexoes, type PoolDeConexoes } from '@oficinabot/banco';
import { carregarDadosParaOBot, gravarEtapaDaConversa } from './dados-do-bot.ts';

/** Oficina nova: sem endereço, formas de pagamento, horário nem bloqueios (#15). */
const INFORMACOES_SEM_CADASTRO = {
  endereco: null,
  formasPagamento: null,
  fusoHorario: 'America/Sao_Paulo',
  semana: { dias: [0, 1, 2, 3, 4, 5, 6].map((diaSemana) => ({ diaSemana, faixas: [] })) },
  bloqueiosDosProximosDias: [],
};
const RECEBIDA_AGORA = new Date();
/** Mensagem que não está gravada (id novo): nenhuma mensagem anterior a excluir pelo id. */
const MENSAGEM_SEM_MEDIDA = { conteudoTexto: 'oi', idDaOpcaoEscolhida: null, recebidaEm: RECEBIDA_AGORA, idsDasMensagensDoGrupo: [randomUUID()], grupoComecouEm: RECEBIDA_AGORA };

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
    await pool.query('DELETE FROM bloqueio_agenda WHERE oficina_id = ANY($1)', oficinas);
    await pool.query('DELETE FROM horario_funcionamento WHERE oficina_id = ANY($1)', oficinas);
    await pool.query('DELETE FROM pneu_estoque WHERE oficina_id = ANY($1)', oficinas);
    await pool.query('DELETE FROM servico WHERE oficina_id = ANY($1)', oficinas);
    await pool.query('DELETE FROM mensagem WHERE oficina_id = ANY($1)', oficinas);
    await pool.query('DELETE FROM conversa WHERE oficina_id = ANY($1)', oficinas);
    await pool.query('DELETE FROM cliente WHERE oficina_id = ANY($1)', oficinas);
    await pool.query('DELETE FROM oficina WHERE id = ANY($1)', oficinas);
    await pool.end();
  });

  it('carrega a oficina e a conversa nova (sem etapa); temPneusCadastrados vira true com um pneu de quantidade 0', async () => {
    const antes = await carregarDadosParaOBot(pool, oficinaAId, conversaAId, MENSAGEM_SEM_MEDIDA);
    assert.deepEqual(antes, {
      oficina: { nome: `Bot A ${sufixoUnico}`, mensagemBoasVindas: null, mensagemForaDoHorario: null, avisoForaDoHorarioAtivo: true, temPneusCadastrados: false, servicosAtivos: [], pneusDaMedidaPedida: null, informacoes: INFORMACOES_SEM_CADASTRO, agendamento: null },
      conversa: { etapaAtual: null, contextoEtapa: {}, mensagemAnteriorDoClienteEm: null, avisoForaDoHorarioEm: null },
      limiteDeRespostas: { quantidadeRespostasBot: 0, limiteRespostasBotPorConversa: 30 },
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
    assert.deepEqual(dados?.conversa, { etapaAtual: 'menu', contextoEtapa: { passo: 1 }, mensagemAnteriorDoClienteEm: null, avisoForaDoHorarioEm: null });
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

    const dados = await carregarDadosParaOBot(pool, oficinaAId, conversaAId, { ...MENSAGEM_SEM_MEDIDA, conteudoTexto: 'tem 175/65 r14?', idDaOpcaoEscolhida: null });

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
      { ...MENSAGEM_SEM_MEDIDA, conteudoTexto: null, idDaOpcaoEscolhida: null },
      { ...MENSAGEM_SEM_MEDIDA, conteudoTexto: '175/65 R14', idDaOpcaoEscolhida: 'menu:pneus' },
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
      const dados = await carregarDadosParaOBot(pool, oficinaCId, resultadoConversa.rows[0]!.id, { ...MENSAGEM_SEM_MEDIDA, conteudoTexto: '175/65 R14', idDaOpcaoEscolhida: null });
      assert.equal(dados?.oficina.temPneusCadastrados, false);
      assert.equal(dados?.oficina.pneusDaMedidaPedida, null);
    } finally {
      await pool.query('DELETE FROM conversa WHERE oficina_id = $1', [oficinaCId]);
      await pool.query('DELETE FROM cliente WHERE oficina_id = $1', [oficinaCId]);
      await pool.query('DELETE FROM oficina WHERE id = $1', [oficinaCId]);
    }
  });

  describe('instante da mensagem anterior do cliente (#97)', () => {
    const PRIMEIRA_EM = new Date('2026-12-10T09:00:00Z');
    const RESPOSTA_DO_BOT_EM = new Date('2026-12-10T09:00:05Z');
    const SEGUNDA_EM = new Date('2026-12-10T21:30:00Z');
    let conversaId: string;

    async function gravarMensagem(direcao: 'entrada' | 'saida', criadoEm: Date): Promise<string> {
      const resultado = await pool.query<{ id: string }>(
        `INSERT INTO mensagem (oficina_id, conversa_id, whatsapp_message_id, direcao, autor, tipo, conteudo_texto, criado_em)
         VALUES ($1, $2, $3, $4, $5, 'text', 'oi', $6) RETURNING id`,
        [oficinaAId, conversaId, `wamid.teste-anterior-${randomUUID()}`, direcao, direcao === 'entrada' ? 'cliente' : 'bot', criadoEm],
      );
      return resultado.rows[0]!.id;
    }

    function mensagemGravada(mensagemId: string, recebidaEm: Date) {
      return { conteudoTexto: 'oi', idDaOpcaoEscolhida: null, recebidaEm, idsDasMensagensDoGrupo: [mensagemId], grupoComecouEm: recebidaEm };
    }

    before(async () => {
      const resultadoCliente = await pool.query<{ id: string }>(
        `INSERT INTO cliente (oficina_id, telefone_whatsapp) VALUES ($1, '5511900000005') RETURNING id`,
        [oficinaAId],
      );
      const resultadoConversa = await pool.query<{ id: string }>(
        `INSERT INTO conversa (oficina_id, cliente_id) VALUES ($1, $2) RETURNING id`,
        [oficinaAId, resultadoCliente.rows[0]!.id],
      );
      conversaId = resultadoConversa.rows[0]!.id;
    });

    it('primeira mensagem: null; a segunda traz o instante da primeira (não o dela nem o da resposta do bot)', async () => {
      const primeiraId = await gravarMensagem('entrada', PRIMEIRA_EM);
      const primeira = await carregarDadosParaOBot(pool, oficinaAId, conversaId, mensagemGravada(primeiraId, PRIMEIRA_EM));
      assert.equal(primeira?.conversa.mensagemAnteriorDoClienteEm, null);

      await gravarMensagem('saida', RESPOSTA_DO_BOT_EM);
      const segundaId = await gravarMensagem('entrada', SEGUNDA_EM);
      // Como o registrarMensagemRecebida faz antes do bot rodar.
      await pool.query('UPDATE conversa SET ultima_mensagem_em = $2 WHERE id = $1', [conversaId, SEGUNDA_EM]);

      const segunda = await carregarDadosParaOBot(pool, oficinaAId, conversaId, mensagemGravada(segundaId, SEGUNDA_EM));
      assert.deepEqual(segunda?.conversa.mensagemAnteriorDoClienteEm, PRIMEIRA_EM);

      // Repetição da primeira (duplicada com resposta pendente) depois da segunda: continua sem anterior.
      const primeiraDeNovo = await carregarDadosParaOBot(pool, oficinaAId, conversaId, mensagemGravada(primeiraId, PRIMEIRA_EM));
      assert.equal(primeiraDeNovo?.conversa.mensagemAnteriorDoClienteEm, null);
    });

    it('grupo de mensagens picadas (#18): traz a última mensagem antes do grupo, não uma do grupo', async () => {
      const antesDoGrupoEm = new Date('2026-12-11T09:00:00Z');
      const primeiraDoGrupoEm = new Date('2026-12-11T22:00:00Z');
      const segundaDoGrupoEm = new Date('2026-12-11T22:00:02Z');
      await gravarMensagem('entrada', antesDoGrupoEm);
      const primeiraDoGrupoId = await gravarMensagem('entrada', primeiraDoGrupoEm);
      const segundaDoGrupoId = await gravarMensagem('entrada', segundaDoGrupoEm);

      const dados = await carregarDadosParaOBot(pool, oficinaAId, conversaId, {
        conteudoTexto: 'oi\nquanto custa?',
        idDaOpcaoEscolhida: null,
        recebidaEm: segundaDoGrupoEm,
        idsDasMensagensDoGrupo: [primeiraDoGrupoId, segundaDoGrupoId],
        grupoComecouEm: primeiraDoGrupoEm,
      });
      assert.deepEqual(dados?.conversa.mensagemAnteriorDoClienteEm, antesDoGrupoEm);
    });

    it('com o oficinaId de outra oficina, não lê a conversa nem as mensagens', async () => {
      const qualquerId = randomUUID();
      assert.equal(await carregarDadosParaOBot(pool, oficinaBId, conversaId, mensagemGravada(qualquerId, SEGUNDA_EM)), null);
    });
  });

  describe('informações da oficina (#15)', () => {
    // Segunda, 14/12/2026, 10:00 em São Paulo (UTC-3): o dia local vai de 03:00Z do dia 14 a 03:00Z do dia 15.
    const AGORA = new Date('2026-12-14T13:00:00Z');

    async function inserirBloqueio(oficinaId: string, inicio: string, fim: string, motivo: string) {
      await pool.query('INSERT INTO bloqueio_agenda (oficina_id, inicio, fim, motivo) VALUES ($1, $2, $3, $4)', [oficinaId, inicio, fim, motivo]);
    }

    before(async () => {
      await pool.query(
        `UPDATE oficina SET endereco = 'Rua das Flores, 123', formas_pagamento = 'Pix e cartão' WHERE id = $1`,
        [oficinaAId],
      );
      await pool.query(
        `INSERT INTO horario_funcionamento (oficina_id, dia_semana, hora_abertura, hora_fechamento)
         VALUES ($1, 1, '08:00', '12:00'), ($1, 1, '13:00', '18:00'), ($1, 6, '08:00', '12:00'), ($2, 1, '07:00', '09:00')`,
        [oficinaAId, oficinaBId],
      );
      await inserirBloqueio(oficinaAId, '2026-12-13T12:00:00Z', '2026-12-14T02:00:00Z', 'ontem: termina 23:00 de ontem');
      await inserirBloqueio(oficinaAId, '2026-12-13T21:00:00Z', '2026-12-14T03:00:00Z', 'ontem: termina às 00:00 de hoje');
      await inserirBloqueio(oficinaAId, '2026-12-13T20:00:00Z', '2026-12-14T12:00:00Z', 'começa ontem e termina hoje');
      await inserirBloqueio(oficinaAId, '2026-12-14T18:00:00Z', '2026-12-14T21:00:00Z', 'tarde de hoje');
      await inserirBloqueio(oficinaAId, '2026-12-15T01:00:00Z', '2026-12-15T02:00:00Z', 'hoje 22:00 local, amanhã em UTC');
      await inserirBloqueio(oficinaAId, '2026-12-15T03:00:00Z', '2026-12-15T15:00:00Z', 'amanhã');
      // O período vai até 00:00 de 29/12 no fuso (03:00Z): 15 dias depois de hoje (#17).
      await inserirBloqueio(oficinaAId, '2026-12-28T12:00:00Z', '2026-12-28T15:00:00Z', 'daqui a 14 dias');
      await inserirBloqueio(oficinaAId, '2026-12-29T03:00:00Z', '2026-12-29T15:00:00Z', 'daqui a 15 dias: fora do período');
      await inserirBloqueio(oficinaBId, '2026-12-14T13:00:00Z', '2026-12-14T15:00:00Z', 'bloqueio da oficina B');
      await inserirBloqueio(oficinaBId, '2026-12-20T12:00:00Z', '2026-12-20T15:00:00Z', 'outro bloqueio da oficina B');
    });

    it('traz endereço, formas de pagamento, fuso, a semana e só os bloqueios de hoje até 15 dias à frente (no fuso) da própria oficina, sem o motivo (#15, #17)', async () => {
      const dados = await carregarDadosParaOBot(pool, oficinaAId, conversaAId, { ...MENSAGEM_SEM_MEDIDA, recebidaEm: AGORA });
      const informacoes = dados?.oficina.informacoes;
      assert.equal(informacoes?.endereco, 'Rua das Flores, 123');
      assert.equal(informacoes?.formasPagamento, 'Pix e cartão');
      assert.equal(informacoes?.fusoHorario, 'America/Sao_Paulo');
      assert.deepEqual(
        informacoes?.semana.dias.filter((dia) => dia.faixas.length > 0),
        [
          { diaSemana: 1, faixas: [{ abertura: '08:00', fechamento: '12:00' }, { abertura: '13:00', fechamento: '18:00' }] },
          { diaSemana: 6, faixas: [{ abertura: '08:00', fechamento: '12:00' }] },
        ],
      );
      assert.deepEqual(informacoes?.bloqueiosDosProximosDias, [
        { inicio: new Date('2026-12-13T20:00:00Z'), fim: new Date('2026-12-14T12:00:00Z') },
        { inicio: new Date('2026-12-14T18:00:00Z'), fim: new Date('2026-12-14T21:00:00Z') },
        { inicio: new Date('2026-12-15T01:00:00Z'), fim: new Date('2026-12-15T02:00:00Z') },
        { inicio: new Date('2026-12-15T03:00:00Z'), fim: new Date('2026-12-15T15:00:00Z') },
        { inicio: new Date('2026-12-28T12:00:00Z'), fim: new Date('2026-12-28T15:00:00Z') },
      ]);
    });

    it('a oficina B não vê a semana nem os bloqueios da A', async () => {
      const resultadoCliente = await pool.query<{ id: string }>(
        `INSERT INTO cliente (oficina_id, telefone_whatsapp) VALUES ($1, '5511900000006') RETURNING id`,
        [oficinaBId],
      );
      const resultadoConversa = await pool.query<{ id: string }>(
        `INSERT INTO conversa (oficina_id, cliente_id) VALUES ($1, $2) RETURNING id`,
        [oficinaBId, resultadoCliente.rows[0]!.id],
      );
      const dados = await carregarDadosParaOBot(pool, oficinaBId, resultadoConversa.rows[0]!.id, { ...MENSAGEM_SEM_MEDIDA, recebidaEm: AGORA });
      const informacoes = dados?.oficina.informacoes;
      assert.equal(informacoes?.endereco, null);
      assert.deepEqual(
        informacoes?.semana.dias.filter((dia) => dia.faixas.length > 0),
        [{ diaSemana: 1, faixas: [{ abertura: '07:00', fechamento: '09:00' }] }],
      );
      assert.deepEqual(informacoes?.bloqueiosDosProximosDias, [
        { inicio: new Date('2026-12-14T13:00:00Z'), fim: new Date('2026-12-14T15:00:00Z') },
        { inicio: new Date('2026-12-20T12:00:00Z'), fim: new Date('2026-12-20T15:00:00Z') },
      ]);
    });
  });

  describe('aviso de fora do horário (#17)', () => {
    let conversaId: string;

    before(async () => {
      const resultadoCliente = await pool.query<{ id: string }>(
        `INSERT INTO cliente (oficina_id, telefone_whatsapp) VALUES ($1, '5511900000007') RETURNING id`,
        [oficinaAId],
      );
      const resultadoConversa = await pool.query<{ id: string }>(
        `INSERT INTO conversa (oficina_id, cliente_id) VALUES ($1, $2) RETURNING id`,
        [oficinaAId, resultadoCliente.rows[0]!.id],
      );
      conversaId = resultadoConversa.rows[0]!.id;
    });

    async function avisoGravadoEm(): Promise<Date | null> {
      return (await carregarDadosParaOBot(pool, oficinaAId, conversaId, MENSAGEM_SEM_MEDIDA))!.conversa.avisoForaDoHorarioEm;
    }

    it('traz a mensagem personalizada de fora do horário da oficina', async () => {
      await pool.query(`UPDATE oficina SET mensagem_fora_do_horario = 'Fechados! Voltamos logo.' WHERE id = $1`, [oficinaAId]);
      const dados = await carregarDadosParaOBot(pool, oficinaAId, conversaId, MENSAGEM_SEM_MEDIDA);
      assert.equal(dados?.oficina.mensagemForaDoHorario, 'Fechados! Voltamos logo.');
    });

    it('traz se a oficina deixou o aviso ligado ou desligado', async () => {
      assert.equal((await carregarDadosParaOBot(pool, oficinaAId, conversaId, MENSAGEM_SEM_MEDIDA))?.oficina.avisoForaDoHorarioAtivo, true);
      await pool.query('UPDATE oficina SET aviso_fora_do_horario_ativo = false WHERE id = $1', [oficinaAId]);
      try {
        assert.equal((await carregarDadosParaOBot(pool, oficinaAId, conversaId, MENSAGEM_SEM_MEDIDA))?.oficina.avisoForaDoHorarioAtivo, false);
      } finally {
        await pool.query('UPDATE oficina SET aviso_fora_do_horario_ativo = true WHERE id = $1', [oficinaAId]);
      }
    });

    it('grava aviso_fora_do_horario_em só quando o aviso foi dado, sem voltar no tempo', async () => {
      await gravarEtapaDaConversa(pool, oficinaAId, conversaId, 'menu', {});
      assert.equal(await avisoGravadoEm(), null);

      const avisoDadoEm = new Date('2026-12-14T23:00:00Z');
      await gravarEtapaDaConversa(pool, oficinaAId, conversaId, 'menu', {}, avisoDadoEm);
      assert.deepEqual(await avisoGravadoEm(), avisoDadoEm);

      // Sem aviso nesta resposta: o instante gravado continua o mesmo.
      await gravarEtapaDaConversa(pool, oficinaAId, conversaId, 'escolhendo_servico', {});
      assert.deepEqual(await avisoGravadoEm(), avisoDadoEm);

      // Mensagem entregue fora de ordem, com aviso de um instante anterior: não volta no tempo.
      await gravarEtapaDaConversa(pool, oficinaAId, conversaId, 'menu', {}, new Date('2026-12-14T22:00:00Z'));
      assert.deepEqual(await avisoGravadoEm(), avisoDadoEm);
    });

    it('com o oficinaId de outra oficina, não grava o aviso', async () => {
      assert.equal(await gravarEtapaDaConversa(pool, oficinaBId, conversaId, 'menu', {}, new Date('2026-12-31T23:00:00Z')), false);
      assert.deepEqual(await avisoGravadoEm(), new Date('2026-12-14T23:00:00Z'));
    });
  });

  describe('limite de respostas do bot (#18)', () => {
    let conversaId: string;

    before(async () => {
      const resultadoCliente = await pool.query<{ id: string }>(
        `INSERT INTO cliente (oficina_id, telefone_whatsapp) VALUES ($1, '5511900000008') RETURNING id`,
        [oficinaAId],
      );
      const resultadoConversa = await pool.query<{ id: string }>(
        `INSERT INTO conversa (oficina_id, cliente_id) VALUES ($1, $2) RETURNING id`,
        [oficinaAId, resultadoCliente.rows[0]!.id],
      );
      conversaId = resultadoConversa.rows[0]!.id;
    });

    async function limiteCarregado() {
      return (await carregarDadosParaOBot(pool, oficinaAId, conversaId, MENSAGEM_SEM_MEDIDA))!.limiteDeRespostas;
    }

    it('conversa nova: 0 respostas e o limite padrão da oficina (30); traz o limite personalizado', async () => {
      assert.deepEqual(await limiteCarregado(), { quantidadeRespostasBot: 0, limiteRespostasBotPorConversa: 30 });
      await pool.query('UPDATE oficina SET limite_respostas_bot_por_conversa = 5 WHERE id = $1', [oficinaAId]);
      try {
        assert.equal((await limiteCarregado()).limiteRespostasBotPorConversa, 5);
      } finally {
        await pool.query('UPDATE oficina SET limite_respostas_bot_por_conversa = 30 WHERE id = $1', [oficinaAId]);
      }
    });

    it('grava a nova contagem junto com a etapa; sem contagem (null), ela fica como está', async () => {
      await gravarEtapaDaConversa(pool, oficinaAId, conversaId, 'menu', {}, null, 7);
      assert.equal((await limiteCarregado()).quantidadeRespostasBot, 7);
      await gravarEtapaDaConversa(pool, oficinaAId, conversaId, 'escolhendo_servico', {});
      assert.equal((await limiteCarregado()).quantidadeRespostasBot, 7);
      await gravarEtapaDaConversa(pool, oficinaAId, conversaId, 'menu', {}, null, 1);
      assert.equal((await limiteCarregado()).quantidadeRespostasBot, 1);
    });

    it('com o oficinaId de outra oficina, não grava a contagem', async () => {
      assert.equal(await gravarEtapaDaConversa(pool, oficinaBId, conversaId, 'menu', {}, null, 99), false);
      assert.equal((await limiteCarregado()).quantidadeRespostasBot, 1);
    });
  });

  describe('agenda do serviço escolhido para agendar (#13)', () => {
    let oficinaCId: string;
    let conversaCId: string;
    let servicoAtivoId: string;
    let servicoInativoId: string;
    let servicoDaOficinaBId: string;
    const AGORA = new Date('2026-12-21T13:00:00.000Z'); // segunda, 10:00 em São Paulo
    const confirmacao = { situacao: 'indisponivel' as const };

    function clique(idDaOpcaoEscolhida: string | null, confirmacaoDoAgendamento?: typeof confirmacao) {
      return { conteudoTexto: 'Opção', idDaOpcaoEscolhida, recebidaEm: AGORA, idsDasMensagensDoGrupo: [randomUUID()], grupoComecouEm: AGORA, confirmacaoDoAgendamento };
    }

    before(async () => {
      oficinaCId = (
        await pool.query<{ id: string }>(
          `INSERT INTO oficina (nome, nichos, fuso_horario) VALUES ($1, '{mecanica}', 'America/Sao_Paulo') RETURNING id`,
          [`Bot C ${sufixoUnico}`],
        )
      ).rows[0]!.id;
      await pool.query(
        `INSERT INTO horario_funcionamento (oficina_id, dia_semana, hora_abertura, hora_fechamento)
         SELECT $1, dia, '08:00', '18:00' FROM generate_series(0, 6) AS dia`,
        [oficinaCId],
      );
      const inserirServico = async (oficinaId: string, ativo: boolean) =>
        (
          await pool.query<{ id: string }>(
            `INSERT INTO servico (oficina_id, nome, tipo_preco, preco_centavos, duracao_estimada_minutos, ativo) VALUES ($1, $2, 'fixo', 8000, 60, $3) RETURNING id`,
            [oficinaId, `Alinhamento ${randomUUID()}`, ativo],
          )
        ).rows[0]!.id;
      servicoAtivoId = await inserirServico(oficinaCId, true);
      servicoInativoId = await inserirServico(oficinaCId, false);
      servicoDaOficinaBId = await inserirServico(oficinaBId, true);
      const clienteId = (
        await pool.query<{ id: string }>(`INSERT INTO cliente (oficina_id, telefone_whatsapp) VALUES ($1, '5511900000009') RETURNING id`, [oficinaCId])
      ).rows[0]!.id;
      conversaCId = (await pool.query<{ id: string }>(`INSERT INTO conversa (oficina_id, cliente_id) VALUES ($1, $2) RETURNING id`, [oficinaCId, clienteId])).rows[0]!.id;
    });

    after(async () => {
      for (const tabela of ['horario_funcionamento', 'servico', 'conversa', 'cliente']) {
        await pool.query(`DELETE FROM ${tabela} WHERE oficina_id = $1`, [oficinaCId]);
      }
      await pool.query('DELETE FROM oficina WHERE id = $1', [oficinaCId]);
    });

    it('sem id de agendamento (texto, outro clique, ou só a lista de serviços): não carrega a agenda', async () => {
      for (const idDaOpcao of [null, 'menu:agendar', 'menu:precos', `servico:${servicoAtivoId}`, 'agendar:servicos:pagina:2', 'agendar:servico:nao-e-uuid']) {
        assert.equal((await carregarDadosParaOBot(pool, oficinaCId, conversaCId, clique(idDaOpcao)))?.oficina.agendamento, null, String(idDaOpcao));
      }
    });

    it('agendar:servico / dia / horario / confirmar: os 14 dias de hoje em diante (no fuso), com os horários livres e o resultado da gravação', async () => {
      const inicio = '2026-12-22T11:00:00.000Z';
      for (const idDaOpcao of [
        `agendar:servico:${servicoAtivoId}`,
        `agendar:dia:${servicoAtivoId}:2026-12-22`,
        `agendar:horario:${servicoAtivoId}:${inicio}`,
        `agendar:confirmar:${servicoAtivoId}:${inicio}`,
      ]) {
        const agendamento = (await carregarDadosParaOBot(pool, oficinaCId, conversaCId, clique(idDaOpcao, confirmacao)))!.oficina.agendamento!;
        assert.equal(agendamento.servicoId, servicoAtivoId, idDaOpcao);
        assert.deepEqual(agendamento.confirmacao, confirmacao);
        assert.equal(agendamento.dias!.length, 14);
        assert.equal(agendamento.dias![0]!.data, '2026-12-21');
        assert.equal(agendamento.dias!.at(-1)!.data, '2027-01-03');
        // Hoje às 10:00 com 60 min de antecedência: o primeiro horário é 11:00; amanhã começa às 08:00.
        assert.equal(agendamento.dias![0]!.horarios[0]!.horario, '11:00');
        assert.equal(agendamento.dias![1]!.horarios[0]!.inicio.toISOString(), inicio);
      }
    });

    it('serviço inativo ou de outra oficina: dias null (o bot responde que não está disponível)', async () => {
      for (const servicoId of [servicoInativoId, servicoDaOficinaBId]) {
        const dados = await carregarDadosParaOBot(pool, oficinaCId, conversaCId, clique(`agendar:servico:${servicoId}`, confirmacao));
        assert.deepEqual(dados!.oficina.agendamento, { servicoId, dias: null, confirmacao });
      }
    });
  });
});
