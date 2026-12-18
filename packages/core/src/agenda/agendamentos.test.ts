import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { criarPoolDeConexoes, type PoolDeConexoes } from '@oficinabot/banco';
import { ErroDeConflito, ErroDeValidacao } from '../erros.ts';
import { buscarHorariosDisponiveis, criarAgendamento, type DadosDoNovoAgendamento } from './agendamentos.ts';
import { instanteNoFusoDaOficina } from './fuso-horario.ts';

const SAO_PAULO = 'America/Sao_Paulo';
/** Domingo ao meio-dia; a segunda seguinte (2027-03-01) está livre da antecedência. */
const AGORA = instanteNoFusoDaOficina('2027-02-28', '12:00', SAO_PAULO);
const SEGUNDA = '2027-03-01';
const TERCA = '2027-03-02';

function em(data: string, horario: string): Date {
  return instanteNoFusoDaOficina(data, horario, SAO_PAULO);
}

interface OficinaDeTeste {
  id: string;
  /** Ativo, 30 min. */
  servicoId: string;
  /** Ativo, sem duração (vale a padrão, 60 min). */
  servicoSemDuracaoId: string;
  servicoInativoId: string;
  clienteId: string;
  veiculoId: string;
}

// Teste de integração: precisa do Postgres com as migrações aplicadas.
describe('horários disponíveis e criação de agendamento (#31, #13)', { skip: !process.env.DATABASE_URL && 'DATABASE_URL não definida' }, () => {
  let pool: PoolDeConexoes;
  let oficinaA: OficinaDeTeste;
  let oficinaB: OficinaDeTeste;

  async function criarOficinaDeTeste(nome: string): Promise<OficinaDeTeste> {
    const oficina = await pool.query<{ id: string }>(
      `INSERT INTO oficina (nome, nichos, fuso_horario, capacidade_atendimentos_simultaneos) VALUES ($1, '{mecanica}', $2, 1) RETURNING id`,
      [nome, SAO_PAULO],
    );
    const oficinaId = oficina.rows[0]!.id;
    // Segunda a sexta, 08–12 e 13–18.
    for (const diaSemana of [1, 2, 3, 4, 5]) {
      await pool.query(
        `INSERT INTO horario_funcionamento (oficina_id, dia_semana, hora_abertura, hora_fechamento) VALUES ($1, $2, '08:00', '12:00'), ($1, $2, '13:00', '18:00')`,
        [oficinaId, diaSemana],
      );
    }
    const inserirServico = async (nomeDoServico: string, duracao: number | null, ativo: boolean) =>
      (
        await pool.query<{ id: string }>(
          `INSERT INTO servico (oficina_id, nome, tipo_preco, preco_centavos, duracao_estimada_minutos, ativo) VALUES ($1, $2, 'fixo', 5000, $3, $4) RETURNING id`,
          [oficinaId, nomeDoServico, duracao, ativo],
        )
      ).rows[0]!.id;
    const cliente = await pool.query<{ id: string }>(
      `INSERT INTO cliente (oficina_id, telefone_whatsapp) VALUES ($1, $2) RETURNING id`,
      [oficinaId, `55119${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`],
    );
    const veiculo = await pool.query<{ id: string }>(
      `INSERT INTO veiculo (oficina_id, cliente_id, modelo) VALUES ($1, $2, 'Gol') RETURNING id`,
      [oficinaId, cliente.rows[0]!.id],
    );
    return {
      id: oficinaId,
      servicoId: await inserirServico('Balanceamento', 30, true),
      servicoSemDuracaoId: await inserirServico('Revisão', null, true),
      servicoInativoId: await inserirServico('Lavagem', 30, false),
      clienteId: cliente.rows[0]!.id,
      veiculoId: veiculo.rows[0]!.id,
    };
  }

  async function inserirAgendamento(oficina: OficinaDeTeste, inicio: Date, fim: Date, status = 'agendado'): Promise<void> {
    await pool.query(
      `INSERT INTO agendamento (oficina_id, cliente_id, servico_id, inicio, fim, status, origem) VALUES ($1, $2, $3, $4, $5, $6, 'painel')`,
      [oficina.id, oficina.clienteId, oficina.servicoId, inicio, fim, status],
    );
  }

  async function horariosDaSegunda(oficina: OficinaDeTeste): Promise<string[]> {
    const resultado = await buscarHorariosDisponiveis(pool, oficina.id, { servicoId: oficina.servicoId, dataInicio: SEGUNDA, agora: AGORA });
    return resultado!.dias[0]!.horarios.map((horario) => horario.horario);
  }

  function novoAgendamento(oficina: OficinaDeTeste, inicio: Date, alteracoes: Partial<DadosDoNovoAgendamento> = {}): DadosDoNovoAgendamento {
    return { clienteId: oficina.clienteId, servicoId: oficina.servicoId, inicio, origem: 'bot', agora: AGORA, ...alteracoes };
  }

  async function contarAgendamentos(oficina: OficinaDeTeste, inicio: Date): Promise<number> {
    const resultado = await pool.query('SELECT count(*)::int AS quantidade FROM agendamento WHERE oficina_id = $1 AND inicio = $2', [oficina.id, inicio]);
    return resultado.rows[0].quantidade;
  }

  before(async () => {
    pool = criarPoolDeConexoes(process.env.DATABASE_URL!);
    oficinaA = await criarOficinaDeTeste(`Agenda A ${randomUUID()}`);
    oficinaB = await criarOficinaDeTeste(`Agenda B ${randomUUID()}`);
  });

  after(async () => {
    const oficinas = [[oficinaA.id, oficinaB.id]];
    for (const tabela of ['agendamento', 'bloqueio_agenda', 'veiculo', 'cliente', 'servico', 'horario_funcionamento']) {
      await pool.query(`DELETE FROM ${tabela} WHERE oficina_id = ANY($1)`, oficinas);
    }
    await pool.query('DELETE FROM oficina WHERE id = ANY($1)', oficinas);
    await pool.end();
  });

  describe('buscarHorariosDisponiveis', () => {
    it('devolve o serviço, a duração e os dias com os horários (dataFim padrão = data)', async () => {
      const resultado = await buscarHorariosDisponiveis(pool, oficinaA.id, { servicoId: oficinaA.servicoId, dataInicio: SEGUNDA, agora: AGORA });
      assert.equal(resultado!.servicoId, oficinaA.servicoId);
      assert.equal(resultado!.duracaoMinutos, 30);
      assert.equal(resultado!.dias.length, 1);
      assert.equal(resultado!.dias[0]!.horarios.length, 18);
      assert.deepEqual(resultado!.dias[0]!.horarios[0], { horario: '08:00', inicio: em(SEGUNDA, '08:00'), fim: em(SEGUNDA, '08:30') });
    });

    it('serviço sem duração: 60 minutos', async () => {
      const resultado = await buscarHorariosDisponiveis(pool, oficinaA.id, { servicoId: oficinaA.servicoSemDuracaoId, dataInicio: SEGUNDA, dataFim: TERCA, agora: AGORA });
      assert.equal(resultado!.duracaoMinutos, 60);
      assert.deepEqual(resultado!.dias.map((dia) => dia.data), [SEGUNDA, TERCA]);
      assert.equal(resultado!.dias[0]!.horarios.at(-1)!.horario, '17:00');
    });

    it('serviço de outra oficina, inativo, inexistente ou com id inválido: não encontrado (null)', async () => {
      for (const servicoId of [oficinaB.servicoId, oficinaA.servicoInativoId, randomUUID(), 'nao-e-uuid']) {
        assert.equal(await buscarHorariosDisponiveis(pool, oficinaA.id, { servicoId, dataInicio: SEGUNDA, agora: AGORA }), null, servicoId);
      }
    });

    it('bloqueio da oficina tira os horários; agendamento de outra oficina não ocupa vaga desta; cancelado não ocupa', async () => {
      await pool.query(`INSERT INTO bloqueio_agenda (oficina_id, inicio, fim) VALUES ($1, $2, $3)`, [oficinaA.id, em(SEGUNDA, '15:00'), em(TERCA, '00:00')]);
      await inserirAgendamento(oficinaB, em(SEGUNDA, '08:00'), em(SEGUNDA, '09:00'));
      await inserirAgendamento(oficinaA, em(SEGUNDA, '08:00'), em(SEGUNDA, '09:00'), 'cancelado');
      try {
        const horarios = await horariosDaSegunda(oficinaA);
        assert.equal(horarios[0], '08:00');
        assert.equal(horarios.at(-1), '14:30');
        assert.equal((await horariosDaSegunda(oficinaB))[0], '09:00', 'na B, o agendamento ocupa');
      } finally {
        await pool.query('DELETE FROM bloqueio_agenda WHERE oficina_id = ANY($1)', [[oficinaA.id, oficinaB.id]]);
        await pool.query('DELETE FROM agendamento WHERE oficina_id = ANY($1)', [[oficinaA.id, oficinaB.id]]);
      }
    });

    it('datas fora das regras: ErroDeValidacao com mensagem clara', async () => {
      const casos: [string, string | undefined, RegExp][] = [
        [SEGUNDA, '2027-03-15', /no máximo 14 dias/],
        ['2027-02-27', undefined, /passado/],
        ['2027-03-30', '2027-03-31', /até 30 dias à frente \(até 2027-03-30\)/],
        [TERCA, SEGUNDA, /data final não pode ser antes/],
        ['2027-02-30', undefined, /Data inválida/],
      ];
      for (const [dataInicio, dataFim, mensagem] of casos) {
        await assert.rejects(
          buscarHorariosDisponiveis(pool, oficinaA.id, { servicoId: oficinaA.servicoId, dataInicio, dataFim, agora: AGORA }),
          (erro: unknown) => erro instanceof ErroDeValidacao && mensagem.test(erro.message),
          `${dataInicio}..${dataFim}`,
        );
      }
      // 14 dias e hoje ainda valem.
      const quatorzeDias = await buscarHorariosDisponiveis(pool, oficinaA.id, { servicoId: oficinaA.servicoId, dataInicio: '2027-02-28', dataFim: '2027-03-13', agora: AGORA });
      assert.equal(quatorzeDias!.dias.length, 14);
    });
  });

  describe('criarAgendamento', () => {
    it('cria com status agendado e fim = início + duração; o horário sai da lista', async () => {
      const agendamento = await criarAgendamento(
        pool,
        oficinaA.id,
        novoAgendamento(oficinaA, em(SEGUNDA, '09:00'), { veiculoId: oficinaA.veiculoId, descricaoProblema: '  Barulho na roda  ' }),
      );
      assert.equal(agendamento.status, 'agendado');
      assert.equal(agendamento.origem, 'bot');
      assert.equal(agendamento.clienteId, oficinaA.clienteId);
      assert.equal(agendamento.veiculoId, oficinaA.veiculoId);
      assert.equal(agendamento.servicoId, oficinaA.servicoId);
      assert.equal(agendamento.descricaoProblema, 'Barulho na roda');
      assert.deepEqual([agendamento.inicio, agendamento.fim], [em(SEGUNDA, '09:00'), em(SEGUNDA, '09:30')]);
      assert.ok(!(await horariosDaSegunda(oficinaA)).includes('09:00'));
      assert.ok((await horariosDaSegunda(oficinaB)).includes('09:00'), 'a B não é afetada');
    });

    it('horário ocupado ou fora da agenda: ErroDeConflito "Esse horário não está mais disponível"', async () => {
      for (const inicio of [em(SEGUNDA, '09:00'), em(SEGUNDA, '12:30'), em(SEGUNDA, '11:45'), em('2027-02-28', '12:30')]) {
        await assert.rejects(
          criarAgendamento(pool, oficinaA.id, novoAgendamento(oficinaA, inicio)),
          (erro: unknown) => erro instanceof ErroDeConflito && erro.message === 'Esse horário não está mais disponível',
          inicio.toISOString(),
        );
      }
    });

    it('cliente, serviço ou veículo de outra oficina (ou serviço inativo): ErroDeValidacao, nada é criado', async () => {
      const inicio = em(SEGUNDA, '10:00');
      const casos: [Partial<DadosDoNovoAgendamento>, RegExp][] = [
        [{ clienteId: oficinaB.clienteId }, /Cliente não encontrado/],
        [{ servicoId: oficinaB.servicoId }, /Serviço não encontrado/],
        [{ servicoId: oficinaA.servicoInativoId }, /Serviço não encontrado ou inativo/],
        [{ veiculoId: oficinaB.veiculoId }, /Veículo não encontrado/],
        [{ clienteId: 'nao-e-uuid' }, /Cliente não encontrado/],
        [{ origem: 'whatsapp' as never }, /Origem inválida/],
      ];
      for (const [alteracoes, mensagem] of casos) {
        await assert.rejects(
          criarAgendamento(pool, oficinaA.id, novoAgendamento(oficinaA, inicio, alteracoes)),
          (erro: unknown) => erro instanceof ErroDeValidacao && mensagem.test(erro.message),
          JSON.stringify(alteracoes),
        );
      }
      assert.equal(await contarAgendamentos(oficinaA, inicio), 0);
    });

    it('criações simultâneas no mesmo horário com capacidade 1: só uma é criada, as outras recebem conflito', async () => {
      // Várias ao mesmo tempo (e não só duas), para a corrida aparecer de verdade se a trava faltar.
      const inicio = em(SEGUNDA, '14:00');
      const resultados = await Promise.allSettled(
        Array.from({ length: 8 }, () => criarAgendamento(pool, oficinaA.id, novoAgendamento(oficinaA, inicio))),
      );
      assert.equal(resultados.filter((resultado) => resultado.status === 'fulfilled').length, 1);
      const recusadas = resultados.filter((resultado) => resultado.status === 'rejected');
      assert.ok(recusadas.every((resultado) => resultado.status === 'rejected' && resultado.reason instanceof ErroDeConflito));
      assert.equal(await contarAgendamentos(oficinaA, inicio), 1);
    });

    it('com capacidade 2: das simultâneas, duas são criadas e as outras recebem conflito', async () => {
      await pool.query('UPDATE oficina SET capacidade_atendimentos_simultaneos = 2 WHERE id = $1', [oficinaA.id]);
      try {
        const inicio = em(SEGUNDA, '16:00');
        const resultados = await Promise.allSettled(
          Array.from({ length: 6 }, () => criarAgendamento(pool, oficinaA.id, novoAgendamento(oficinaA, inicio))),
        );
        assert.equal(resultados.filter((resultado) => resultado.status === 'fulfilled').length, 2);
        await assert.rejects(criarAgendamento(pool, oficinaA.id, novoAgendamento(oficinaA, inicio)), ErroDeConflito);
        assert.equal(await contarAgendamentos(oficinaA, inicio), 2);
      } finally {
        await pool.query('UPDATE oficina SET capacidade_atendimentos_simultaneos = 1 WHERE id = $1', [oficinaA.id]);
      }
    });
  });
});
