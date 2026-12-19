import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { criarPoolDeConexoes, type PoolDeConexoes } from '@oficinabot/banco';
import { ErroDeConflito, ErroDeValidacao } from '../erros.ts';
import {
  alterarStatusDoAgendamento,
  buscarAgendamento,
  criarAgendamentoPeloPainel,
  listarAgendamentos,
  remarcarAgendamento,
  TRANSICOES_DE_STATUS,
  type DadosDoAgendamentoPeloPainel,
} from './agendamentos-do-painel.ts';
import { instanteNoFusoDaOficina } from './fuso-horario.ts';
import { STATUS_DE_AGENDAMENTO, type StatusDoAgendamento } from './horarios-disponiveis.ts';

const SAO_PAULO = 'America/Sao_Paulo';
/** Domingo ao meio-dia; a segunda seguinte (2027-03-01) tem a agenda livre. */
const AGORA = instanteNoFusoDaOficina('2027-02-28', '12:00', SAO_PAULO);
const SEGUNDA = '2027-03-01';
const TERCA = '2027-03-02';
const UM_MINUTO = 60 * 1000;

function em(data: string, horario: string): Date {
  return instanteNoFusoDaOficina(data, horario, SAO_PAULO);
}

interface OficinaDeTeste {
  id: string;
  /** Ativo, 30 min. */
  servicoId: string;
  /** Ativo, 60 min. */
  servicoLongoId: string;
  servicoInativoId: string;
  clienteId: string;
  telefoneDoCliente: string;
  veiculoId: string;
}

