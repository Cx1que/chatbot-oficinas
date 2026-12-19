import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { criarPoolDeConexoes, type PoolDeConexoes } from '@oficinabot/banco';
import { confirmarAgendamentoDoBot, type ConfirmacaoDoAgendamentoPeloBot } from './agendamento-pelo-bot.ts';
import { criarAgendamento } from './agendamentos.ts';
import { instanteNoFusoDaOficina } from './fuso-horario.ts';

const SAO_PAULO = 'America/Sao_Paulo';
/** Domingo ao meio-dia; a segunda seguinte (2027-03-01) está livre da antecedência. */
const AGORA = instanteNoFusoDaOficina('2027-02-28', '12:00', SAO_PAULO);
const SEGUNDA = '2027-03-01';

function em(horario: string): Date {
  return instanteNoFusoDaOficina(SEGUNDA, horario, SAO_PAULO);
}

interface OficinaDeTeste {
  id: string;
  servicoId: string;
  servicoInativoId: string;
}

interface ConversaDeTeste {
  oficinaId: string;
  clienteId: string;
  conversaId: string;
}

// Teste de integração: precisa do Postgres com as migrações aplicadas.
describe('confirmar o agendamento pelo bot (#13)', { skip: !process.env.DATABASE_URL && 'DATABASE_URL não definida' }, () => {
  let pool: PoolDeConexoes;
  let oficinaA: OficinaDeTeste;
  let oficinaB: OficinaDeTeste;

  async function criarOficinaDeTeste(): Promise<OficinaDeTeste> {
    const oficina = await pool.query<{ id: string }>(
      `INSERT INTO oficina (nome, nichos, fuso_horario, capacidade_atendimentos_simultaneos) VALUES ($1, '{mecanica}', $2, 1) RETURNING id`,
      [`Agendar pelo bot ${randomUUID()}`, SAO_PAULO],
    );
    const oficinaId = oficina.rows[0]!.id;
    await pool.query(
      `INSERT INTO horario_funcionamento (oficina_id, dia_semana, hora_abertura, hora_fechamento) VALUES ($1, 1, '08:00', '12:00'), ($1, 1, '13:00', '18:00')`,
      [oficinaId],
    );
    const inserirServico = async (ativo: boolean) =>
      (
        await pool.query<{ id: string }>(
          `INSERT INTO servico (oficina_id, nome, tipo_preco, preco_centavos, duracao_estimada_minutos, ativo) VALUES ($1, $2, 'fixo', 8000, 40, $3) RETURNING id`,
          [oficinaId, `Alinhamento ${randomUUID()}`, ativo],
        )
      ).rows[0]!.id;
    return { id: oficinaId, servicoId: await inserirServico(true), servicoInativoId: await inserirServico(false) };
  }

  async function criarConversa(oficinaId: string): Promise<ConversaDeTeste> {
    const cliente = await pool.query<{ id: string }>(
      `INSERT INTO cliente (oficina_id, telefone_whatsapp) VALUES ($1, $2) RETURNING id`,
      [oficinaId, `55119${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`],
    );
    const conversa = await pool.query<{ id: string }>(`INSERT INTO conversa (oficina_id, cliente_id) VALUES ($1, $2) RETURNING id`, [
      oficinaId,
      cliente.rows[0]!.id,
    ]);
    return { oficinaId, clienteId: cliente.rows[0]!.id, conversaId: conversa.rows[0]!.id };
  }

  /** Grava o clique em "Confirmar" como uma mensagem de entrada e devolve o mensagem.id. */
  async function clicarEmConfirmar(conversa: ConversaDeTeste): Promise<string> {
    const resultado = await pool.query<{ id: string }>(
      `INSERT INTO mensagem (oficina_id, conversa_id, whatsapp_message_id, direcao, autor, tipo, conteudo_texto)
       VALUES ($1, $2, $3, 'entrada', 'cliente', 'interactive', 'Confirmar') RETURNING id`,
      [conversa.oficinaId, conversa.conversaId, `wamid.${randomUUID()}`],
    );
    return resultado.rows[0]!.id;
  }

  function confirmacao(conversa: ConversaDeTeste, mensagemId: string, servicoId: string, inicio: Date): ConfirmacaoDoAgendamentoPeloBot {
    return { conversaId: conversa.conversaId, mensagemId, servicoId, inicio, agora: AGORA };
  }

  async function agendamentosDaOficina(oficinaId: string) {
    const resultado = await pool.query(
      'SELECT id, cliente_id, origem, status, mensagem_confirmacao_id FROM agendamento WHERE oficina_id = $1 ORDER BY criado_em',
      [oficinaId],
    );
    return resultado.rows;
  }

  before(async () => {
    pool = criarPoolDeConexoes(process.env.DATABASE_URL!);
    oficinaA = await criarOficinaDeTeste();
    oficinaB = await criarOficinaDeTeste();
  });

  after(async () => {
    const oficinas = [[oficinaA.id, oficinaB.id]];
    for (const tabela of ['agendamento', 'mensagem', 'conversa', 'cliente', 'servico', 'horario_funcionamento']) {
      await pool.query(`DELETE FROM ${tabela} WHERE oficina_id = ANY($1)`, oficinas);
    }
    await pool.query('DELETE FROM oficina WHERE id = ANY($1)', oficinas);
    await pool.end();
  });

  it('cria com origem bot, o cliente da conversa e a mensagem do clique; a repetição da mesma mensagem devolve o mesmo', async () => {
    const conversa = await criarConversa(oficinaA.id);
    const mensagemId = await clicarEmConfirmar(conversa);
    const primeira = await confirmarAgendamentoDoBot(pool, oficinaA.id, confirmacao(conversa, mensagemId, oficinaA.servicoId, em('08:00')));
    assert.equal(primeira.situacao, 'criado');
    assert.ok(primeira.situacao === 'criado');
    assert.deepEqual([primeira.agendamento.inicio, primeira.agendamento.fim], [em('08:00'), em('08:40')]);

    const repeticao = await confirmarAgendamentoDoBot(pool, oficinaA.id, confirmacao(conversa, mensagemId, oficinaA.servicoId, em('08:00')));
    assert.deepEqual(repeticao, primeira);
    const agendamentos = await agendamentosDaOficina(oficinaA.id);
    assert.equal(agendamentos.length, 1);
    assert.deepEqual(agendamentos[0], {
      id: primeira.agendamento.id,
      cliente_id: conversa.clienteId,
      origem: 'bot',
      status: 'agendado',
      mensagem_confirmacao_id: mensagemId,
    });
  });

  it('toque duplo (outra mensagem, o mesmo serviço e início): "ja_agendado" com o agendamento existente, sem criar outro', async () => {
    const conversa = await criarConversa(oficinaA.id);
    const primeira = await confirmarAgendamentoDoBot(pool, oficinaA.id, confirmacao(conversa, await clicarEmConfirmar(conversa), oficinaA.servicoId, em('09:00')));
    const segunda = await confirmarAgendamentoDoBot(pool, oficinaA.id, confirmacao(conversa, await clicarEmConfirmar(conversa), oficinaA.servicoId, em('09:00')));
    assert.equal(segunda.situacao, 'ja_agendado');
    assert.ok(primeira.situacao === 'criado' && segunda.situacao === 'ja_agendado');
    assert.equal(segunda.agendamento.id, primeira.agendamento.id);
    assert.equal((await agendamentosDaOficina(oficinaA.id)).filter((agendamento) => agendamento.cliente_id === conversa.clienteId).length, 1);
  });

  it('horário ocupado por outro cliente (capacidade 1) ou que já passou: "indisponivel"', async () => {
    const outroCliente = await criarConversa(oficinaA.id);
    await criarAgendamento(pool, oficinaA.id, { clienteId: outroCliente.clienteId, servicoId: oficinaA.servicoId, inicio: em('10:00'), origem: 'painel', agora: AGORA });
    const conversa = await criarConversa(oficinaA.id);
    for (const inicio of [em('10:00'), em('10:30')]) {
      const resultado = await confirmarAgendamentoDoBot(pool, oficinaA.id, confirmacao(conversa, await clicarEmConfirmar(conversa), oficinaA.servicoId, inicio));
      assert.deepEqual(resultado, { situacao: 'indisponivel' }, inicio.toISOString());
    }
    const depoisDoHorario = { ...confirmacao(conversa, await clicarEmConfirmar(conversa), oficinaA.servicoId, em('14:00')), agora: em('14:30') };
    assert.deepEqual(await confirmarAgendamentoDoBot(pool, oficinaA.id, depoisDoHorario), { situacao: 'indisponivel' });
  });

  it('serviço inativo, de outra oficina ou id inválido: "servico_indisponivel"', async () => {
    const conversa = await criarConversa(oficinaA.id);
    for (const servicoId of [oficinaA.servicoInativoId, oficinaB.servicoId, 'nao-e-uuid']) {
      const resultado = await confirmarAgendamentoDoBot(pool, oficinaA.id, confirmacao(conversa, await clicarEmConfirmar(conversa), servicoId, em('15:00')));
      assert.deepEqual(resultado, { situacao: 'servico_indisponivel' }, servicoId);
    }
    assert.equal((await agendamentosDaOficina(oficinaB.id)).length, 0);
  });

  it('conversa ou mensagem de outra oficina: erro, nada é criado', async () => {
    const conversaDaB = await criarConversa(oficinaB.id);
    const mensagemDaB = await clicarEmConfirmar(conversaDaB);
    await assert.rejects(confirmarAgendamentoDoBot(pool, oficinaA.id, confirmacao(conversaDaB, mensagemDaB, oficinaA.servicoId, em('16:00'))));
    assert.equal((await agendamentosDaOficina(oficinaB.id)).length, 0);
  });

  it('criarAgendamento sem a mensagem de confirmação continua gravando null', async () => {
    const conversa = await criarConversa(oficinaB.id);
    const agendamento = await criarAgendamento(pool, oficinaB.id, { clienteId: conversa.clienteId, servicoId: oficinaB.servicoId, inicio: em('08:00'), origem: 'painel', agora: AGORA });
    const resultado = await pool.query('SELECT mensagem_confirmacao_id FROM agendamento WHERE id = $1', [agendamento.id]);
    assert.equal(resultado.rows[0].mensagem_confirmacao_id, null);
    await pool.query('DELETE FROM agendamento WHERE id = $1', [agendamento.id]);
  });
});
