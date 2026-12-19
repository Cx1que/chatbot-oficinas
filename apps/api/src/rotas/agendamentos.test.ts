import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { confirmarAgendamentoDoBot, dataEHorarioNoFusoDaOficina, instanteNoFusoDaOficina } from '@oficinabot/core';
import { criarAmbienteDeTeste, type AmbienteDeTeste, type UsuarioDeTeste } from '../testes/ambiente-de-teste.ts';

const CORPO_NAO_ENCONTRADO = { mensagem: 'Não encontrado' };
const SAO_PAULO = 'America/Sao_Paulo';
const CAMPOS_DO_AGENDAMENTO = [
  'atualizadoEm',
  'cliente',
  'criadoEm',
  'data',
  'descricaoProblema',
  'fim',
  'horario',
  'id',
  'inicio',
  'origem',
  'servico',
  'status',
  'veiculoId',
];

/** Soma dias a "AAAA-MM-DD" (aritmética de calendário, sem fuso). */
function somarDias(data: string, quantidadeDeDias: number): string {
  const [ano, mes, dia] = data.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(ano, mes - 1, dia + quantidadeDeDias)).toISOString().slice(0, 10);
}

// As rotas usam o relógio real: as datas são contadas a partir de hoje, no fuso da oficina
// (São Paulo, o padrão). As oficinas atendem todos os dias, 08–12 e 13–18, capacidade 1.
const HOJE = dataEHorarioNoFusoDaOficina(new Date(), SAO_PAULO).data;
const DAQUI_A_3_DIAS = somarDias(HOJE, 3);
const DAQUI_A_4_DIAS = somarDias(HOJE, 4);

