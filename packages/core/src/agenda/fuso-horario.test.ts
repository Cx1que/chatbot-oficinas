import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ErroDeValidacao } from '../erros.ts';
import { FUSOS_HORARIOS_DO_BRASIL } from '../oficina/dados-da-oficina.ts';
import { dataEHorarioNoFusoDaOficina, instanteNoFusoDaOficina } from './fuso-horario.ts';

function instante(textoIso: string): Date {
  return new Date(textoIso);
}

describe('instanteNoFusoDaOficina (#89)', () => {
  it('14/12/2026 às 08:00 em vários fusos do Brasil', () => {
    assert.equal(instanteNoFusoDaOficina('2026-12-14', '08:00', 'America/Sao_Paulo').toISOString(), '2026-12-14T11:00:00.000Z');
    assert.equal(instanteNoFusoDaOficina('2026-12-14', '08:00', 'America/Manaus').toISOString(), '2026-12-14T12:00:00.000Z');
    assert.equal(instanteNoFusoDaOficina('2026-12-14', '08:00', 'America/Rio_Branco').toISOString(), '2026-12-14T13:00:00.000Z');
    assert.equal(instanteNoFusoDaOficina('2026-12-14', '08:00', 'America/Noronha').toISOString(), '2026-12-14T10:00:00.000Z');
  });

  it('virada de dia: 23:30 em Rio Branco já é o dia seguinte em UTC', () => {
    assert.equal(instanteNoFusoDaOficina('2026-12-14', '23:30', 'America/Rio_Branco').toISOString(), '2026-12-15T04:30:00.000Z');
    assert.equal(instanteNoFusoDaOficina('2026-12-31', '22:00', 'America/Sao_Paulo').toISOString(), '2027-01-01T01:00:00.000Z');
    assert.equal(instanteNoFusoDaOficina('2026-12-14', '00:00', 'America/Sao_Paulo').toISOString(), '2026-12-14T03:00:00.000Z');
  });

  it('recusa data ou horário inválidos', () => {
    const casosInvalidos: [string, string, RegExp][] = [
      ['2026-02-30', '08:00', /^Data inválida: "2026-02-30"/],
      ['2026-13-01', '08:00', /^Data inválida/],
      ['14/12/2026', '08:00', /^Data inválida: "14\/12\/2026"/],
      ['2026-12-14', '8:00', /^Horário inválido: "8:00"; use HH:MM/],
      ['2026-12-14', '24:00', /^Horário inválido: "24:00"/],
      ['2026-12-14', '08:00:00', /^Horário inválido/],
    ];
    for (const [data, horario, mensagemEsperada] of casosInvalidos) {
      assert.throws(
        () => instanteNoFusoDaOficina(data, horario, 'America/Sao_Paulo'),
        (erro: unknown) => {
          assert.ok(erro instanceof ErroDeValidacao, `esperava ErroDeValidacao para ${data} ${horario}`);
          assert.match(erro.message, mensagemEsperada);
          return true;
        },
      );
    }
    assert.equal(instanteNoFusoDaOficina('2028-02-29', '08:00', 'America/Sao_Paulo').toISOString(), '2028-02-29T11:00:00.000Z', '2028 é bissexto');
  });

  it('fuso que o Intl não conhece lança RangeError', () => {
    assert.throws(() => instanteNoFusoDaOficina('2026-12-14', '08:00', 'America/Nao_Existe'), RangeError);
  });
});

