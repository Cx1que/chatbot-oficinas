import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as esperar } from 'node:timers/promises';
import { criarPoolDeConexoes, type PoolDeConexoes } from '@oficinabot/banco';
import { ErroDeValidacao } from '../erros.ts';
import {
  buscarHorariosDeFuncionamento,
  nomeDoDiaDaSemana,
  substituirHorariosDeFuncionamento,
  validarSemanaDeFuncionamento,
  type FaixaDeHorario,
  type SemanaDeFuncionamento,
} from './horarios-funcionamento.ts';

/** Semana com as faixas informadas por dia; os dias ausentes vêm fechados. */
function semanaCom(faixasPorDia: Partial<Record<number, FaixaDeHorario[]>>): SemanaDeFuncionamento {
  return { dias: [0, 1, 2, 3, 4, 5, 6].map((diaSemana) => ({ diaSemana, faixas: faixasPorDia[diaSemana] ?? [] })) };
}

function faixa(abertura: string, fechamento: string): FaixaDeHorario {
  return { abertura, fechamento };
}

function esperarErro(semana: unknown, trechoDaMensagem: RegExp): void {
  assert.throws(
    () => validarSemanaDeFuncionamento(semana as SemanaDeFuncionamento),
    (erro: unknown) => {
      assert.ok(erro instanceof ErroDeValidacao, `esperava ErroDeValidacao, veio ${String(erro)}`);
      assert.match(erro.message, trechoDaMensagem);
      return true;
    },
  );
}

/** Segunda-feira com as faixas informadas. */
function segundaCom(...faixas: FaixaDeHorario[]): SemanaDeFuncionamento {
  return semanaCom({ 1: faixas });
}

describe('nomes dos dias da semana', () => {
  it('0 é domingo e 6 é sábado', () => {
    assert.deepEqual(
      [0, 1, 2, 3, 4, 5, 6].map(nomeDoDiaDaSemana),
      ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'],
    );
  });

  it('fora de 0 a 6 lança erro', () => {
    for (const diaInvalido of [-1, 7, 1.5]) {
      assert.throws(() => nomeDoDiaDaSemana(diaInvalido), RangeError);
    }
  });
});