// Teste de integração: precisa do Postgres com as migrações aplicadas.
describe('rotas de agendamentos do painel (#31)', { skip: !process.env.DATABASE_URL && 'DATABASE_URL não definida' }, () => {
  let ambiente: AmbienteDeTeste;
  let oficinaAId: string;
  let oficinaBId: string;
  let donoA: UsuarioDeTeste;
  let mecanicoA: UsuarioDeTeste;
  let donoB: UsuarioDeTeste;
  let superAdmin: UsuarioDeTeste;
  let servicoAId: string;
  let servicoBId: string;
  let clienteAId: string;
  let veiculoAId: string;
  let clienteBId: string;

  type Metodo = 'GET' | 'POST' | 'PATCH';
  function pedir(usuario: UsuarioDeTeste | undefined, method: Metodo, url: string, payload?: unknown, query?: Record<string, string | string[]>) {
    return ambiente.app.inject({
      method,
      url,
      cookies: usuario?.cookies ?? {},
      ...(payload !== undefined ? { payload: payload as object } : {}),
      ...(query !== undefined ? { query } : {}),
    });
  }

  async function prepararOficina(): Promise<{ oficinaId: string; servicoId: string }> {
    const oficinaId = await ambiente.criarOficina();
    for (const diaSemana of [0, 1, 2, 3, 4, 5, 6]) {
      await ambiente.pool.query(
        `INSERT INTO horario_funcionamento (oficina_id, dia_semana, hora_abertura, hora_fechamento) VALUES ($1, $2, '08:00', '12:00'), ($1, $2, '13:00', '18:00')`,
        [oficinaId, diaSemana],
      );
    }
    const servico = await ambiente.pool.query<{ id: string }>(
      `INSERT INTO servico (oficina_id, nome, tipo_preco, preco_centavos, duracao_estimada_minutos, ativo) VALUES ($1, $2, 'fixo', 8000, 40, true) RETURNING id`,
      [oficinaId, `Alinhamento ${randomUUID()}`],
    );
    return { oficinaId, servicoId: servico.rows[0]!.id };
  }

  async function criarPeloDonoA(alteracoes: Record<string, unknown> = {}) {
    const resposta = await pedir(donoA, 'POST', '/agendamentos', { clienteId: clienteAId, servicoId: servicoAId, data: DAQUI_A_3_DIAS, horario: '09:00', ...alteracoes });
    assert.equal(resposta.statusCode, 201, resposta.body);
    return resposta.json();
  }

  async function limparAgendamentos(): Promise<void> {
    await ambiente.pool.query('DELETE FROM agendamento WHERE oficina_id = ANY($1)', [[oficinaAId, oficinaBId]]);
  }

  before(async () => {
    ambiente = await criarAmbienteDeTeste();
    const oficinaA = await prepararOficina();
    const oficinaB = await prepararOficina();
    oficinaAId = oficinaA.oficinaId;
    servicoAId = oficinaA.servicoId;
    oficinaBId = oficinaB.oficinaId;
    servicoBId = oficinaB.servicoId;
    ({ clienteId: clienteAId, veiculoId: veiculoAId } = await ambiente.criarClienteComVeiculo(oficinaAId));
    ({ clienteId: clienteBId } = await ambiente.criarClienteComVeiculo(oficinaBId));
    donoA = await ambiente.criarUsuarioLogado('dono', oficinaAId);
    mecanicoA = await ambiente.criarUsuarioLogado('mecanico', oficinaAId);
    donoB = await ambiente.criarUsuarioLogado('dono', oficinaBId);
    superAdmin = await ambiente.criarUsuarioLogado('super_admin', null);
  });

  after(async () => {
    await ambiente.encerrar();
  });

  it('o dono cria (201), lê, lista, remarca e muda o status; a resposta traz todos os campos', async () => {
    await limparAgendamentos();
    const criado = await criarPeloDonoA({ descricaoProblema: 'Barulho na roda', veiculoId: veiculoAId });
    assert.deepEqual(Object.keys(criado).sort(), CAMPOS_DO_AGENDAMENTO);
    assert.deepEqual(
      [criado.data, criado.horario, criado.inicio, criado.fim, criado.status, criado.origem, criado.descricaoProblema, criado.veiculoId],
      [
        DAQUI_A_3_DIAS,
        '09:00',
        instanteNoFusoDaOficina(DAQUI_A_3_DIAS, '09:00', SAO_PAULO).toISOString(),
        instanteNoFusoDaOficina(DAQUI_A_3_DIAS, '09:40', SAO_PAULO).toISOString(),
        'agendado',
        'painel',
        'Barulho na roda',
        veiculoAId,
      ],
    );
    assert.equal(criado.cliente.id, clienteAId);
    assert.deepEqual(Object.keys(criado.cliente).sort(), ['id', 'nome', 'telefoneWhatsapp']);
    assert.equal(criado.servico.id, servicoAId);

    const lido = await pedir(donoA, 'GET', `/agendamentos/${criado.id}`);
    assert.equal(lido.statusCode, 200);
    assert.deepEqual(lido.json(), criado);

    const lista = await pedir(donoA, 'GET', '/agendamentos', undefined, { data: DAQUI_A_3_DIAS });
    assert.equal(lista.statusCode, 200);
    assert.deepEqual(lista.json(), [criado]);

    const remarcado = await pedir(donoA, 'PATCH', `/agendamentos/${criado.id}`, { data: DAQUI_A_4_DIAS, horario: '14:00' });
    assert.equal(remarcado.statusCode, 200, remarcado.body);
    assert.deepEqual([remarcado.json().data, remarcado.json().horario], [DAQUI_A_4_DIAS, '14:00']);

    const confirmado = await pedir(donoA, 'PATCH', `/agendamentos/${criado.id}/status`, { status: 'confirmado' });
    assert.equal(confirmado.statusCode, 200, confirmado.body);
    assert.equal(confirmado.json().status, 'confirmado');
    const deNovo = await pedir(donoA, 'PATCH', `/agendamentos/${criado.id}/status`, { status: 'confirmado' });
    assert.deepEqual([deNovo.statusCode, deNovo.json()], [200, confirmado.json()], 'mesmo status: 200 sem mudar');
  });

  it('cliente novo pelo telefone: 201 com o cliente criado; telefone inválido: 400', async () => {
    await limparAgendamentos();
    const telefone = `55219${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
    const resposta = await pedir(donoA, 'POST', '/agendamentos', {
      cliente: { telefoneWhatsapp: telefone, nome: 'João da Silva' },
      servicoId: servicoAId,
      data: DAQUI_A_3_DIAS,
      horario: '10:00',
    });
    assert.equal(resposta.statusCode, 201, resposta.body);
    assert.deepEqual([resposta.json().cliente.nome, resposta.json().cliente.telefoneWhatsapp], ['João da Silva', telefone]);

    const invalido = await pedir(donoA, 'POST', '/agendamentos', {
      cliente: { telefoneWhatsapp: '+55 11 98888-7777', nome: 'Ana' },
      servicoId: servicoAId,
      data: DAQUI_A_3_DIAS,
      horario: '11:00',
    });
    assert.equal(invalido.statusCode, 400);
    assert.match(invalido.json().mensagem, /Telefone inválido/);
  });

  it('filtro por status: repetido ou separado por vírgula; status desconhecido ou mais de 31 dias: 400', async () => {
    await limparAgendamentos();
    const agendado = await criarPeloDonoA();
    const cancelado = await criarPeloDonoA({ horario: '14:00' });
    await pedir(donoA, 'PATCH', `/agendamentos/${cancelado.id}/status`, { status: 'cancelado' });
    const ids = async (query: Record<string, string | string[]>) => (await pedir(donoA, 'GET', '/agendamentos', undefined, { data: DAQUI_A_3_DIAS, ...query })).json().map((item: { id: string }) => item.id);

    assert.deepEqual(await ids({}), [agendado.id, cancelado.id]);
    assert.deepEqual(await ids({ status: 'cancelado' }), [cancelado.id]);
    assert.deepEqual(await ids({ status: 'agendado,cancelado' }), [agendado.id, cancelado.id]);
    assert.deepEqual(await ids({ status: ['confirmado', 'agendado'] }), [agendado.id]);

    const desconhecido = await pedir(donoA, 'GET', '/agendamentos', undefined, { data: DAQUI_A_3_DIAS, status: 'adiado' });
    assert.equal(desconhecido.statusCode, 400);
    assert.match(desconhecido.json().mensagem, /Status inválido/);
    const longo = await pedir(donoA, 'GET', '/agendamentos', undefined, { data: HOJE, dataFim: somarDias(HOJE, 31) });
    assert.equal(longo.statusCode, 400);
    assert.match(longo.json().mensagem, /no máximo 31 dias/);
  });

  it('sem data: os de hoje na oficina', async () => {
    await limparAgendamentos();
    await criarPeloDonoA();
    const resposta = await pedir(donoA, 'GET', '/agendamentos');
    assert.equal(resposta.statusCode, 200);
    assert.ok(resposta.json().every((agendamento: { data: string }) => agendamento.data === HOJE));
  });

  it('horário ocupado: 409 com o motivo; com encaixe: 201; transição proibida: 409', async () => {
    await limparAgendamentos();
    const primeiro = await criarPeloDonoA();
    const ocupado = await pedir(donoA, 'POST', '/agendamentos', { clienteId: clienteAId, servicoId: servicoAId, data: DAQUI_A_3_DIAS, horario: '09:00' });
    assert.equal(ocupado.statusCode, 409);
    assert.match(ocupado.json().mensagem, /Não há vaga nesse horário/);
    await criarPeloDonoA({ encaixe: true });

    // 09:20–10:00 cruza com o encaixe (09:00–09:40); o próprio primeiro não conta.
    const remarcarParaOcupado = await pedir(donoA, 'PATCH', `/agendamentos/${primeiro.id}`, { horario: '09:20' });
    assert.equal(remarcarParaOcupado.statusCode, 409, remarcarParaOcupado.body);

    await pedir(donoA, 'PATCH', `/agendamentos/${primeiro.id}/status`, { status: 'cancelado' });
    const proibida = await pedir(donoA, 'PATCH', `/agendamentos/${primeiro.id}/status`, { status: 'agendado' });
    assert.deepEqual([proibida.statusCode, proibida.json()], [409, { mensagem: 'Não dá para passar de cancelado para agendado' }]);
    const remarcarCancelado = await pedir(donoA, 'PATCH', `/agendamentos/${primeiro.id}`, { horario: '15:00' });
    assert.equal(remarcarCancelado.statusCode, 409);
  });

  it('mecânico lê e recebe 403 ao alterar; super_admin 403 em todas; sem login 401 em todas', async () => {
    await limparAgendamentos();
    const criado = await criarPeloDonoA();
    const leituras: [Metodo, string][] = [
      ['GET', '/agendamentos'],
      ['GET', `/agendamentos/${criado.id}`],
    ];
    const alteracoes: [Metodo, string, unknown][] = [
      ['POST', '/agendamentos', { clienteId: clienteAId, servicoId: servicoAId, data: DAQUI_A_3_DIAS, horario: '15:00' }],
      ['PATCH', `/agendamentos/${criado.id}`, { horario: '15:00' }],
      ['PATCH', `/agendamentos/${criado.id}/status`, { status: 'cancelado' }],
    ];
    for (const [metodo, url] of leituras) {
      assert.equal((await pedir(mecanicoA, metodo, url)).statusCode, 200, `mecânico ${metodo} ${url}`);
    }
    for (const [metodo, url, corpo] of alteracoes) {
      assert.equal((await pedir(mecanicoA, metodo, url, corpo)).statusCode, 403, `mecânico ${metodo} ${url}`);
    }
    for (const [metodo, url, corpo] of [...leituras.map(([metodo, url]): [Metodo, string, unknown] => [metodo, url, undefined]), ...alteracoes]) {
      assert.equal((await pedir(superAdmin, metodo, url, corpo)).statusCode, 403, `super_admin ${metodo} ${url}`);
      assert.equal((await pedir(undefined, metodo, url, corpo)).statusCode, 401, `sem login ${metodo} ${url}`);
    }
    const depois = (await pedir(donoA, 'GET', `/agendamentos/${criado.id}`)).json();
    assert.deepEqual([depois.horario, depois.status], ['09:00', 'agendado'], 'nada mudou');
  });

  it('isolamento: a oficina B não lista, não lê, não remarca nem muda o status do agendamento da A (404 igual ao inexistente)', async () => {
    await limparAgendamentos();
    const daA = await criarPeloDonoA();
    assert.deepEqual((await pedir(donoB, 'GET', '/agendamentos', undefined, { data: DAQUI_A_3_DIAS })).json(), []);
    for (const id of [daA.id, randomUUID(), 'nao-e-uuid']) {
      for (const [metodo, url, corpo] of [
        ['GET', `/agendamentos/${id}`, undefined],
        ['PATCH', `/agendamentos/${id}`, { horario: '15:00' }],
        ['PATCH', `/agendamentos/${id}/status`, { status: 'cancelado' }],
      ] as [Metodo, string, unknown][]) {
        const resposta = await pedir(donoB, metodo, url, corpo);
        assert.deepEqual([resposta.statusCode, resposta.json()], [404, CORPO_NAO_ENCONTRADO], `${metodo} ${url}`);
      }
    }
    const depois = (await pedir(donoA, 'GET', `/agendamentos/${daA.id}`)).json();
    assert.deepEqual(depois, daA, 'o agendamento da A não mudou');
  });

  it('POST da B com cliente, serviço ou veículo da A: 400, e nada é criado', async () => {
    await limparAgendamentos();
    const base = { clienteId: clienteBId, servicoId: servicoBId, data: DAQUI_A_3_DIAS, horario: '09:00' };
    for (const [alteracao, mensagem] of [
      [{ clienteId: clienteAId }, /Cliente não encontrado/],
      [{ servicoId: servicoAId }, /Serviço não encontrado/],
      [{ veiculoId: veiculoAId }, /Veículo não encontrado/],
    ] as [Record<string, string>, RegExp][]) {
      const resposta = await pedir(donoB, 'POST', '/agendamentos', { ...base, ...alteracao });
      assert.equal(resposta.statusCode, 400, JSON.stringify(alteracao));
      assert.match(resposta.json().mensagem, mensagem);
    }
    const agendamentos = await ambiente.pool.query('SELECT 1 FROM agendamento WHERE oficina_id = ANY($1)', [[oficinaAId, oficinaBId]]);
    assert.equal(agendamentos.rowCount, 0);
  });

  it('corpo com tipos errados ou campos extras: 400', async () => {
    await limparAgendamentos();
    const criado = await criarPeloDonoA();
    const base = { clienteId: clienteAId, servicoId: servicoAId, data: DAQUI_A_3_DIAS, horario: '15:00' };
    const casos: [Metodo, string, unknown][] = [
      ['POST', '/agendamentos', { ...base, servicoId: 123 }],
      ['POST', '/agendamentos', { ...base, data: '21/12/2026' }],
      ['POST', '/agendamentos', { ...base, horario: '9h' }],
      ['POST', '/agendamentos', { ...base, encaixe: 'true' }],
      ['POST', '/agendamentos', { ...base, oficinaId: oficinaBId }],
      ['POST', '/agendamentos', { ...base, origem: 'bot' }],
      ['POST', '/agendamentos', { ...base, status: 'confirmado' }],
      ['POST', '/agendamentos', { servicoId: servicoAId, data: DAQUI_A_3_DIAS, horario: '15:00' }],
      ['POST', '/agendamentos', { ...base, clienteId: undefined, cliente: { telefoneWhatsapp: 5511988887777, nome: 'Ana' } }],
      ['POST', '/agendamentos', { ...base, clienteId: undefined, cliente: { telefoneWhatsapp: '5511988887777', nome: 'Ana', email: 'a@b.c' } }],
      ['PATCH', `/agendamentos/${criado.id}`, {}],
      ['PATCH', `/agendamentos/${criado.id}`, { encaixe: true }],
      ['PATCH', `/agendamentos/${criado.id}`, { horario: 1400 }],
      ['PATCH', `/agendamentos/${criado.id}`, { status: 'cancelado' }],
      ['PATCH', `/agendamentos/${criado.id}/status`, {}],
      ['PATCH', `/agendamentos/${criado.id}/status`, { status: 'adiado' }],
      ['PATCH', `/agendamentos/${criado.id}/status`, { status: null }],
      ['PATCH', `/agendamentos/${criado.id}/status`, { status: 'cancelado', motivo: 'x' }],
    ];
    for (const [metodo, url, corpo] of casos) {
      const resposta = await pedir(donoA, metodo, url, corpo);
      assert.equal(resposta.statusCode, 400, `${metodo} ${url} ${JSON.stringify(corpo)}: ${resposta.body}`);
    }
    const depois = (await pedir(donoA, 'GET', `/agendamentos/${criado.id}`)).json();
    assert.deepEqual(depois, criado, 'nada mudou');
  });

  it('integrado com o bot (parte 2): o agendamento confirmado pelo WhatsApp aparece no GET /agendamentos com origem bot', async () => {
    await limparAgendamentos();
    const conversa = await ambiente.pool.query<{ id: string }>(`INSERT INTO conversa (oficina_id, cliente_id) VALUES ($1, $2) RETURNING id`, [oficinaAId, clienteAId]);
    const mensagem = await ambiente.pool.query<{ id: string }>(
      `INSERT INTO mensagem (oficina_id, conversa_id, whatsapp_message_id, direcao, autor, tipo, conteudo_texto)
       VALUES ($1, $2, $3, 'entrada', 'cliente', 'interactive', 'Confirmar') RETURNING id`,
      [oficinaAId, conversa.rows[0]!.id, `wamid.${randomUUID()}`],
    );
    const inicio = instanteNoFusoDaOficina(DAQUI_A_3_DIAS, '15:00', SAO_PAULO);
    const resultado = await confirmarAgendamentoDoBot(ambiente.pool, oficinaAId, {
      conversaId: conversa.rows[0]!.id,
      mensagemId: mensagem.rows[0]!.id,
      servicoId: servicoAId,
      inicio,
    });
    assert.equal(resultado.situacao, 'criado');

    const lista = (await pedir(mecanicoA, 'GET', '/agendamentos', undefined, { data: DAQUI_A_3_DIAS })).json();
    assert.equal(lista.length, 1);
    assert.deepEqual(
      [lista[0].origem, lista[0].status, lista[0].horario, lista[0].cliente.id, lista[0].servico.id],
      ['bot', 'agendado', '15:00', clienteAId, servicoAId],
    );
  });
});
