import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { criarPoolDeConexoes, type PoolDeConexoes } from '@oficinabot/banco';
import { ErroDeValidacao } from '../erros.ts';
import { criarBloqueio, excluirBloqueio, listarBloqueios, listarBloqueiosNoPeriodo, type BloqueioDaAgenda, type DadosDoNovoBloqueio } from './bloqueios.ts';

const AGORA = new Date('2026-12-12T12:00:00.000Z');

/** Só o que o dono vê e os instantes, sem o id. */
function resumo(bloqueio: BloqueioDaAgenda) {
  return {
    dataInicio: bloqueio.dataInicio,
    horarioInicio: bloqueio.horarioInicio,
    dataFim: bloqueio.dataFim,
    horarioFim: bloqueio.horarioFim,
    inicio: bloqueio.inicio.toISOString(),
    fim: bloqueio.fim.toISOString(),
  };
}

// Teste de integração: precisa do Postgres com as migrações aplicadas.
describe('bloqueios da agenda (#32)', { skip: !process.env.DATABASE_URL && 'DATABASE_URL não definida' }, () => {
  let pool: PoolDeConexoes;
  const oficinasCriadas: string[] = [];

  async function criarOficina(fusoHorario = 'America/Sao_Paulo'): Promise<string> {
    const resultado = await pool.query<{ id: string }>(
      `INSERT INTO oficina (nome, nichos, fuso_horario) VALUES ('Bloqueios (core)', '{mecanica}', $1) RETURNING id`,
      [fusoHorario],
    );
    oficinasCriadas.push(resultado.rows[0]!.id);
    return resultado.rows[0]!.id;
  }

  async function esperarErro(oficinaId: string, dados: DadosDoNovoBloqueio, mensagemEsperada: RegExp): Promise<void> {
    await assert.rejects(criarBloqueio(pool, oficinaId, dados, AGORA), (erro: unknown) => {
      assert.ok(erro instanceof ErroDeValidacao, `esperava ErroDeValidacao para ${JSON.stringify(dados)}, veio ${String(erro)}`);
      assert.match(erro.message, mensagemEsperada);
      return true;
    });
  }

  before(() => {
    pool = criarPoolDeConexoes(process.env.DATABASE_URL!);
  });

  after(async () => {
    await pool.query('DELETE FROM bloqueio_agenda WHERE oficina_id = ANY($1)', [oficinasCriadas]);
    await pool.query('DELETE FROM oficina WHERE id = ANY($1)', [oficinasCriadas]);
    await pool.end();
  });

  describe('criação: conversão para instantes e volta', () => {
    let oficinaId: string;

    before(async () => {
      oficinaId = await criarOficina();
    });

    it('feriado de um dia inteiro em São Paulo: 25/12 03:00Z até 26/12 03:00Z, e volta com horários null', async () => {
      const bloqueio = await criarBloqueio(pool, oficinaId, { dataInicio: '2026-12-25', motivo: 'Natal' }, AGORA);

      assert.deepEqual(resumo(bloqueio), {
        dataInicio: '2026-12-25',
        horarioInicio: null,
        dataFim: '2026-12-25',
        horarioFim: null,
        inicio: '2026-12-25T03:00:00.000Z',
        fim: '2026-12-26T03:00:00.000Z',
      });
      assert.equal(bloqueio.motivo, 'Natal');
    });

    it('o mesmo feriado em Manaus começa às 04:00Z', async () => {
      const oficinaDeManausId = await criarOficina('America/Manaus');
      const bloqueio = await criarBloqueio(pool, oficinaDeManausId, { dataInicio: '2026-12-25' }, AGORA);

      assert.deepEqual(resumo(bloqueio), {
        dataInicio: '2026-12-25',
        horarioInicio: null,
        dataFim: '2026-12-25',
        horarioFim: null,
        inicio: '2026-12-25T04:00:00.000Z',
        fim: '2026-12-26T04:00:00.000Z',
      });
    });

    it('vários dias: 26/12 a 02/01', async () => {
      const bloqueio = await criarBloqueio(pool, oficinaId, { dataInicio: '2026-12-26', dataFim: '2027-01-02', motivo: 'Férias coletivas' }, AGORA);

      assert.deepEqual(resumo(bloqueio), {
        dataInicio: '2026-12-26',
        horarioInicio: null,
        dataFim: '2027-01-02',
        horarioFim: null,
        inicio: '2026-12-26T03:00:00.000Z',
        fim: '2027-01-03T03:00:00.000Z',
      });
    });

    it('"a partir das 15:00": até o fim do dia', async () => {
      const bloqueio = await criarBloqueio(pool, oficinaId, { dataInicio: '2026-12-20', horarioInicio: '15:00' }, AGORA);

      assert.deepEqual(resumo(bloqueio), {
        dataInicio: '2026-12-20',
        horarioInicio: '15:00',
        dataFim: '2026-12-20',
        horarioFim: null,
        inicio: '2026-12-20T18:00:00.000Z',
        fim: '2026-12-21T03:00:00.000Z',
      });
    });

    it('"das 09:00 às 11:00"', async () => {
      const bloqueio = await criarBloqueio(pool, oficinaId, { dataInicio: '2026-12-21', horarioInicio: '09:00', horarioFim: '11:00' }, AGORA);

      assert.deepEqual(resumo(bloqueio), {
        dataInicio: '2026-12-21',
        horarioInicio: '09:00',
        dataFim: '2026-12-21',
        horarioFim: '11:00',
        inicio: '2026-12-21T12:00:00.000Z',
        fim: '2026-12-21T14:00:00.000Z',
      });
    });

    it('só horarioFim: "até as 10:00"', async () => {
      const bloqueio = await criarBloqueio(pool, oficinaId, { dataInicio: '2026-12-22', horarioFim: '10:00' }, AGORA);

      assert.deepEqual(resumo(bloqueio), {
        dataInicio: '2026-12-22',
        horarioInicio: null,
        dataFim: '2026-12-22',
        horarioFim: '10:00',
        inicio: '2026-12-22T03:00:00.000Z',
        fim: '2026-12-22T13:00:00.000Z',
      });
    });

    it('motivo com espaços em volta é aparado; vazio vira null', async () => {
      assert.equal((await criarBloqueio(pool, oficinaId, { dataInicio: '2026-12-23', motivo: '  Folga  ' }, AGORA)).motivo, 'Folga');
      assert.equal((await criarBloqueio(pool, oficinaId, { dataInicio: '2026-12-23', motivo: '   ' }, AGORA)).motivo, null);
      assert.equal((await criarBloqueio(pool, oficinaId, { dataInicio: '2026-12-23', motivo: 'x'.repeat(100) }, AGORA)).motivo?.length, 100);
    });

    it('início no passado com fim no futuro é aceito', async () => {
      const bloqueio = await criarBloqueio(pool, oficinaId, { dataInicio: '2026-12-10', dataFim: '2026-12-13' }, AGORA);
      assert.equal(bloqueio.inicio.toISOString(), '2026-12-10T03:00:00.000Z');
    });

    it('duração de até 366 dias', async () => {
      const bloqueio = await criarBloqueio(pool, oficinaId, { dataInicio: '2027-01-01', dataFim: '2028-01-01' }, AGORA);
      assert.equal(bloqueio.fim.getTime() - bloqueio.inicio.getTime(), 366 * 24 * 60 * 60 * 1000);
    });
  });

  describe('criação: regras', () => {
    let oficinaId: string;

    before(async () => {
      oficinaId = await criarOficina();
    });

    it('recusa fim antes do início ou igual a ele', async () => {
      await esperarErro(oficinaId, { dataInicio: '2026-12-20', horarioInicio: '15:00', horarioFim: '14:00' }, /^O fim do bloqueio precisa ser depois do início$/);
      await esperarErro(oficinaId, { dataInicio: '2026-12-20', horarioInicio: '15:00', horarioFim: '15:00' }, /^O fim do bloqueio precisa ser depois do início$/);
      await esperarErro(oficinaId, { dataInicio: '2026-12-20', dataFim: '2026-12-19' }, /^O fim do bloqueio precisa ser depois do início$/);
    });

    it('recusa período que já terminou', async () => {
      await esperarErro(oficinaId, { dataInicio: '2026-12-10' }, /^Este período já terminou$/);
      await esperarErro(oficinaId, { dataInicio: '2026-12-12', horarioFim: '09:00' }, /^Este período já terminou$/); // 09:00 em SP = 12:00Z = agora
    });

    it('recusa mais de 366 dias', async () => {
      await esperarErro(oficinaId, { dataInicio: '2027-01-01', dataFim: '2028-01-02' }, /^O bloqueio pode durar no máximo 366 dias$/);
    });

    it('recusa motivo com mais de 100 caracteres', async () => {
      await esperarErro(oficinaId, { dataInicio: '2026-12-20', motivo: 'x'.repeat(101) }, /^O motivo pode ter no máximo 100 caracteres$/);
    });

    it('recusa data ou horário inválidos', async () => {
      await esperarErro(oficinaId, { dataInicio: '2026-02-30' }, /^Data inválida: "2026-02-30"/);
      await esperarErro(oficinaId, { dataInicio: '2026-12-20', dataFim: '2026-02-30' }, /^Data inválida: "2026-02-30"/);
      await esperarErro(oficinaId, { dataInicio: '20/12/2026' }, /^Data inválida/);
      await esperarErro(oficinaId, { dataInicio: '2026-12-20', horarioInicio: '25:00' }, /^Horário inválido: "25:00"/);
      await esperarErro(oficinaId, { dataInicio: '2026-12-20', horarioFim: '9:00' }, /^Horário inválido: "9:00"/);
    });

    it('nada é gravado quando uma regra recusa', async () => {
      const linhas = await pool.query('SELECT 1 FROM bloqueio_agenda WHERE oficina_id = $1', [oficinaId]);
      assert.equal(linhas.rowCount, 0);
    });
  });

  describe('listagem', () => {
    let oficinaId: string;
    let passadoId: string;

    before(async () => {
      oficinaId = await criarOficina();
      // Criado quando ainda era futuro; agora (AGORA) já terminou.
      passadoId = (await criarBloqueio(pool, oficinaId, { dataInicio: '2026-12-05' }, new Date('2026-12-01T00:00:00Z'))).id;
      await criarBloqueio(pool, oficinaId, { dataInicio: '2026-12-31' }, AGORA);
      await criarBloqueio(pool, oficinaId, { dataInicio: '2026-12-20', horarioInicio: '15:00' }, AGORA);
      await criarBloqueio(pool, oficinaId, { dataInicio: '2026-12-20', horarioInicio: '08:00', horarioFim: '09:00' }, AGORA);
      await criarBloqueio(pool, oficinaId, { dataInicio: '2026-12-11', dataFim: '2026-12-12', horarioFim: '18:00' }, AGORA); // em andamento
    });

    it('por padrão, só os que ainda não terminaram, ordenados pelo início', async () => {
      const bloqueios = await listarBloqueios(pool, oficinaId, { agora: AGORA });

      assert.deepEqual(
        bloqueios.map((bloqueio) => `${bloqueio.dataInicio} ${bloqueio.horarioInicio ?? ''}`.trim()),
        ['2026-12-11', '2026-12-20 08:00', '2026-12-20 15:00', '2026-12-31'],
      );
    });

    it('com incluirPassados, inclui os que já terminaram', async () => {
      const bloqueios = await listarBloqueios(pool, oficinaId, { agora: AGORA, incluirPassados: true });

      assert.equal(bloqueios.length, 5);
      assert.equal(bloqueios[0]!.id, passadoId);
    });

    it('excluirBloqueio apaga de verdade; id inexistente, inválido ou de outra oficina devolve false', async () => {
      const outraOficinaId = await criarOficina();
      const bloqueioDaOutra = await criarBloqueio(pool, outraOficinaId, { dataInicio: '2026-12-24' }, AGORA);

      assert.equal(await excluirBloqueio(pool, oficinaId, bloqueioDaOutra.id), false);
      assert.equal(await excluirBloqueio(pool, oficinaId, 'nao-e-uuid'), false);
      assert.equal(await excluirBloqueio(pool, outraOficinaId, bloqueioDaOutra.id), true);
      assert.equal(await excluirBloqueio(pool, outraOficinaId, bloqueioDaOutra.id), false);
      const linhas = await pool.query('SELECT 1 FROM bloqueio_agenda WHERE id = $1', [bloqueioDaOutra.id]);
      assert.equal(linhas.rowCount, 0);
    });
  });

  describe('listarBloqueiosNoPeriodo', () => {
    it('devolve os que se cruzam com o período; o que só encosta não entra', async () => {
      const oficinaId = await criarOficina();
      // Período: 10/03/2027 das 09:00 às 15:00 em São Paulo (12:00Z a 18:00Z).
      const periodoInicio = new Date('2027-03-10T12:00:00Z');
      const periodoFim = new Date('2027-03-10T18:00:00Z');
      const criarNoDia = (motivo: string, horarioInicio?: string, horarioFim?: string) =>
        criarBloqueio(pool, oficinaId, { dataInicio: '2027-03-10', horarioInicio, horarioFim, motivo }, AGORA);

      await criarNoDia('dentro', '10:00', '11:00');
      await criarNoDia('cruza o começo', '08:00', '10:00');
      await criarNoDia('cruza o fim', '14:00', '16:00');
      await criarNoDia('engloba');
      await criarNoDia('encosta no começo', '06:00', '09:00');
      await criarNoDia('encosta no fim', '15:00', '17:00');
      await criarBloqueio(pool, oficinaId, { dataInicio: '2027-03-11', motivo: 'outro dia' }, AGORA);

      const bloqueios = await listarBloqueiosNoPeriodo(pool, oficinaId, periodoInicio, periodoFim);

      assert.deepEqual(bloqueios.map((bloqueio) => bloqueio.motivo), ['engloba', 'cruza o começo', 'dentro', 'cruza o fim']);
    });
  });

  describe('fuso horário', () => {
    it('mudar o fuso da oficina não altera inicio e fim gravados, só a representação local', async () => {
      const oficinaId = await criarOficina();
      const criado = await criarBloqueio(pool, oficinaId, { dataInicio: '2026-12-21', horarioInicio: '09:00', horarioFim: '11:00' }, AGORA);

      await pool.query(`UPDATE oficina SET fuso_horario = 'America/Manaus' WHERE id = $1`, [oficinaId]);
      const [depoisDeMudarOFuso] = await listarBloqueios(pool, oficinaId, { agora: AGORA });

      assert.deepEqual(resumo(depoisDeMudarOFuso!), {
        dataInicio: '2026-12-21',
        horarioInicio: '08:00',
        dataFim: '2026-12-21',
        horarioFim: '10:00',
        inicio: criado.inicio.toISOString(),
        fim: criado.fim.toISOString(),
      });
    });
  });
});
