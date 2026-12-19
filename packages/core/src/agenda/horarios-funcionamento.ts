import { executarEmTransacao, type ConexaoDoBanco, type PoolDeConexoes } from '@oficinabot/banco';
import { ErroDeValidacao } from '../erros.ts';

// Horário de funcionamento da oficina (issue #29). Cada linha de horario_funcionamento é
// uma faixa de um dia da semana; um dia pode ter várias faixas, e o intervalo (ex.: almoço)
// é o espaço entre elas. Dia sem faixa = fechado.
// Isolamento por oficina: assinatura (pool, oficinaId, ...) e oficina_id em toda consulta.

export const QUANTIDADE_DE_DIAS_DA_SEMANA = 7;
export const MAXIMO_DE_FAIXAS_POR_DIA = 3;
/** Horário "HH:MM", de 00:00 a 23:59 (sem segundos). Também usado no esquema da API. */
export const PADRAO_DE_HORARIO = '^([01][0-9]|2[0-3]):[0-5][0-9]$';

const EXPRESSAO_DE_HORARIO = new RegExp(PADRAO_DE_HORARIO);

const NOMES_DOS_DIAS_DA_SEMANA = [
  'Domingo',
  'Segunda-feira',
  'Terça-feira',
  'Quarta-feira',
  'Quinta-feira',
  'Sexta-feira',
  'Sábado',
] as const;

/** Faixa de horário em que a oficina atende, ex.: { abertura: "08:00", fechamento: "12:00" }. */
export interface FaixaDeHorario {
  abertura: string;
  fechamento: string;
}

export interface DiaDeFuncionamento {
  /** 0 = domingo ... 6 = sábado. */
  diaSemana: number;
  /** Ordenadas por abertura; vazia = dia fechado. */
  faixas: FaixaDeHorario[];
}

/** Os 7 dias, de 0 (domingo) a 6 (sábado). */
export interface SemanaDeFuncionamento {
  dias: DiaDeFuncionamento[];
}

// Horários em "HH:MM" (o TIME do Postgres viria como "08:00:00").
const CONSULTA_DAS_FAIXAS_DA_OFICINA = `
  SELECT dia_semana,
         to_char(hora_abertura, 'HH24:MI') AS abertura,
         to_char(hora_fechamento, 'HH24:MI') AS fechamento
  FROM horario_funcionamento
  WHERE oficina_id = $1
  ORDER BY dia_semana, hora_abertura`;

interface LinhaHorario {
  dia_semana: number;
  abertura: string;
  fechamento: string;
}

/** Nome do dia, para mensagens: 0 → "Domingo", 1 → "Segunda-feira" ... 6 → "Sábado". */
export function nomeDoDiaDaSemana(diaSemana: number): string {
  const nome = NOMES_DOS_DIAS_DA_SEMANA[diaSemana];
  if (!Number.isInteger(diaSemana) || nome === undefined) {
    throw new RangeError(`Dia da semana inválido: ${diaSemana} (use de 0 = domingo a 6 = sábado)`);
  }
  return nome;
}

/** Sempre os 7 dias, de 0 a 6, com as faixas ordenadas por abertura; dia sem faixa vem com []. */
/** Aceita a conexão de uma transação: a criação de agendamento (#13) relê a semana com a agenda travada. */
export async function buscarHorariosDeFuncionamento(pool: PoolDeConexoes | ConexaoDoBanco, oficinaId: string): Promise<SemanaDeFuncionamento> {
  const resultado = await pool.query<LinhaHorario>(CONSULTA_DAS_FAIXAS_DA_OFICINA, [oficinaId]);
  return montarSemana(resultado.rows);
}

/**
 * Substitui a semana inteira: valida tudo antes de gravar e, numa transação, apaga as faixas
 * da oficina e insere as novas. Se algo falhar no meio, a semana anterior continua.
 * Devolve a semana gravada, relida do banco.
 */
export async function substituirHorariosDeFuncionamento(
  pool: PoolDeConexoes,
  oficinaId: string,
  semana: SemanaDeFuncionamento,
): Promise<SemanaDeFuncionamento> {
  const semanaValidada = validarSemanaDeFuncionamento(semana);
  const faixasParaGravar = semanaValidada.dias.flatMap((dia) =>
    dia.faixas.map((faixa) => ({ diaSemana: dia.diaSemana, ...faixa })),
  );

  return executarEmTransacao(pool, async (conexao) => {
    // Trava a linha da oficina: dois PUTs ao mesmo tempo gravam um depois do outro,
    // em vez de misturar as faixas dos dois.
    await conexao.query('SELECT id FROM oficina WHERE id = $1 FOR UPDATE', [oficinaId]);
    await conexao.query('DELETE FROM horario_funcionamento WHERE oficina_id = $1', [oficinaId]);
    if (faixasParaGravar.length > 0) {
      await conexao.query(
        `INSERT INTO horario_funcionamento (oficina_id, dia_semana, hora_abertura, hora_fechamento)
         SELECT $1, dia_semana, hora_abertura, hora_fechamento
         FROM unnest($2::smallint[], $3::time[], $4::time[]) AS faixa (dia_semana, hora_abertura, hora_fechamento)`,
        [
          oficinaId,
          faixasParaGravar.map((faixa) => faixa.diaSemana),
          faixasParaGravar.map((faixa) => faixa.abertura),
          faixasParaGravar.map((faixa) => faixa.fechamento),
        ],
      );
    }

    const resultado = await conexao.query<LinhaHorario>(CONSULTA_DAS_FAIXAS_DA_OFICINA, [oficinaId]);
    return montarSemana(resultado.rows);
  });
}

