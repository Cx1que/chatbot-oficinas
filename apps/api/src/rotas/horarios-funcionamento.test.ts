import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { criarAmbienteDeTeste, type AmbienteDeTeste, type UsuarioDeTeste } from '../testes/ambiente-de-teste.ts';

const URL_DOS_HORARIOS = '/oficina/horarios-funcionamento';

interface FaixaNaResposta {
  abertura: string;
  fechamento: string;
}

interface SemanaNaResposta {
  dias: { diaSemana: number; faixas: FaixaNaResposta[] }[];
}

/** Semana com as faixas informadas por dia; os dias ausentes vêm fechados. */
function semanaCom(faixasPorDia: Partial<Record<number, FaixaNaResposta[]>>): SemanaNaResposta {
  return { dias: [0, 1, 2, 3, 4, 5, 6].map((diaSemana) => ({ diaSemana, faixas: faixasPorDia[diaSemana] ?? [] })) };
}

function faixa(abertura: string, fechamento: string): FaixaNaResposta {
  return { abertura, fechamento };
}

const SEMANA_FECHADA = semanaCom({});

// Segunda a sexta com almoço, sábado de manhã, domingo fechado.
const SEMANA_COM_ALMOCO = semanaCom({
  1: [faixa('08:00', '12:00'), faixa('13:00', '18:00')],
  2: [faixa('08:00', '12:00'), faixa('13:00', '18:00')],
  3: [faixa('08:00', '12:00'), faixa('13:00', '18:00')],
  4: [faixa('08:00', '12:00'), faixa('13:00', '18:00')],
  5: [faixa('08:00', '12:00'), faixa('13:00', '18:00')],
  6: [faixa('08:00', '12:00')],
});