describe('dataEHorarioNoFusoDaOficina (#89)', () => {
  it('o inverso dos casos de 14/12/2026 às 08:00, com o dia da semana (segunda-feira)', () => {
    const esperado = { data: '2026-12-14', horario: '08:00', diaSemana: 1 };
    assert.deepEqual(dataEHorarioNoFusoDaOficina(instante('2026-12-14T11:00:00Z'), 'America/Sao_Paulo'), esperado);
    assert.deepEqual(dataEHorarioNoFusoDaOficina(instante('2026-12-14T12:00:00Z'), 'America/Manaus'), esperado);
    assert.deepEqual(dataEHorarioNoFusoDaOficina(instante('2026-12-14T13:00:00Z'), 'America/Rio_Branco'), esperado);
    assert.deepEqual(dataEHorarioNoFusoDaOficina(instante('2026-12-14T10:00:00Z'), 'America/Noronha'), esperado);
  });

  it('virada de dia: 15/12 às 02:00 UTC ainda é segunda-feira, 14, às 23:00 em São Paulo', () => {
    assert.deepEqual(dataEHorarioNoFusoDaOficina(instante('2026-12-15T02:00:00Z'), 'America/Sao_Paulo'), {
      data: '2026-12-14',
      horario: '23:00',
      diaSemana: 1,
    });
    assert.deepEqual(dataEHorarioNoFusoDaOficina(instante('2026-12-15T04:30:00Z'), 'America/Rio_Branco'), {
      data: '2026-12-14',
      horario: '23:30',
      diaSemana: 1,
    });
    assert.deepEqual(dataEHorarioNoFusoDaOficina(instante('2026-12-13T02:59:00Z'), 'America/Sao_Paulo'), {
      data: '2026-12-12',
      horario: '23:59',
      diaSemana: 6,
    });
  });

  it('descarta os segundos', () => {
    assert.equal(dataEHorarioNoFusoDaOficina(instante('2026-12-14T11:00:59.999Z'), 'America/Sao_Paulo').horario, '08:00');
  });

  it('recusa instante inválido', () => {
    assert.throws(() => dataEHorarioNoFusoDaOficina(new Date('não é data'), 'America/Sao_Paulo'), ErroDeValidacao);
  });
});

describe('ida e volta entre data e hora da oficina e instante (#89)', () => {
  it('converter e desconverter devolve a mesma data e horário em todos os fusos do Brasil', () => {
    const datasEHorarios = [
      ['2026-12-14', '00:00'],
      ['2026-12-14', '08:00'],
      ['2026-12-14', '23:59'],
      ['2026-06-30', '12:30'],
      ['2027-01-01', '00:15'],
      ['2028-02-29', '17:45'],
    ] as const;
    for (const fusoHorario of FUSOS_HORARIOS_DO_BRASIL) {
      for (const [data, horario] of datasEHorarios) {
        const convertido = instanteNoFusoDaOficina(data, horario, fusoHorario);
        const desconvertido = dataEHorarioNoFusoDaOficina(convertido, fusoHorario);
        assert.deepEqual({ data: desconvertido.data, horario: desconvertido.horario }, { data, horario }, `${fusoHorario} ${data} ${horario}`);
      }
    }
  });
});

describe('horário de verão, com America/New_York (#89)', () => {
  it('fora do horário de verão (UTC-5) e dentro dele (UTC-4)', () => {
    assert.equal(instanteNoFusoDaOficina('2026-12-14', '08:00', 'America/New_York').toISOString(), '2026-12-14T13:00:00.000Z');
    assert.equal(instanteNoFusoDaOficina('2026-07-01', '08:00', 'America/New_York').toISOString(), '2026-07-01T12:00:00.000Z');
    assert.deepEqual(dataEHorarioNoFusoDaOficina(instante('2026-07-01T12:00:00Z'), 'America/New_York'), {
      data: '2026-07-01',
      horario: '08:00',
      diaSemana: 3,
    });
  });

  it('hora que não existe (08/03/2026, o relógio pula de 02:00 para 03:00): 02:30 vira 03:30', () => {
    const convertido = instanteNoFusoDaOficina('2026-03-08', '02:30', 'America/New_York');
    assert.equal(convertido.toISOString(), '2026-03-08T07:30:00.000Z');
    assert.equal(dataEHorarioNoFusoDaOficina(convertido, 'America/New_York').horario, '03:30');
  });

  it('hora que se repete (01/11/2026, o relógio volta de 02:00 para 01:00): 01:30 é a primeira vez', () => {
    assert.equal(instanteNoFusoDaOficina('2026-11-01', '01:30', 'America/New_York').toISOString(), '2026-11-01T05:30:00.000Z');
    // A segunda vez (06:30Z) também mostra 01:30 no relógio.
    assert.equal(dataEHorarioNoFusoDaOficina(instante('2026-11-01T06:30:00Z'), 'America/New_York').horario, '01:30');
  });

  it('o horário de verão antigo do Brasil também segue a regra: 04/11/2018 00:30 em São Paulo vira 01:30', () => {
    const convertido = instanteNoFusoDaOficina('2018-11-04', '00:30', 'America/Sao_Paulo');
    assert.equal(convertido.toISOString(), '2018-11-04T03:30:00.000Z');
    assert.equal(dataEHorarioNoFusoDaOficina(convertido, 'America/Sao_Paulo').horario, '01:30');
  });
});
