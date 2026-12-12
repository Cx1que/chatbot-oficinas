import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { criarAmbienteDeTeste, type AmbienteDeTeste, type UsuarioDeTeste } from '../testes/ambiente-de-teste.ts';

const URL_DOS_BLOQUEIOS = '/oficina/bloqueios';
const CORPO_NAO_ENCONTRADO = { mensagem: 'Não encontrado' };

interface BloqueioNaResposta {
  id: string;
  dataInicio: string;
  horarioInicio: string | null;
  dataFim: string;
  horarioFim: string | null;
  motivo: string | null;
  inicio: string;
  fim: string;
}

// A rota usa o relógio real: as datas ficam em 2030 para continuarem no futuro.
// Teste de integração: precisa do Postgres com as migrações aplicadas.
describe('bloqueios da agenda (#32)', { skip: !process.env.DATABASE_URL && 'DATABASE_URL não definida' }, () => {
  let ambiente: AmbienteDeTeste;
  let oficinaAId: string;
  let oficinaBId: string;
  let donoA: UsuarioDeTeste;
  let donoB: UsuarioDeTeste;
  let mecanicoA: UsuarioDeTeste;
  let superAdmin: UsuarioDeTeste;

  function requisitar(metodo: 'GET' | 'POST' | 'DELETE', url: string, usuario?: UsuarioDeTeste, corpo?: object) {
    return ambiente.app.inject({ method: metodo, url, cookies: usuario?.cookies ?? {}, ...(corpo ? { payload: corpo } : {}) });
  }

  async function criar(usuario: UsuarioDeTeste, dados: object): Promise<BloqueioNaResposta> {
    const resposta = await requisitar('POST', URL_DOS_BLOQUEIOS, usuario, dados);
    assert.equal(resposta.statusCode, 201, resposta.body);
    return resposta.json();
  }

  async function listar(usuario: UsuarioDeTeste, consulta = ''): Promise<BloqueioNaResposta[]> {
    const resposta = await requisitar('GET', `${URL_DOS_BLOQUEIOS}${consulta}`, usuario);
    assert.equal(resposta.statusCode, 200, resposta.body);
    return resposta.json();
  }

  before(async () => {
    ambiente = await criarAmbienteDeTeste();
    oficinaAId = await ambiente.criarOficina();
    oficinaBId = await ambiente.criarOficina();
    donoA = await ambiente.criarUsuarioLogado('dono', oficinaAId);
    donoB = await ambiente.criarUsuarioLogado('dono', oficinaBId);
    mecanicoA = await ambiente.criarUsuarioLogado('mecanico', oficinaAId);
    superAdmin = await ambiente.criarUsuarioLogado('super_admin', null);
  });

  after(async () => {
    await ambiente.encerrar();
  });

  describe('CRUD', () => {
    it('POST cria o bloqueio e responde 201 com todos os campos', async () => {
      const resposta = await requisitar('POST', URL_DOS_BLOQUEIOS, donoA, {
        dataInicio: '2030-12-20',
        horarioInicio: '15:00',
        dataFim: '2030-12-20',
        horarioFim: '18:00',
        motivo: ' Fecha mais cedo ',
      });

      assert.equal(resposta.statusCode, 201, resposta.body);
      const bloqueio = resposta.json();
      assert.deepEqual(Object.keys(bloqueio).sort(), ['dataFim', 'dataInicio', 'fim', 'horarioFim', 'horarioInicio', 'id', 'inicio', 'motivo']);
      assert.deepEqual(
        { ...bloqueio, id: undefined },
        {
          id: undefined,
          dataInicio: '2030-12-20',
          horarioInicio: '15:00',
          dataFim: '2030-12-20',
          horarioFim: '18:00',
          motivo: 'Fecha mais cedo',
          inicio: '2030-12-20T18:00:00.000Z',
          fim: '2030-12-20T21:00:00.000Z',
        },
      );
    });

    it('feriado só com dataInicio volta com horários null e vai até o fim do dia', async () => {
      const bloqueio = await criar(donoA, { dataInicio: '2030-12-25' });

      assert.deepEqual(
        { ...bloqueio, id: undefined },
        {
          id: undefined,
          dataInicio: '2030-12-25',
          horarioInicio: null,
          dataFim: '2030-12-25',
          horarioFim: null,
          motivo: null,
          inicio: '2030-12-25T03:00:00.000Z',
          fim: '2030-12-26T03:00:00.000Z',
        },
      );
    });

    it('bloqueios que se sobrepõem são aceitos', async () => {
      await criar(donoA, { dataInicio: '2030-11-10', horarioInicio: '08:00', horarioFim: '12:00' });
      await criar(donoA, { dataInicio: '2030-11-10', horarioInicio: '10:00', horarioFim: '14:00' });
      await criar(donoA, { dataInicio: '2030-11-10' });

      const doDia = (await listar(donoA)).filter((bloqueio) => bloqueio.dataInicio === '2030-11-10');
      assert.equal(doDia.length, 3);
    });

    it('DELETE exclui de verdade e responde 204; depois, 404', async () => {
      const bloqueio = await criar(donoA, { dataInicio: '2030-10-01' });

      const resposta = await requisitar('DELETE', `${URL_DOS_BLOQUEIOS}/${bloqueio.id}`, donoA);

      assert.equal(resposta.statusCode, 204);
      assert.equal(resposta.body, '');
      const noBanco = await ambiente.pool.query('SELECT 1 FROM bloqueio_agenda WHERE id = $1', [bloqueio.id]);
      assert.equal(noBanco.rowCount, 0);
      assert.equal((await requisitar('DELETE', `${URL_DOS_BLOQUEIOS}/${bloqueio.id}`, donoA)).statusCode, 404);
    });

    it('DELETE com id inexistente ou que não é UUID responde 404', async () => {
      for (const idInvalido of [randomUUID(), 'nao-e-uuid']) {
        const resposta = await requisitar('DELETE', `${URL_DOS_BLOQUEIOS}/${idInvalido}`, donoA);
        assert.equal(resposta.statusCode, 404, idInvalido);
        assert.deepEqual(resposta.json(), CORPO_NAO_ENCONTRADO);
      }
    });

    it('regra violada no core responde 400 com { mensagem } e nada é gravado', async () => {
      const antes = (await listar(donoA, '?todos=true')).length;
      const casos: [object, RegExp][] = [
        [{ dataInicio: '2020-01-01' }, /^Este período já terminou$/],
        [{ dataInicio: '2030-12-20', horarioInicio: '15:00', horarioFim: '14:00' }, /^O fim do bloqueio precisa ser depois do início$/],
        [{ dataInicio: '2030-02-30' }, /^Data inválida: "2030-02-30"/],
        [{ dataInicio: '2030-01-01', dataFim: '2031-01-03' }, /no máximo 366 dias/],
        [{ dataInicio: '2030-12-20', motivo: 'x'.repeat(101) }, /no máximo 100 caracteres/],
      ];
      for (const [corpo, mensagemEsperada] of casos) {
        const resposta = await requisitar('POST', URL_DOS_BLOQUEIOS, donoA, corpo);
        assert.equal(resposta.statusCode, 400, JSON.stringify(corpo));
        assert.match(resposta.json().mensagem, mensagemEsperada);
      }
      assert.equal((await listar(donoA, '?todos=true')).length, antes);
    });

    it('formato fora do esquema ou campo extra responde 400 (inclusive oficinaId, inicio e fim)', async () => {
      for (const corpo of [
        {},
        { dataInicio: '20/12/2030' },
        { dataInicio: '2030-12-20', horarioInicio: '9:00' },
        { dataInicio: '2030-12-20', horarioFim: '24:00' },
        { dataInicio: '2030-12-20', oficinaId: oficinaBId },
        { dataInicio: '2030-12-20', inicio: '2030-12-20T03:00:00.000Z' },
        { dataInicio: '2030-12-20', fim: '2030-12-21T03:00:00.000Z' },
        { dataInicio: '2030-12-20', motivo: 123 },
      ]) {
        const resposta = await requisitar('POST', URL_DOS_BLOQUEIOS, donoA, corpo);
        assert.equal(resposta.statusCode, 400, `${JSON.stringify(corpo)}: ${resposta.body}`);
        assert.equal(resposta.json().code, 'FST_ERR_VALIDATION');
      }
    });
  });

  describe('GET: atuais e futuros, ou todos', () => {
    it('sem ?todos, só os que ainda não terminaram; com ?todos=true, também os passados', async () => {
      const passado = await ambiente.pool.query<{ id: string }>(
        `INSERT INTO bloqueio_agenda (oficina_id, inicio, fim, motivo)
         VALUES ($1, '2020-03-01T03:00:00Z', '2020-03-02T03:00:00Z', 'Já passou') RETURNING id`,
        [oficinaAId],
      );
      const passadoId = passado.rows[0]!.id;

      const atuais = await listar(donoA);
      const todos = await listar(donoA, '?todos=true');

      assert.ok(!atuais.some((bloqueio) => bloqueio.id === passadoId), 'o passado não deveria aparecer sem ?todos');
      assert.equal(todos[0]!.id, passadoId, 'com ?todos o passado aparece primeiro (ordem por início)');
      assert.deepEqual(
        { dataInicio: todos[0]!.dataInicio, horarioInicio: todos[0]!.horarioInicio, dataFim: todos[0]!.dataFim, horarioFim: todos[0]!.horarioFim },
        { dataInicio: '2020-03-01', horarioInicio: null, dataFim: '2020-03-01', horarioFim: null },
      );
      assert.equal(todos.length, atuais.length + 1);
      const inicios = atuais.map((bloqueio) => bloqueio.inicio);
      assert.deepEqual(inicios, [...inicios].sort());
    });

    it('?todos com valor que não é booleano responde 400', async () => {
      assert.equal((await requisitar('GET', `${URL_DOS_BLOQUEIOS}?todos=talvez`, donoA)).statusCode, 400);
    });
  });

  describe('permissões', () => {
    it('mecânico lista, mas não cria nem exclui (403)', async () => {
      const bloqueio = await criar(donoA, { dataInicio: '2030-09-07' });

      assert.ok((await listar(mecanicoA)).some((item) => item.id === bloqueio.id));
      assert.equal((await requisitar('POST', URL_DOS_BLOQUEIOS, mecanicoA, { dataInicio: '2030-09-08' })).statusCode, 403);
      assert.equal((await requisitar('DELETE', `${URL_DOS_BLOQUEIOS}/${bloqueio.id}`, mecanicoA)).statusCode, 403);
      const noBanco = await ambiente.pool.query('SELECT 1 FROM bloqueio_agenda WHERE id = $1', [bloqueio.id]);
      assert.equal(noBanco.rowCount, 1);
    });

    it('super_admin recebe 403 e sem login 401, em todas as rotas', async () => {
      const id = randomUUID();
      for (const [usuario, statusEsperado] of [
        [superAdmin, 403],
        [undefined, 401],
      ] as const) {
        assert.equal((await requisitar('GET', URL_DOS_BLOQUEIOS, usuario)).statusCode, statusEsperado);
        assert.equal((await requisitar('POST', URL_DOS_BLOQUEIOS, usuario, { dataInicio: '2030-09-08' })).statusCode, statusEsperado);
        assert.equal((await requisitar('DELETE', `${URL_DOS_BLOQUEIOS}/${id}`, usuario)).statusCode, statusEsperado);
      }
    });
  });

  describe('isolamento entre oficinas', () => {
    it('a oficina B não lista nem exclui bloqueio da A (404 igual a inexistente)', async () => {
      const bloqueioDaA = await criar(donoA, { dataInicio: '2030-08-15', motivo: 'Só da A' });
      const bloqueioDaB = await criar(donoB, { dataInicio: '2030-08-16', motivo: 'Só da B' });

      const listaDaB = await listar(donoB, '?todos=true');
      assert.deepEqual(listaDaB.map((bloqueio) => bloqueio.id), [bloqueioDaB.id]);

      const resposta = await requisitar('DELETE', `${URL_DOS_BLOQUEIOS}/${bloqueioDaA.id}`, donoB);
      assert.equal(resposta.statusCode, 404);
      assert.deepEqual(resposta.json(), CORPO_NAO_ENCONTRADO);
      assert.ok((await listar(donoA)).some((bloqueio) => bloqueio.id === bloqueioDaA.id), 'o bloqueio da A deveria continuar');
    });
  });
});
