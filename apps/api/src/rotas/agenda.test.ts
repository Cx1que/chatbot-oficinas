import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { dataEHorarioNoFusoDaOficina, instanteNoFusoDaOficina } from '@oficinabot/core';
import { criarAmbienteDeTeste, type AmbienteDeTeste, type UsuarioDeTeste } from '../testes/ambiente-de-teste.ts';

const URL_DOS_HORARIOS = '/agenda/horarios-disponiveis';
const CORPO_NAO_ENCONTRADO = { mensagem: 'Não encontrado' };
const SAO_PAULO = 'America/Sao_Paulo';

/** Soma dias a "AAAA-MM-DD" (aritmética de calendário, sem fuso). */
function somarDias(data: string, quantidadeDeDias: number): string {
  const [ano, mes, dia] = data.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(ano, mes - 1, dia + quantidadeDeDias)).toISOString().slice(0, 10);
}

// A rota usa o relógio real: as datas são contadas a partir de hoje, no fuso da oficina
// (São Paulo, o padrão). A oficina atende todos os dias, 08–12 e 13–18.
const HOJE = dataEHorarioNoFusoDaOficina(new Date(), SAO_PAULO).data;
const DAQUI_A_3_DIAS = somarDias(HOJE, 3);
const DAQUI_A_4_DIAS = somarDias(HOJE, 4);