/**
 * Regras da semana. Lança ErroDeValidacao com mensagem clara, citando o dia pelo nome.
 * Devolve a semana com os dias de 0 a 6 e as faixas de cada dia ordenadas por abertura.
 */
export function validarSemanaDeFuncionamento(semana: SemanaDeFuncionamento): SemanaDeFuncionamento {
  const dias: unknown = semana?.dias;
  if (!Array.isArray(dias) || dias.length !== QUANTIDADE_DE_DIAS_DA_SEMANA) {
    const quantidadeRecebida = Array.isArray(dias) ? dias.length : 0;
    throw new ErroDeValidacao(
      `A semana precisa ter os ${QUANTIDADE_DE_DIAS_DA_SEMANA} dias, de 0 (domingo) a 6 (sábado); vieram ${quantidadeRecebida}`,
    );
  }

  const diasValidados = new Map<number, DiaDeFuncionamento>();
  for (const dia of dias as DiaDeFuncionamento[]) {
    const diaSemana = dia?.diaSemana;
    if (!Number.isInteger(diaSemana) || diaSemana < 0 || diaSemana > 6) {
      throw new ErroDeValidacao(`diaSemana precisa ser um inteiro de 0 (domingo) a 6 (sábado); veio ${String(diaSemana)}`);
    }
    const nomeDoDia = nomeDoDiaDaSemana(diaSemana);
    if (diasValidados.has(diaSemana)) {
      throw new ErroDeValidacao(`${nomeDoDia} aparece mais de uma vez; cada dia da semana vem uma vez só`);
    }
    diasValidados.set(diaSemana, { diaSemana, faixas: validarFaixasDoDia(nomeDoDia, dia.faixas) });
  }

  return {
    dias: [...diasValidados.values()].sort((diaAnterior, diaSeguinte) => diaAnterior.diaSemana - diaSeguinte.diaSemana),
  };
}

function validarFaixasDoDia(nomeDoDia: string, faixas: unknown): FaixaDeHorario[] {
  if (!Array.isArray(faixas)) {
    throw new ErroDeValidacao(`${nomeDoDia}: faixas precisa ser uma lista (vazia quando a oficina não abre)`);
  }
  if (faixas.length > MAXIMO_DE_FAIXAS_POR_DIA) {
    throw new ErroDeValidacao(`${nomeDoDia}: no máximo ${MAXIMO_DE_FAIXAS_POR_DIA} faixas por dia; vieram ${faixas.length}`);
  }

  const faixasValidadas = (faixas as FaixaDeHorario[]).map((faixa) => {
    const abertura = exigirHorario(nomeDoDia, faixa?.abertura);
    const fechamento = exigirHorario(nomeDoDia, faixa?.fechamento);
    if (abertura >= fechamento) {
      throw new ErroDeValidacao(
        `${nomeDoDia}: na faixa ${abertura}–${fechamento}, a abertura precisa ser antes do fechamento (faixa que passa da meia-noite não é aceita)`,
      );
    }
    return { abertura, fechamento };
  });

  // "HH:MM" com zero à esquerda: a ordem do texto é a ordem do horário.
  faixasValidadas.sort((faixaAnterior, faixaSeguinte) => (faixaAnterior.abertura < faixaSeguinte.abertura ? -1 : 1));
  for (let indice = 1; indice < faixasValidadas.length; indice++) {
    const faixaAnterior = faixasValidadas[indice - 1]!;
    const faixaSeguinte = faixasValidadas[indice]!;
    const descricaoDasFaixas = `${faixaAnterior.abertura}–${faixaAnterior.fechamento} e ${faixaSeguinte.abertura}–${faixaSeguinte.fechamento}`;
    if (faixaSeguinte.abertura < faixaAnterior.fechamento) {
      throw new ErroDeValidacao(`${nomeDoDia}: as faixas ${descricaoDasFaixas} se sobrepõem`);
    }
    if (faixaSeguinte.abertura === faixaAnterior.fechamento) {
      throw new ErroDeValidacao(
        `${nomeDoDia}: as faixas ${descricaoDasFaixas} se encostam; junte numa faixa só (${faixaAnterior.abertura}–${faixaSeguinte.fechamento})`,
      );
    }
  }
  return faixasValidadas;
}

function exigirHorario(nomeDoDia: string, horario: unknown): string {
  if (typeof horario !== 'string' || !EXPRESSAO_DE_HORARIO.test(horario)) {
    throw new ErroDeValidacao(`${nomeDoDia}: horário "${String(horario)}" inválido; use HH:MM, de 00:00 a 23:59 (ex.: 08:00)`);
  }
  return horario;
}

function montarSemana(linhas: LinhaHorario[]): SemanaDeFuncionamento {
  const dias: DiaDeFuncionamento[] = NOMES_DOS_DIAS_DA_SEMANA.map((_nome, diaSemana) => ({ diaSemana, faixas: [] }));
  for (const linha of linhas) {
    dias[linha.dia_semana]!.faixas.push({ abertura: linha.abertura, fechamento: linha.fechamento });
  }
  return { dias };
}