// Teste de integração: precisa do Postgres com as migrações aplicadas.
describe('horário de funcionamento (#29)', { skip: !process.env.DATABASE_URL && 'DATABASE_URL não definida' }, () => {
  let ambiente: AmbienteDeTeste;
  let oficinaAId: string;
  let oficinaBId: string;
  let donoA: UsuarioDeTeste;
  let donoB: UsuarioDeTeste;
  let mecanicoA: UsuarioDeTeste;
  let superAdmin: UsuarioDeTeste;

  function requisitar(metodo: 'GET' | 'PUT', usuario?: UsuarioDeTeste, corpo?: object) {
    return ambiente.app.inject({ method: metodo, url: URL_DOS_HORARIOS, cookies: usuario?.cookies ?? {}, ...(corpo ? { payload: corpo } : {}) });
  }

  async function buscar(usuario: UsuarioDeTeste): Promise<SemanaNaResposta> {
    const resposta = await requisitar('GET', usuario);
    assert.equal(resposta.statusCode, 200, resposta.body);
    return resposta.json();
  }

  async function gravar(usuario: UsuarioDeTeste, semana: SemanaNaResposta): Promise<SemanaNaResposta> {
    const resposta = await requisitar('PUT', usuario, semana);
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

  describe('consulta e gravação', () => {
    it('oficina sem horário: GET devolve os 7 dias com faixas []', async () => {
      const oficinaSemHorarioId = await ambiente.criarOficina();
      const donoSemHorario = await ambiente.criarUsuarioLogado('dono', oficinaSemHorarioId);
      assert.deepEqual(await buscar(donoSemHorario), SEMANA_FECHADA);
    });

    it('PUT grava a semana (intervalo de almoço e dia fechado) e o GET devolve igual', async () => {
      const gravada = await gravar(donoA, SEMANA_COM_ALMOCO);

      assert.deepEqual(gravada, SEMANA_COM_ALMOCO);
      assert.deepEqual(await buscar(donoA), SEMANA_COM_ALMOCO);
      const linhas = await ambiente.pool.query('SELECT 1 FROM horario_funcionamento WHERE oficina_id = $1', [oficinaAId]);
      assert.equal(linhas.rowCount, 11, 'cada faixa é uma linha');
    });

    it('dias e faixas fora de ordem são aceitos e voltam ordenados', async () => {
      const semanaDesordenada = semanaCom({ 2: [faixa('14:00', '18:00'), faixa('07:30', '11:45')] });
      semanaDesordenada.dias.reverse();

      const gravada = await gravar(donoA, semanaDesordenada);

      assert.deepEqual(gravada, semanaCom({ 2: [faixa('07:30', '11:45'), faixa('14:00', '18:00')] }));
    });

    it('segundo PUT substitui tudo: as faixas antigas somem', async () => {
      await gravar(donoA, SEMANA_COM_ALMOCO);
      const semanaNova = semanaCom({ 3: [faixa('09:00', '17:00')] });

      assert.deepEqual(await gravar(donoA, semanaNova), semanaNova);
      assert.deepEqual(await buscar(donoA), semanaNova);
      const linhas = await ambiente.pool.query('SELECT dia_semana FROM horario_funcionamento WHERE oficina_id = $1', [oficinaAId]);
      assert.deepEqual(linhas.rows, [{ dia_semana: 3 }]);
    });

    it('PUT inválido responde 400 com a mensagem do core e não muda nada', async () => {
      await gravar(donoA, SEMANA_COM_ALMOCO);
      const casosInvalidos: [string, SemanaNaResposta, RegExp][] = [
        ['sobreposição', semanaCom({ 1: [faixa('08:00', '12:00'), faixa('11:00', '14:00')] }), /^Segunda-feira: as faixas 08:00–12:00 e 11:00–14:00 se sobrepõem$/],
        ['faixas encostadas', semanaCom({ 5: [faixa('08:00', '12:00'), faixa('12:00', '18:00')] }), /Sexta-feira: .*junte numa faixa só \(08:00–18:00\)/],
        ['abertura depois do fechamento', semanaCom({ 0: [faixa('18:00', '08:00')] }), /Domingo: na faixa 18:00–08:00, a abertura precisa ser antes do fechamento/],
        ['dia repetido', { dias: [...SEMANA_FECHADA.dias.slice(0, 6), { diaSemana: 2, faixas: [] }] }, /Terça-feira aparece mais de uma vez/],
      ];

      for (const [caso, semana, mensagemEsperada] of casosInvalidos) {
        const resposta = await requisitar('PUT', donoA, semana);
        assert.equal(resposta.statusCode, 400, caso);
        assert.match(resposta.json().mensagem, mensagemEsperada, caso);
      }
      assert.deepEqual(await buscar(donoA), SEMANA_COM_ALMOCO);
    });

    it('formato fora do esquema responde 400 e não muda nada', async () => {
      await gravar(donoA, SEMANA_COM_ALMOCO);
      const quatroFaixas = [faixa('06:00', '07:00'), faixa('08:00', '09:00'), faixa('10:00', '11:00'), faixa('12:00', '13:00')];
      const corposForaDoEsquema: [string, unknown][] = [
        ['6 dias', { dias: SEMANA_FECHADA.dias.slice(0, 6) }],
        ['8 dias', { dias: [...SEMANA_FECHADA.dias, { diaSemana: 0, faixas: [] }] }],
        ['diaSemana 7', { dias: [...SEMANA_FECHADA.dias.slice(0, 6), { diaSemana: 7, faixas: [] }] }],
        ['4 faixas', semanaCom({ 1: quatroFaixas })],
        ['"8:00"', semanaCom({ 1: [faixa('8:00', '12:00')] })],
        ['"24:00"', semanaCom({ 1: [faixa('08:00', '24:00')] })],
        ['"12:60"', semanaCom({ 1: [faixa('08:00', '12:60')] })],
        ['com segundos', semanaCom({ 1: [faixa('08:00:00', '12:00:00')] })],
        ['sem fechamento', semanaCom({ 1: [{ abertura: '08:00' } as FaixaNaResposta] })],
        ['sem dias', {}],
      ];

      for (const [caso, corpo] of corposForaDoEsquema) {
        const resposta = await requisitar('PUT', donoA, corpo as object);
        assert.equal(resposta.statusCode, 400, `${caso}: ${resposta.body}`);
      }
      assert.deepEqual(await buscar(donoA), SEMANA_COM_ALMOCO);
    });

    it('campo extra em qualquer nível responde 400 (inclusive oficinaId)', async () => {
      await gravar(donoA, SEMANA_COM_ALMOCO);
      const comCampoNaFaixa = semanaCom({ 1: [{ ...faixa('08:00', '12:00'), oficinaId: oficinaBId } as FaixaNaResposta] });
      const comCampoNoDia = { dias: SEMANA_FECHADA.dias.map((dia) => ({ ...dia, oficinaId: oficinaBId })) };

      for (const corpo of [{ ...SEMANA_FECHADA, oficinaId: oficinaBId }, comCampoNoDia, comCampoNaFaixa]) {
        const resposta = await requisitar('PUT', donoA, corpo);
        assert.equal(resposta.statusCode, 400, resposta.body);
        assert.match(resposta.json().message, /must NOT have additional properties/);
      }
      assert.deepEqual(await buscar(donoA), SEMANA_COM_ALMOCO);
    });
  });

  describe('permissões', () => {
    it('mecânico consulta, mas não altera (403)', async () => {
      await gravar(donoA, SEMANA_COM_ALMOCO);
      assert.deepEqual(await buscar(mecanicoA), SEMANA_COM_ALMOCO);

      const resposta = await requisitar('PUT', mecanicoA, SEMANA_FECHADA);
      assert.equal(resposta.statusCode, 403);
      assert.deepEqual(resposta.json(), { mensagem: 'Sem permissão' });
      assert.deepEqual(await buscar(donoA), SEMANA_COM_ALMOCO);
    });

    it('super_admin recebe 403 nas duas rotas', async () => {
      assert.equal((await requisitar('GET', superAdmin)).statusCode, 403);
      assert.equal((await requisitar('PUT', superAdmin, SEMANA_FECHADA)).statusCode, 403);
    });

    it('sem login recebe 401 nas duas rotas', async () => {
      assert.equal((await requisitar('GET')).statusCode, 401);
      assert.equal((await requisitar('PUT', undefined, SEMANA_FECHADA)).statusCode, 401);
    });
  });

  describe('isolamento entre oficinas', () => {
    it('o PUT da oficina B não apaga nem altera os horários da A, e o GET da B não mostra os da A', async () => {
      await gravar(donoA, SEMANA_COM_ALMOCO);
      assert.deepEqual(await buscar(donoB), SEMANA_FECHADA, 'o GET da B não mostra os horários da A');

      const semanaDaB = semanaCom({ 0: [faixa('10:00', '14:00')] });
      await gravar(donoB, semanaDaB);

      assert.deepEqual(await buscar(donoA), SEMANA_COM_ALMOCO);
      assert.deepEqual(await buscar(donoB), semanaDaB);
    });
  });
});