describe('regras da semana de funcionamento', () => {
  it('aceita a semana válida, com intervalo de almoço e dia fechado', () => {
    const semana = semanaCom({ 1: [faixa('08:00', '12:00'), faixa('13:00', '18:00')], 6: [faixa('08:00', '12:00')] });
    assert.deepEqual(validarSemanaDeFuncionamento(semana), semana);
  });

  it('exatamente 7 dias', () => {
    const semanaCompleta = semanaCom({});
    esperarErro({ dias: semanaCompleta.dias.slice(0, 6) }, /precisa ter os 7 dias.*vieram 6/);
    esperarErro({ dias: [...semanaCompleta.dias, { diaSemana: 3, faixas: [] }] }, /vieram 8/);
    esperarErro({}, /precisa ter os 7 dias/);
  });

  it('cada dia de 0 a 6 aparece uma vez', () => {
    const diaRepetido = semanaCom({});
    diaRepetido.dias[6] = { diaSemana: 1, faixas: [] };
    esperarErro(diaRepetido, /Segunda-feira aparece mais de uma vez/);

    const diaSete = semanaCom({});
    diaSete.dias[0] = { diaSemana: 7, faixas: [] };
    esperarErro(diaSete, /diaSemana precisa ser um inteiro de 0 \(domingo\) a 6 \(sábado\); veio 7/);
  });

  it('os dias podem vir fora de ordem e voltam de 0 a 6', () => {
    const semana = semanaCom({ 2: [faixa('09:00', '17:00')] });
    const semanaValidada = validarSemanaDeFuncionamento({ dias: [...semana.dias].reverse() });
    assert.deepEqual(semanaValidada, semana);
  });

  it('até 3 faixas por dia', () => {
    const tresFaixas = [faixa('06:00', '08:00'), faixa('09:00', '12:00'), faixa('13:00', '18:00')];
    assert.equal(validarSemanaDeFuncionamento(segundaCom(...tresFaixas)).dias[1]!.faixas.length, 3);
    esperarErro(segundaCom(...tresFaixas, faixa('19:00', '21:00')), /Segunda-feira: no máximo 3 faixas por dia; vieram 4/);
  });

  it('horário no formato HH:MM, de 00:00 a 23:59', () => {
    esperarErro(segundaCom(faixa('8:00', '12:00')), /Segunda-feira: horário "8:00" inválido; use HH:MM/);
    esperarErro(segundaCom(faixa('08:00', '24:00')), /horário "24:00" inválido/);
    esperarErro(segundaCom(faixa('08:00', '12:60')), /horário "12:60" inválido/);
    esperarErro(segundaCom(faixa('08:00:00', '12:00')), /horário "08:00:00" inválido/);
    assert.deepEqual(validarSemanaDeFuncionamento(segundaCom(faixa('00:00', '23:59'))).dias[1]!.faixas, [faixa('00:00', '23:59')]);
  });

  it('abertura antes do fechamento (sem faixa que passa da meia-noite)', () => {
    esperarErro(segundaCom(faixa('08:00', '08:00')), /Segunda-feira: na faixa 08:00–08:00, a abertura precisa ser antes do fechamento/);
    esperarErro(segundaCom(faixa('22:00', '02:00')), /na faixa 22:00–02:00, a abertura precisa ser antes do fechamento \(faixa que passa da meia-noite/);
  });

  it('faixas do mesmo dia não se sobrepõem', () => {
    esperarErro(segundaCom(faixa('08:00', '12:00'), faixa('11:00', '14:00')), /^Segunda-feira: as faixas 08:00–12:00 e 11:00–14:00 se sobrepõem$/);
    esperarErro(segundaCom(faixa('08:00', '18:00'), faixa('10:00', '11:00')), /08:00–18:00 e 10:00–11:00 se sobrepõem/);
  });

  it('faixas do mesmo dia não se encostam: junte numa faixa só', () => {
    esperarErro(
      semanaCom({ 3: [faixa('08:00', '12:00'), faixa('12:00', '18:00')] }),
      /^Quarta-feira: as faixas 08:00–12:00 e 12:00–18:00 se encostam; junte numa faixa só \(08:00–18:00\)$/,
    );
  });

  it('faixas fora de ordem são aceitas e voltam ordenadas por abertura', () => {
    const semanaValidada = validarSemanaDeFuncionamento(segundaCom(faixa('13:00', '18:00'), faixa('08:00', '12:00')));
    assert.deepEqual(semanaValidada.dias[1]!.faixas, [faixa('08:00', '12:00'), faixa('13:00', '18:00')]);
  });

  it('a mesma faixa em dias diferentes não é sobreposição', () => {
    const semana = semanaCom({ 1: [faixa('08:00', '18:00')], 2: [faixa('08:00', '18:00')] });
    assert.deepEqual(validarSemanaDeFuncionamento(semana), semana);
  });
});

// Teste de integração: precisa do Postgres com as migrações aplicadas.
describe('gravação dos horários de funcionamento (#29)', { skip: !process.env.DATABASE_URL && 'DATABASE_URL não definida' }, () => {
  let pool: PoolDeConexoes;
  let oficinaId: string;

  before(async () => {
    pool = criarPoolDeConexoes(process.env.DATABASE_URL!);
    const oficina = await pool.query<{ id: string }>(`INSERT INTO oficina (nome, nichos) VALUES ('Horários (core)', '{mecanica}') RETURNING id`);
    oficinaId = oficina.rows[0]!.id;
  });

  /** Espera até haver a quantidade de consultas da gravação de horários esperando por trava. */
  async function esperarConsultasBloqueadas(quantidadeEsperada: number): Promise<void> {
    const limite = Date.now() + 5000;
    while (Date.now() < limite) {
      const resultado = await pool.query<{ quantidade: number }>(
        `SELECT count(*)::int AS quantidade FROM pg_stat_activity
         WHERE wait_event_type = 'Lock'
           AND (query LIKE 'DELETE FROM horario_funcionamento%' OR query LIKE 'SELECT id FROM oficina WHERE id = $1 FOR UPDATE%')`,
      );
      if (resultado.rows[0]!.quantidade >= quantidadeEsperada) {
        return;
      }
      await esperar(10);
    }
    assert.fail(`as ${quantidadeEsperada} gravações não ficaram esperando pela trava`);
  }

  after(async () => {
    await pool.query('DELETE FROM horario_funcionamento WHERE oficina_id = $1', [oficinaId]);
    await pool.query('DELETE FROM oficina WHERE id = $1', [oficinaId]);
    await pool.end();
  });

  it('grava, devolve a semana relida e as faixas fora de ordem voltam ordenadas', async () => {
    const semana = semanaCom({ 1: [faixa('13:00', '18:00'), faixa('08:00', '12:00')], 5: [faixa('08:00', '17:30')] });

    const gravada = await substituirHorariosDeFuncionamento(pool, oficinaId, semana);

    const esperada = semanaCom({ 1: [faixa('08:00', '12:00'), faixa('13:00', '18:00')], 5: [faixa('08:00', '17:30')] });
    assert.deepEqual(gravada, esperada);
    assert.deepEqual(await buscarHorariosDeFuncionamento(pool, oficinaId), esperada);
  });

  it('falha do banco no meio da transação não deixa a semana pela metade', async () => {
    const semanaAnterior = semanaCom({ 2: [faixa('07:00', '11:00'), faixa('12:00', '16:00')] });
    await substituirHorariosDeFuncionamento(pool, oficinaId, semanaAnterior);

    // Pool próprio cujas conexões falham no INSERT das faixas, depois do DELETE já ter rodado.
    const poolQueFalhaNoInsert = criarPoolDeConexoes(process.env.DATABASE_URL!);
    const comandosExecutados: string[] = [];
    poolQueFalhaNoInsert.on('connect', (conexao) => {
      const consultarDeVerdade = conexao.query.bind(conexao) as (...argumentos: unknown[]) => Promise<unknown>;
      conexao.query = ((textoDaConsulta: unknown, ...demaisArgumentos: unknown[]) => {
        const comando = String(textoDaConsulta).trim().split(/\s+/).slice(0, 3).join(' ');
        comandosExecutados.push(comando);
        if (comando.startsWith('INSERT INTO horario_funcionamento')) {
          return Promise.reject(new Error('falha simulada do banco'));
        }
        return consultarDeVerdade(textoDaConsulta, ...demaisArgumentos);
      }) as typeof conexao.query;
    });

    try {
      await assert.rejects(
        substituirHorariosDeFuncionamento(poolQueFalhaNoInsert, oficinaId, semanaCom({ 4: [faixa('09:00', '10:00')] })),
        /falha simulada do banco/,
      );
    } finally {
      await poolQueFalhaNoInsert.end();
    }

    assert.ok(comandosExecutados.includes('DELETE FROM horario_funcionamento'), 'o DELETE deveria ter rodado antes da falha');
    assert.ok(comandosExecutados.includes('ROLLBACK'), 'a transação deveria ter sido desfeita');
    assert.deepEqual(await buscarHorariosDeFuncionamento(pool, oficinaId), semanaAnterior);
  });

  it('semana inválida não grava nada', async () => {
    const semanaAnterior = semanaCom({ 0: [faixa('08:00', '12:00')] });
    await substituirHorariosDeFuncionamento(pool, oficinaId, semanaAnterior);

    await assert.rejects(
      substituirHorariosDeFuncionamento(pool, oficinaId, semanaCom({ 1: [faixa('08:00', '12:00'), faixa('12:00', '13:00')] })),
      ErroDeValidacao,
    );
    assert.deepEqual(await buscarHorariosDeFuncionamento(pool, oficinaId), semanaAnterior);
  });

  it('dois PUTs simultâneos: fica uma das semanas inteira, sem misturar faixas', async () => {
    const semanaUm = semanaCom({ 1: [faixa('08:00', '12:00')], 3: [faixa('08:00', '12:00')] });
    const semanaDois = semanaCom({ 2: [faixa('14:00', '18:00')], 4: [faixa('14:00', '18:00')] });
    await substituirHorariosDeFuncionamento(pool, oficinaId, semanaCom({ 0: [faixa('08:00', '12:00')] }));

    // Para os dois PUTs rodarem de fato ao mesmo tempo, outra transação segura a faixa atual
    // até os dois estarem esperando no banco. Sem a trava da oficina, os dois DELETEs esperariam
    // por essa faixa e o segundo não veria as faixas gravadas pelo primeiro: a semana misturaria.
    const conexaoQueSeguraAFaixa = await pool.connect();
    let gravacoesSimultaneas: Promise<unknown> | undefined;
    try {
      await conexaoQueSeguraAFaixa.query('BEGIN');
      await conexaoQueSeguraAFaixa.query('SELECT id FROM horario_funcionamento WHERE oficina_id = $1 FOR UPDATE', [oficinaId]);

      gravacoesSimultaneas = Promise.all([
        substituirHorariosDeFuncionamento(pool, oficinaId, semanaUm),
        substituirHorariosDeFuncionamento(pool, oficinaId, semanaDois),
      ]);
      await esperarConsultasBloqueadas(2);
    } finally {
      await conexaoQueSeguraAFaixa.query('COMMIT');
      conexaoQueSeguraAFaixa.release();
    }
    await gravacoesSimultaneas;

    const semanaFinal = await buscarHorariosDeFuncionamento(pool, oficinaId);
    assert.ok(
      [semanaUm, semanaDois].some((semana) => JSON.stringify(semana) === JSON.stringify(semanaFinal)),
      `semana misturada: ${JSON.stringify(semanaFinal)}`,
    );
  });

  it('semana toda fechada apaga todas as faixas', async () => {
    await substituirHorariosDeFuncionamento(pool, oficinaId, semanaCom({ 1: [faixa('08:00', '18:00')] }));
    assert.deepEqual(await substituirHorariosDeFuncionamento(pool, oficinaId, semanaCom({})), semanaCom({}));
    const linhas = await pool.query('SELECT 1 FROM horario_funcionamento WHERE oficina_id = $1', [oficinaId]);
    assert.equal(linhas.rowCount, 0);
  });
});