// Teste de integração: precisa do Postgres com as migrações aplicadas.
describe('agenda do painel: listar, criar, remarcar e mudar o status (#31)', { skip: !process.env.DATABASE_URL && 'DATABASE_URL não definida' }, () => {
  let pool: PoolDeConexoes;
  let oficinaA: OficinaDeTeste;
  let oficinaB: OficinaDeTeste;
  const oficinasCriadas: string[] = [];

  async function criarOficinaDeTeste(nome: string): Promise<OficinaDeTeste> {
    const oficina = await pool.query<{ id: string }>(
      `INSERT INTO oficina (nome, nichos, fuso_horario, capacidade_atendimentos_simultaneos) VALUES ($1, '{mecanica}', $2, 1) RETURNING id`,
      [`${nome} ${randomUUID()}`, SAO_PAULO],
    );
    const oficinaId = oficina.rows[0]!.id;
    oficinasCriadas.push(oficinaId);
    // Segunda a sexta, 08–12 e 13–18.
    for (const diaSemana of [1, 2, 3, 4, 5]) {
      await pool.query(
        `INSERT INTO horario_funcionamento (oficina_id, dia_semana, hora_abertura, hora_fechamento) VALUES ($1, $2, '08:00', '12:00'), ($1, $2, '13:00', '18:00')`,
        [oficinaId, diaSemana],
      );
    }
    const inserirServico = async (nomeDoServico: string, duracao: number, ativo: boolean) =>
      (
        await pool.query<{ id: string }>(
          `INSERT INTO servico (oficina_id, nome, tipo_preco, preco_centavos, duracao_estimada_minutos, ativo) VALUES ($1, $2, 'fixo', 5000, $3, $4) RETURNING id`,
          [oficinaId, nomeDoServico, duracao, ativo],
        )
      ).rows[0]!.id;
    const telefoneDoCliente = `55119${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
    const cliente = await pool.query<{ id: string }>(
      `INSERT INTO cliente (oficina_id, telefone_whatsapp, nome) VALUES ($1, $2, 'Maria') RETURNING id`,
      [oficinaId, telefoneDoCliente],
    );
    const veiculo = await pool.query<{ id: string }>(`INSERT INTO veiculo (oficina_id, cliente_id, modelo) VALUES ($1, $2, 'Gol') RETURNING id`, [
      oficinaId,
      cliente.rows[0]!.id,
    ]);
    return {
      id: oficinaId,
      servicoId: await inserirServico('Balanceamento', 30, true),
      servicoLongoId: await inserirServico('Revisão', 60, true),
      servicoInativoId: await inserirServico('Lavagem', 30, false),
      clienteId: cliente.rows[0]!.id,
      telefoneDoCliente,
      veiculoId: veiculo.rows[0]!.id,
    };
  }

  /** Grava direto no banco (sem as regras), para montar a agenda dos testes. */
  async function inserirAgendamento(
    oficina: OficinaDeTeste,
    inicio: Date,
    duracaoMinutos = 30,
    status: StatusDoAgendamento = 'agendado',
    origem: 'bot' | 'painel' = 'painel',
  ): Promise<string> {
    const resultado = await pool.query<{ id: string }>(
      `INSERT INTO agendamento (oficina_id, cliente_id, servico_id, inicio, fim, status, origem) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [oficina.id, oficina.clienteId, oficina.servicoId, inicio, new Date(inicio.getTime() + duracaoMinutos * UM_MINUTO), status, origem],
    );
    return resultado.rows[0]!.id;
  }

  async function limparAgendamentos(): Promise<void> {
    await pool.query('DELETE FROM agendamento WHERE oficina_id = ANY($1)', [oficinasCriadas]);
  }

  function novoPeloPainel(oficina: OficinaDeTeste, alteracoes: Partial<DadosDoAgendamentoPeloPainel> = {}): DadosDoAgendamentoPeloPainel {
    return { clienteId: oficina.clienteId, servicoId: oficina.servicoId, data: SEGUNDA, horario: '09:00', agora: AGORA, ...alteracoes };
  }

  function conflitoCom(mensagem: RegExp) {
    return (erro: unknown) => erro instanceof ErroDeConflito && mensagem.test(erro.message);
  }

  before(async () => {
    pool = criarPoolDeConexoes(process.env.DATABASE_URL!);
    oficinaA = await criarOficinaDeTeste('Agenda Painel A');
    oficinaB = await criarOficinaDeTeste('Agenda Painel B');
  });

  after(async () => {
    for (const tabela of ['agendamento', 'veiculo', 'cliente', 'servico', 'bloqueio_agenda', 'horario_funcionamento']) {
      await pool.query(`DELETE FROM ${tabela} WHERE oficina_id = ANY($1)`, [oficinasCriadas]);
    }
    await pool.query('DELETE FROM oficina WHERE id = ANY($1)', [oficinasCriadas]);
    await pool.end();
  });

  describe('listar e buscar', () => {
    it('os que começam no período (dias no fuso), ordenados pelo início, com cliente e serviço; filtro por status; só da oficina', async () => {
      await limparAgendamentos();
      const segunda10h = await inserirAgendamento(oficinaA, em(SEGUNDA, '10:00'));
      const segunda08h = await inserirAgendamento(oficinaA, em(SEGUNDA, '08:00'), 30, 'cancelado');
      // 23:30 de segunda em São Paulo já é terça em UTC: conta na segunda.
      const segunda23h30 = await inserirAgendamento(oficinaA, em(SEGUNDA, '23:30'));
      const terca = await inserirAgendamento(oficinaA, em(TERCA, '08:00'), 30, 'confirmado', 'bot');
      await inserirAgendamento(oficinaB, em(SEGUNDA, '09:00'));

      const daSegunda = await listarAgendamentos(pool, oficinaA.id, { dataInicio: SEGUNDA });
      assert.deepEqual(daSegunda.map((agendamento) => agendamento.id), [segunda08h, segunda10h, segunda23h30]);
      assert.deepEqual(
        (await listarAgendamentos(pool, oficinaA.id, { dataInicio: SEGUNDA, dataFim: TERCA })).map((agendamento) => agendamento.id),
        [segunda08h, segunda10h, segunda23h30, terca],
      );
      assert.deepEqual(
        (await listarAgendamentos(pool, oficinaA.id, { dataInicio: SEGUNDA, dataFim: TERCA, status: ['confirmado', 'cancelado'] })).map((agendamento) => agendamento.id),
        [segunda08h, terca],
      );
      assert.deepEqual((await listarAgendamentos(pool, oficinaA.id, { dataInicio: SEGUNDA, status: [] })).length, 3, 'lista vazia: todos os status');

      const agendamento = daSegunda[1]!;
      assert.deepEqual(
        { ...agendamento, criadoEm: undefined, atualizadoEm: undefined },
        {
          id: segunda10h,
          inicio: em(SEGUNDA, '10:00'),
          fim: em(SEGUNDA, '10:30'),
          data: SEGUNDA,
          horario: '10:00',
          status: 'agendado',
          origem: 'painel',
          descricaoProblema: null,
          cliente: { id: oficinaA.clienteId, nome: 'Maria', telefoneWhatsapp: oficinaA.telefoneDoCliente },
          servico: { id: oficinaA.servicoId, nome: 'Balanceamento' },
          veiculoId: null,
          criadoEm: undefined,
          atualizadoEm: undefined,
        },
      );
      assert.ok(agendamento.criadoEm instanceof Date && agendamento.atualizadoEm instanceof Date);
      assert.equal(daSegunda[2]!.data, SEGUNDA);
      assert.equal(daSegunda[2]!.horario, '23:30');
    });

    it('sem dataInicio: hoje na oficina', async () => {
      await limparAgendamentos();
      const naSegunda = await inserirAgendamento(oficinaA, em(SEGUNDA, '10:00'));
      assert.deepEqual((await listarAgendamentos(pool, oficinaA.id, { agora: em(SEGUNDA, '07:00') })).map((agendamento) => agendamento.id), [naSegunda]);
      assert.deepEqual(await listarAgendamentos(pool, oficinaA.id, { agora: em(TERCA, '07:00') }), []);
    });

    it('no máximo 31 dias; datas inválidas, dataFim antes de dataInicio e status desconhecido: ErroDeValidacao', async () => {
      await listarAgendamentos(pool, oficinaA.id, { dataInicio: '2027-03-01', dataFim: '2027-03-31' });
      const casos: [Parameters<typeof listarAgendamentos>[2], RegExp][] = [
        [{ dataInicio: '2027-03-01', dataFim: '2027-04-01' }, /no máximo 31 dias/],
        [{ dataInicio: TERCA, dataFim: SEGUNDA }, /data final não pode ser antes/],
        [{ dataInicio: '2027-02-30' }, /Data inválida/],
        [{ dataInicio: SEGUNDA, status: ['agendado', 'adiado'] }, /Status inválido: "adiado"/],
      ];
      for (const [consulta, mensagem] of casos) {
        await assert.rejects(listarAgendamentos(pool, oficinaA.id, consulta), (erro: unknown) => erro instanceof ErroDeValidacao && mensagem.test(erro.message));
      }
    });

    it('buscar: o mesmo formato; de outra oficina, inexistente ou id inválido: null', async () => {
      await limparAgendamentos();
      const daA = await inserirAgendamento(oficinaA, em(SEGUNDA, '10:00'));
      assert.deepEqual(await buscarAgendamento(pool, oficinaA.id, daA), (await listarAgendamentos(pool, oficinaA.id, { dataInicio: SEGUNDA }))[0]);
      for (const id of [randomUUID(), 'nao-e-uuid']) {
        assert.equal(await buscarAgendamento(pool, oficinaA.id, id), null);
      }
      assert.equal(await buscarAgendamento(pool, oficinaB.id, daA), null);
    });
  });

  describe('criar pelo painel', () => {
    it('com clienteId: origem painel, status agendado, fim pela duração, descrição e veículo', async () => {
      await limparAgendamentos();
      const criado = await criarAgendamentoPeloPainel(
        pool,
        oficinaA.id,
        novoPeloPainel(oficinaA, { servicoId: oficinaA.servicoLongoId, descricaoProblema: '  barulho na roda  ', veiculoId: oficinaA.veiculoId }),
      );
      assert.equal(criado.origem, 'painel');
      assert.equal(criado.status, 'agendado');
      assert.deepEqual([criado.data, criado.horario, criado.inicio, criado.fim], [SEGUNDA, '09:00', em(SEGUNDA, '09:00'), em(SEGUNDA, '10:00')]);
      assert.equal(criado.descricaoProblema, 'barulho na roda');
      assert.equal(criado.veiculoId, oficinaA.veiculoId);
      assert.deepEqual(criado.servico, { id: oficinaA.servicoLongoId, nome: 'Revisão' });
      assert.deepEqual(await buscarAgendamento(pool, oficinaA.id, criado.id), criado);
    });

    it('com cliente novo: cria o cliente; telefone que já existe usa o cadastro (sem mudar o nome)', async () => {
      await limparAgendamentos();
      const telefoneNovo = `55219${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
      const comNovo = await criarAgendamentoPeloPainel(pool, oficinaA.id, {
        ...novoPeloPainel(oficinaA),
        clienteId: undefined,
        cliente: { telefoneWhatsapp: ` ${telefoneNovo} `, nome: '  João da Silva  ' },
      });
      assert.equal(comNovo.cliente.telefoneWhatsapp, telefoneNovo);
      assert.equal(comNovo.cliente.nome, 'João da Silva');
      assert.notEqual(comNovo.cliente.id, oficinaA.clienteId);

      const comExistente = await criarAgendamentoPeloPainel(pool, oficinaA.id, {
        ...novoPeloPainel(oficinaA, { horario: '10:00' }),
        clienteId: undefined,
        cliente: { telefoneWhatsapp: oficinaA.telefoneDoCliente, nome: 'Outro Nome' },
      });
      assert.deepEqual(comExistente.cliente, { id: oficinaA.clienteId, nome: 'Maria', telefoneWhatsapp: oficinaA.telefoneDoCliente });
    });

    it('cliente: só um entre clienteId e cliente; telefone só com dígitos (10 a 15); nome obrigatório até 80', async () => {
      const semCliente = { ...novoPeloPainel(oficinaA), clienteId: undefined };
      const casos: [DadosDoAgendamentoPeloPainel, RegExp][] = [
        [semCliente, /Informe o cliente/],
        [{ ...novoPeloPainel(oficinaA), cliente: { telefoneWhatsapp: '5511988887777', nome: 'Ana' } }, /só um dos dois/],
        ...['+5511988887777', '(11) 98888-7777', '123456789', '1234567890123456', 'abcdefghijk'].map(
          (telefoneWhatsapp): [DadosDoAgendamentoPeloPainel, RegExp] => [{ ...semCliente, cliente: { telefoneWhatsapp, nome: 'Ana' } }, /Telefone inválido/],
        ),
        [{ ...semCliente, cliente: { telefoneWhatsapp: '5511988887777', nome: '   ' } }, /Informe o nome/],
        [{ ...semCliente, cliente: { telefoneWhatsapp: '5511988887777', nome: 'A'.repeat(81) } }, /até 80 caracteres/],
      ];
      for (const [dados, mensagem] of casos) {
        await assert.rejects(criarAgendamentoPeloPainel(pool, oficinaA.id, dados), (erro: unknown) => erro instanceof ErroDeValidacao && mensagem.test(erro.message));
      }
    });

    it('horário recusado: o cliente novo não fica cadastrado (mesma transação)', async () => {
      await limparAgendamentos();
      await inserirAgendamento(oficinaA, em(SEGUNDA, '09:00'));
      const telefoneNovo = `55319${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
      await assert.rejects(
        criarAgendamentoPeloPainel(pool, oficinaA.id, { ...novoPeloPainel(oficinaA), clienteId: undefined, cliente: { telefoneWhatsapp: telefoneNovo, nome: 'Ana' } }),
        ErroDeConflito,
      );
      const cliente = await pool.query('SELECT 1 FROM cliente WHERE oficina_id = $1 AND telefone_whatsapp = $2', [oficinaA.id, telefoneNovo]);
      assert.equal(cliente.rowCount, 0);
    });

    it('sem encaixe, com a vaga ocupada: 409 com o motivo; com encaixe: passa da capacidade', async () => {
      await limparAgendamentos();
      await inserirAgendamento(oficinaA, em(SEGUNDA, '09:00'));
      await assert.rejects(criarAgendamentoPeloPainel(pool, oficinaA.id, novoPeloPainel(oficinaA)), conflitoCom(/Não há vaga nesse horário/));
      const encaixado = await criarAgendamentoPeloPainel(pool, oficinaA.id, novoPeloPainel(oficinaA, { encaixe: true }));
      assert.equal(encaixado.horario, '09:00');
      assert.equal((await listarAgendamentos(pool, oficinaA.id, { dataInicio: SEGUNDA })).length, 2);
    });

    it('encaixe continua exigindo o funcionamento, os bloqueios e o limite de 30 dias', async () => {
      await limparAgendamentos();
      const encaixe = { encaixe: true };
      await assert.rejects(criarAgendamentoPeloPainel(pool, oficinaA.id, novoPeloPainel(oficinaA, { ...encaixe, horario: '11:45' })), conflitoCom(/Fora do horário de funcionamento/));
      await assert.rejects(criarAgendamentoPeloPainel(pool, oficinaA.id, novoPeloPainel(oficinaA, { ...encaixe, horario: '19:00' })), conflitoCom(/Fora do horário de funcionamento/));
      await pool.query('INSERT INTO bloqueio_agenda (oficina_id, inicio, fim) VALUES ($1, $2, $3)', [oficinaA.id, em(SEGUNDA, '08:00'), em(SEGUNDA, '12:00')]);
      await assert.rejects(criarAgendamentoPeloPainel(pool, oficinaA.id, novoPeloPainel(oficinaA, encaixe)), conflitoCom(/num bloqueio da agenda/));
      await pool.query('DELETE FROM bloqueio_agenda WHERE oficina_id = $1', [oficinaA.id]);
      await assert.rejects(criarAgendamentoPeloPainel(pool, oficinaA.id, novoPeloPainel(oficinaA, { ...encaixe, data: '2027-04-01' })), conflitoCom(/até 30 dias à frente/));
    });

    it('sem a antecedência mínima do bot (daqui a 10 minutos vale), mas nunca no passado', async () => {
      await limparAgendamentos();
      const agora = em(SEGUNDA, '09:10');
      const daquiA20Minutos = await criarAgendamentoPeloPainel(pool, oficinaA.id, novoPeloPainel(oficinaA, { horario: '09:30', agora }));
      assert.equal(daquiA20Minutos.horario, '09:30');
      await assert.rejects(criarAgendamentoPeloPainel(pool, oficinaA.id, novoPeloPainel(oficinaA, { horario: '09:00', agora })), conflitoCom(/^Esse horário já passou$/));
    });

    it('data ou horário fora do formato; cliente, serviço (ou inativo) e veículo de outra oficina: ErroDeValidacao', async () => {
      const casos: [Partial<DadosDoAgendamentoPeloPainel>, RegExp][] = [
        [{ data: '01/03/2027' }, /Data inválida/],
        [{ horario: '9h' }, /Horário inválido/],
        [{ clienteId: oficinaB.clienteId }, /Cliente não encontrado/],
        [{ servicoId: oficinaB.servicoId }, /Serviço não encontrado/],
        [{ servicoId: oficinaA.servicoInativoId }, /Serviço não encontrado/],
        [{ veiculoId: oficinaB.veiculoId }, /Veículo não encontrado/],
        [{ descricaoProblema: 'x'.repeat(1001) }, /até 1000 caracteres/],
      ];
      for (const [alteracoes, mensagem] of casos) {
        await assert.rejects(
          criarAgendamentoPeloPainel(pool, oficinaA.id, novoPeloPainel(oficinaA, alteracoes)),
          (erro: unknown) => erro instanceof ErroDeValidacao && mensagem.test(erro.message),
          JSON.stringify(alteracoes),
        );
      }
    });
  });

  describe('remarcar', () => {
    it('para outro horário livre: muda início e fim, atualiza atualizado_em; campo ausente não muda', async () => {
      await limparAgendamentos();
      const agendamentoId = await inserirAgendamento(oficinaA, em(SEGUNDA, '09:00'));
      await pool.query(`UPDATE agendamento SET descricao_problema = 'freio', atualizado_em = now() - interval '1 day' WHERE id = $1`, [agendamentoId]);
      const antes = (await buscarAgendamento(pool, oficinaA.id, agendamentoId))!;

      const remarcado = (await remarcarAgendamento(pool, oficinaA.id, agendamentoId, { horario: '14:00', agora: AGORA }))!;
      assert.deepEqual([remarcado.data, remarcado.horario, remarcado.fim], [SEGUNDA, '14:00', em(SEGUNDA, '14:30')]);
      assert.equal(remarcado.descricaoProblema, 'freio');
      assert.ok(remarcado.atualizadoEm > antes.atualizadoEm);

      const outroDia = (await remarcarAgendamento(pool, oficinaA.id, agendamentoId, { data: TERCA, agora: AGORA }))!;
      assert.deepEqual([outroDia.data, outroDia.horario], [TERCA, '14:00'], 'só a data: o horário continua');
    });

    it('para o próprio horário (sobrepondo a si mesmo) com capacidade 1: não conflita consigo', async () => {
      await limparAgendamentos();
      const agendamentoId = await inserirAgendamento(oficinaA, em(SEGUNDA, '09:00'));
      const remarcado = (await remarcarAgendamento(pool, oficinaA.id, agendamentoId, { horario: '09:15', agora: AGORA }))!;
      assert.equal(remarcado.horario, '09:15');
    });

    it('troca de serviço recalcula o fim (e revalida: 60 min às 11:30 atravessaria o almoço)', async () => {
      await limparAgendamentos();
      const agendamentoId = await inserirAgendamento(oficinaA, em(SEGUNDA, '09:00'));
      const comServicoLongo = (await remarcarAgendamento(pool, oficinaA.id, agendamentoId, { servicoId: oficinaA.servicoLongoId, agora: AGORA }))!;
      assert.deepEqual([comServicoLongo.fim, comServicoLongo.servico], [em(SEGUNDA, '10:00'), { id: oficinaA.servicoLongoId, nome: 'Revisão' }]);
      await assert.rejects(remarcarAgendamento(pool, oficinaA.id, agendamentoId, { horario: '11:30', agora: AGORA }), conflitoCom(/Fora do horário de funcionamento/));
    });

    it('para horário ocupado: 409; com encaixe: remarca', async () => {
      await limparAgendamentos();
      await inserirAgendamento(oficinaA, em(SEGUNDA, '14:00'));
      const agendamentoId = await inserirAgendamento(oficinaA, em(SEGUNDA, '09:00'));
      await assert.rejects(remarcarAgendamento(pool, oficinaA.id, agendamentoId, { horario: '14:00', agora: AGORA }), conflitoCom(/Não há vaga/));
      assert.equal((await remarcarAgendamento(pool, oficinaA.id, agendamentoId, { horario: '14:00', encaixe: true, agora: AGORA }))!.horario, '14:00');
    });

    it('agendamento cancelado, concluído ou não compareceu: não remarca (409)', async () => {
      await limparAgendamentos();
      for (const status of ['cancelado', 'concluido', 'nao_compareceu'] as const) {
        const agendamentoId = await inserirAgendamento(oficinaA, em(SEGUNDA, '09:00'), 30, status);
        await assert.rejects(remarcarAgendamento(pool, oficinaA.id, agendamentoId, { horario: '14:00', agora: AGORA }), conflitoCom(/Não dá para alterar um agendamento com status/));
      }
    });

    it('só a descrição ou o veículo: não revalida o horário (o agendamento pode já estar acontecendo)', async () => {
      await limparAgendamentos();
      const agendamentoId = await inserirAgendamento(oficinaA, em(SEGUNDA, '09:00'), 30, 'em_andamento');
      const agora = em(SEGUNDA, '09:10');
      const comDescricao = (await remarcarAgendamento(pool, oficinaA.id, agendamentoId, { descricaoProblema: 'pastilha gasta', veiculoId: oficinaA.veiculoId, agora }))!;
      assert.deepEqual([comDescricao.descricaoProblema, comDescricao.veiculoId, comDescricao.horario], ['pastilha gasta', oficinaA.veiculoId, '09:00']);
      const semDescricao = (await remarcarAgendamento(pool, oficinaA.id, agendamentoId, { descricaoProblema: null, veiculoId: null, agora }))!;
      assert.deepEqual([semDescricao.descricaoProblema, semDescricao.veiculoId], [null, null]);
    });

    it('sem nada para mudar: ErroDeValidacao; outra oficina, inexistente ou id inválido: null; veículo ou serviço da B: ErroDeValidacao', async () => {
      await limparAgendamentos();
      const daA = await inserirAgendamento(oficinaA, em(SEGUNDA, '09:00'));
      await assert.rejects(remarcarAgendamento(pool, oficinaA.id, daA, { encaixe: true }), ErroDeValidacao);
      for (const [oficinaId, agendamentoId] of [[oficinaB.id, daA], [oficinaA.id, randomUUID()], [oficinaA.id, 'nao-e-uuid']] as const) {
        assert.equal(await remarcarAgendamento(pool, oficinaId, agendamentoId, { horario: '14:00', agora: AGORA }), null);
      }
      await assert.rejects(remarcarAgendamento(pool, oficinaA.id, daA, { veiculoId: oficinaB.veiculoId, agora: AGORA }), /Veículo não encontrado/);
      await assert.rejects(remarcarAgendamento(pool, oficinaA.id, daA, { servicoId: oficinaB.servicoId, agora: AGORA }), /Serviço não encontrado/);
      assert.equal((await buscarAgendamento(pool, oficinaA.id, daA))!.horario, '09:00', 'nada mudou');
    });

    it('várias remarcações simultâneas para o último horário livre: só uma', async () => {
      await limparAgendamentos();
      const agendamentos = [];
      for (const horario of ['08:00', '08:30', '09:00', '09:30', '10:00', '10:30', '11:00', '11:30']) {
        agendamentos.push(await inserirAgendamento(oficinaA, em(TERCA, horario)));
      }
      // Conexões já abertas no pool: sem isso, a primeira remarcação termina antes de as outras
      // conseguirem conexão, e elas nunca se cruzam (o teste não pegaria a falta da trava).
      await Promise.all(agendamentos.map(() => pool.query('SELECT pg_sleep(0.05)')));
      const resultados = await Promise.allSettled(
        agendamentos.map((agendamentoId) => remarcarAgendamento(pool, oficinaA.id, agendamentoId, { data: SEGUNDA, horario: '14:00', agora: AGORA })),
      );
      assert.equal(resultados.filter((resultado) => resultado.status === 'fulfilled').length, 1);
      assert.ok(resultados.every((resultado) => resultado.status === 'fulfilled' || resultado.reason instanceof ErroDeConflito));
      assert.equal((await listarAgendamentos(pool, oficinaA.id, { dataInicio: SEGUNDA })).length, 1);
    });
  });

  describe('status', () => {
    it('cada transição permitida muda o status e o atualizado_em', async () => {
      await limparAgendamentos();
      for (const [de, permitidos] of Object.entries(TRANSICOES_DE_STATUS) as [StatusDoAgendamento, readonly StatusDoAgendamento[]][]) {
        for (const para of permitidos) {
          const agendamentoId = await inserirAgendamento(oficinaA, em(SEGUNDA, '09:00'), 30, de);
          await pool.query(`UPDATE agendamento SET atualizado_em = now() - interval '1 day' WHERE id = $1`, [agendamentoId]);
          const antes = (await buscarAgendamento(pool, oficinaA.id, agendamentoId))!;
          const depois = (await alterarStatusDoAgendamento(pool, oficinaA.id, agendamentoId, para))!;
          assert.equal(depois.status, para, `${de} → ${para}`);
          assert.ok(depois.atualizadoEm > antes.atualizadoEm);
        }
      }
    });

    it('a tabela de transições: finais sem saída; agendado → confirmado, em_andamento, cancelado, nao_compareceu…', () => {
      assert.deepEqual(TRANSICOES_DE_STATUS, {
        agendado: ['confirmado', 'em_andamento', 'cancelado', 'nao_compareceu'],
        confirmado: ['em_andamento', 'cancelado', 'nao_compareceu'],
        em_andamento: ['aguardando_aprovacao', 'concluido'],
        aguardando_aprovacao: ['em_andamento', 'concluido', 'cancelado'],
        concluido: [],
        cancelado: [],
        nao_compareceu: [],
      });
    });

    it('transições proibidas: ErroDeConflito com mensagem clara, e nada muda', async () => {
      await limparAgendamentos();
      const casos: [StatusDoAgendamento, StatusDoAgendamento, string][] = [
        ['concluido', 'agendado', 'Não dá para passar de concluído para agendado'],
        ['cancelado', 'confirmado', 'Não dá para passar de cancelado para confirmado'],
        ['em_andamento', 'cancelado', 'Não dá para passar de em andamento para cancelado'],
        ['confirmado', 'agendado', 'Não dá para passar de confirmado para agendado'],
        ['nao_compareceu', 'em_andamento', 'Não dá para passar de não compareceu para em andamento'],
      ];
      for (const [de, para, mensagem] of casos) {
        const agendamentoId = await inserirAgendamento(oficinaA, em(SEGUNDA, '09:00'), 30, de);
        await assert.rejects(alterarStatusDoAgendamento(pool, oficinaA.id, agendamentoId, para), (erro: unknown) => erro instanceof ErroDeConflito && erro.message === mensagem);
        assert.equal((await buscarAgendamento(pool, oficinaA.id, agendamentoId))!.status, de);
      }
    });

    it('mesmo status: idempotente (não muda nem o atualizado_em), inclusive nos finais', async () => {
      await limparAgendamentos();
      for (const status of STATUS_DE_AGENDAMENTO) {
        const agendamentoId = await inserirAgendamento(oficinaA, em(SEGUNDA, '09:00'), 30, status);
        const antes = (await buscarAgendamento(pool, oficinaA.id, agendamentoId))!;
        assert.deepEqual(await alterarStatusDoAgendamento(pool, oficinaA.id, agendamentoId, status), antes);
      }
    });

    it('voltar a em_andamento não revalida a capacidade (o carro já está na oficina)', async () => {
      await limparAgendamentos();
      await inserirAgendamento(oficinaA, em(SEGUNDA, '09:00'));
      const aguardando = await inserirAgendamento(oficinaA, em(SEGUNDA, '09:00'), 30, 'aguardando_aprovacao');
      assert.equal((await alterarStatusDoAgendamento(pool, oficinaA.id, aguardando, 'em_andamento'))!.status, 'em_andamento');
    });

    it('status desconhecido: ErroDeValidacao; outra oficina, inexistente ou id inválido: null', async () => {
      await limparAgendamentos();
      const daA = await inserirAgendamento(oficinaA, em(SEGUNDA, '09:00'));
      await assert.rejects(alterarStatusDoAgendamento(pool, oficinaA.id, daA, 'adiado'), ErroDeValidacao);
      for (const [oficinaId, agendamentoId] of [[oficinaB.id, daA], [oficinaA.id, randomUUID()], [oficinaA.id, 'nao-e-uuid']] as const) {
        assert.equal(await alterarStatusDoAgendamento(pool, oficinaId, agendamentoId, 'cancelado'), null);
      }
      assert.equal((await buscarAgendamento(pool, oficinaA.id, daA))!.status, 'agendado');
    });
  });
});