// Teste de integração: precisa do Postgres com as migrações aplicadas.
describe('horários disponíveis (#31)', { skip: !process.env.DATABASE_URL && 'DATABASE_URL não definida' }, () => {
  let ambiente: AmbienteDeTeste;
  let oficinaAId: string;
  let oficinaBId: string;
  let donoA: UsuarioDeTeste;
  let mecanicoA: UsuarioDeTeste;
  let donoB: UsuarioDeTeste;
  let superAdmin: UsuarioDeTeste;
  let servicoAId: string;
  let servicoInativoAId: string;
  let servicoBId: string;

  function consultar(usuario: UsuarioDeTeste | undefined, consulta: Record<string, string>) {
    return ambiente.app.inject({ method: 'GET', url: URL_DOS_HORARIOS, query: consulta, cookies: usuario?.cookies ?? {} });
  }

  async function horariosDoDia(usuario: UsuarioDeTeste, servicoId: string, data = DAQUI_A_3_DIAS): Promise<string[]> {
    const resposta = await consultar(usuario, { servicoId, data });
    assert.equal(resposta.statusCode, 200, resposta.body);
    return resposta.json().dias[0].horarios.map((horario: { horario: string }) => horario.horario);
  }

  async function prepararOficina(): Promise<{ oficinaId: string; servicoId: string; servicoInativoId: string }> {
    const oficinaId = await ambiente.criarOficina();
    for (const diaSemana of [0, 1, 2, 3, 4, 5, 6]) {
      await ambiente.pool.query(
        `INSERT INTO horario_funcionamento (oficina_id, dia_semana, hora_abertura, hora_fechamento) VALUES ($1, $2, '08:00', '12:00'), ($1, $2, '13:00', '18:00')`,
        [oficinaId, diaSemana],
      );
    }
    const inserirServico = async (ativo: boolean) =>
      (
        await ambiente.pool.query<{ id: string }>(
          `INSERT INTO servico (oficina_id, nome, tipo_preco, preco_centavos, duracao_estimada_minutos, ativo) VALUES ($1, $2, 'fixo', 8000, 30, $3) RETURNING id`,
          [oficinaId, `Alinhamento ${randomUUID()}`, ativo],
        )
      ).rows[0]!.id;
    return { oficinaId, servicoId: await inserirServico(true), servicoInativoId: await inserirServico(false) };
  }

  before(async () => {
    ambiente = await criarAmbienteDeTeste();
    const oficinaA = await prepararOficina();
    const oficinaB = await prepararOficina();
    oficinaAId = oficinaA.oficinaId;
    servicoAId = oficinaA.servicoId;
    servicoInativoAId = oficinaA.servicoInativoId;
    oficinaBId = oficinaB.oficinaId;
    servicoBId = oficinaB.servicoId;
    donoA = await ambiente.criarUsuarioLogado('dono', oficinaAId);
    mecanicoA = await ambiente.criarUsuarioLogado('mecanico', oficinaAId);
    donoB = await ambiente.criarUsuarioLogado('dono', oficinaBId);
    superAdmin = await ambiente.criarUsuarioLogado('super_admin', null);
  });

  after(async () => {
    await ambiente.encerrar();
  });

  it('dono e mecânico: 200 com o serviço, a duração e os dias com os horários', async () => {
    for (const usuario of [donoA, mecanicoA]) {
      const resposta = await consultar(usuario, { servicoId: servicoAId, data: DAQUI_A_3_DIAS, dataFim: DAQUI_A_4_DIAS });
      assert.equal(resposta.statusCode, 200, resposta.body);
      const corpo = resposta.json();
      assert.deepEqual(Object.keys(corpo).sort(), ['dias', 'duracaoMinutos', 'servicoId']);
      assert.equal(corpo.servicoId, servicoAId);
      assert.equal(corpo.duracaoMinutos, 30);
      assert.deepEqual(
        corpo.dias.map((dia: { data: string; diaSemana: number; horarios: unknown[] }) => [dia.data, dia.diaSemana, dia.horarios.length]),
        [
          [DAQUI_A_3_DIAS, new Date(`${DAQUI_A_3_DIAS}T00:00:00Z`).getUTCDay(), 18],
          [DAQUI_A_4_DIAS, new Date(`${DAQUI_A_4_DIAS}T00:00:00Z`).getUTCDay(), 18],
        ],
      );
      assert.deepEqual(corpo.dias[0].horarios[0], {
        horario: '08:00',
        inicio: instanteNoFusoDaOficina(DAQUI_A_3_DIAS, '08:00', SAO_PAULO).toISOString(),
        fim: instanteNoFusoDaOficina(DAQUI_A_3_DIAS, '08:30', SAO_PAULO).toISOString(),
      });
    }
  });

  it('sem login: 401; super_admin: 403', async () => {
    assert.equal((await consultar(undefined, { servicoId: servicoAId, data: DAQUI_A_3_DIAS })).statusCode, 401);
    assert.equal((await consultar(superAdmin, { servicoId: servicoAId, data: DAQUI_A_3_DIAS })).statusCode, 403);
  });

  it('serviço de outra oficina, inativo, inexistente ou com id inválido: 404 com o mesmo corpo', async () => {
    for (const servicoId of [servicoBId, servicoInativoAId, randomUUID(), 'nao-e-uuid']) {
      const resposta = await consultar(donoA, { servicoId, data: DAQUI_A_3_DIAS });
      assert.equal(resposta.statusCode, 404, servicoId);
      assert.deepEqual(resposta.json(), CORPO_NAO_ENCONTRADO);
    }
  });

  it('datas fora das regras: 400 com mensagem clara', async () => {
    const casos: [Record<string, string>, RegExp | null][] = [
      [{ servicoId: servicoAId }, null],
      [{ data: DAQUI_A_3_DIAS }, null],
      [{ servicoId: servicoAId, data: 'amanha' }, null],
      [{ servicoId: servicoAId, data: DAQUI_A_3_DIAS, dataFim: '21/12/2026' }, null],
      [{ servicoId: servicoAId, data: '2027-02-30' }, /Data inválida/],
      [{ servicoId: servicoAId, data: somarDias(HOJE, -1) }, /passado/],
      [{ servicoId: servicoAId, data: DAQUI_A_4_DIAS, dataFim: DAQUI_A_3_DIAS }, /data final não pode ser antes/],
      [{ servicoId: servicoAId, data: DAQUI_A_3_DIAS, dataFim: somarDias(DAQUI_A_3_DIAS, 14) }, /no máximo 14 dias/],
      [{ servicoId: servicoAId, data: somarDias(HOJE, 31) }, /até 30 dias à frente/],
    ];
    for (const [consulta, mensagem] of casos) {
      const resposta = await consultar(donoA, consulta);
      assert.equal(resposta.statusCode, 400, JSON.stringify(consulta));
      if (mensagem !== null) {
        assert.match(resposta.json().mensagem, mensagem);
      }
    }
  });

  it('isolamento: o agendamento e o bloqueio da B não mudam os horários da A', async () => {
    const { clienteId } = await ambiente.criarClienteComVeiculo(oficinaBId);
    await ambiente.pool.query(
      `INSERT INTO agendamento (oficina_id, cliente_id, servico_id, inicio, fim, origem) VALUES ($1, $2, $3, $4, $5, 'painel')`,
      [oficinaBId, clienteId, servicoBId, instanteNoFusoDaOficina(DAQUI_A_3_DIAS, '08:00', SAO_PAULO), instanteNoFusoDaOficina(DAQUI_A_3_DIAS, '09:00', SAO_PAULO)],
    );
    await ambiente.pool.query(`INSERT INTO bloqueio_agenda (oficina_id, inicio, fim) VALUES ($1, $2, $3)`, [
      oficinaBId,
      instanteNoFusoDaOficina(DAQUI_A_3_DIAS, '13:00', SAO_PAULO),
      instanteNoFusoDaOficina(DAQUI_A_4_DIAS, '00:00', SAO_PAULO),
    ]);

    const horariosDaB = await horariosDoDia(donoB, servicoBId);
    assert.deepEqual(horariosDaB, ['09:00', '09:30', '10:00', '10:30', '11:00', '11:30'], 'na B, o agendamento e o bloqueio valem');
    assert.equal((await horariosDoDia(donoA, servicoAId)).length, 18, 'a A continua com todos');
  });
});
