import type { ConexaoDoBanco, PoolDeConexoes } from '@oficinabot/banco';
import { ErroDeValidacao } from '../erros.ts';
import { ehUuid } from '../identificadores.ts';
import { dataEHorarioNoFusoDaOficina, instanteNoFusoDaOficina } from './fuso-horario.ts';

// Bloqueios da agenda: feriados, folgas e horários em que a oficina não atende (issue #32).
// Isolamento por oficina: assinatura (pool, oficinaId, ...) e oficina_id em toda consulta.
//
// O dono informa data e hora da oficina; o banco guarda instantes (TIMESTAMPTZ). A conversão
// usa o fuso da oficina e só as funções de fuso-horario.ts. O fim é exclusivo: o bloqueio
// vale de inicio até antes de fim. Bloqueios podem se sobrepor. Não há edição: o dono apaga
// e cria de novo.

export const DURACAO_MAXIMA_DO_BLOQUEIO_EM_DIAS = 366;
export const TAMANHO_MAXIMO_DO_MOTIVO_DO_BLOQUEIO = 100;

const MEIA_NOITE = '00:00';
const MILISSEGUNDOS_EM_UM_DIA = 24 * 60 * 60 * 1000;

/** Data e hora da oficina. Só dataInicio é obrigatória. */
export interface DadosDoNovoBloqueio {
  /** "AAAA-MM-DD". */
  dataInicio: string;
  /** "HH:MM"; ausente = 00:00 do dataInicio. */
  horarioInicio?: string;
  /** "AAAA-MM-DD"; ausente = dataInicio. */
  dataFim?: string;
  /** "HH:MM"; ausente = fim do dia dataFim (00:00 do dia seguinte, exclusivo). */
  horarioFim?: string;
  /** Interno (o bot não mostra ao cliente). Vazio vira null. */
  motivo?: string | null;
}

/**
 * Bloqueio como o dono digitou, no fuso atual da oficina: horário null quando o início cai
 * às 00:00 ou o fim cai às 00:00 (fim do dia anterior). inicio e fim são os instantes gravados.
 */
export interface BloqueioDaAgenda {
  id: string;
  dataInicio: string;
  horarioInicio: string | null;
  dataFim: string;
  horarioFim: string | null;
  motivo: string | null;
  inicio: Date;
  fim: Date;
}

export interface OpcoesDaListaDeBloqueios {
  /** true: inclui os que já terminaram. Padrão: só os que ainda não terminaram. */
  incluirPassados?: boolean;
  /** Momento de referência; injetável nos testes. */
  agora?: Date;
}

interface LinhaBloqueio {
  id: string;
  inicio: Date;
  fim: Date;
  motivo: string | null;
  fuso_horario: string;
}

const CONSULTA_DOS_BLOQUEIOS = `
  SELECT bloqueio.id, bloqueio.inicio, bloqueio.fim, bloqueio.motivo, oficina.fuso_horario
  FROM bloqueio_agenda AS bloqueio
  JOIN oficina ON oficina.id = bloqueio.oficina_id
  WHERE bloqueio.oficina_id = $1`;

/** Por padrão, só os que ainda não terminaram (fim > agora). Ordem: início, depois fim. */
export async function listarBloqueios(
  pool: PoolDeConexoes,
  oficinaId: string,
  opcoes: OpcoesDaListaDeBloqueios = {},
): Promise<BloqueioDaAgenda[]> {
  const resultado = await pool.query<LinhaBloqueio>(
    `${CONSULTA_DOS_BLOQUEIOS}
       AND ($2::boolean OR bloqueio.fim > $3)
     ORDER BY bloqueio.inicio, bloqueio.fim, bloqueio.id`,
    [oficinaId, opcoes.incluirPassados === true, opcoes.agora ?? new Date()],
  );
  return resultado.rows.map(paraBloqueioDaAgenda);
}

/**
 * Os bloqueios que se cruzam com o período [inicio, fim): começam antes do fim do período e
 * terminam depois do início dele. Um bloqueio que só encosta (fim = início do período) não entra.
 * Aceita a conexão de uma transação: a criação de agendamento (#13) relê os bloqueios com a agenda travada.
 */
export async function listarBloqueiosNoPeriodo(
  pool: PoolDeConexoes | ConexaoDoBanco,
  oficinaId: string,
  inicio: Date,
  fim: Date,
): Promise<BloqueioDaAgenda[]> {
  const resultado = await pool.query<LinhaBloqueio>(
    `${CONSULTA_DOS_BLOQUEIOS}
       AND bloqueio.inicio < $3
       AND bloqueio.fim > $2
     ORDER BY bloqueio.inicio, bloqueio.fim, bloqueio.id`,
    [oficinaId, inicio, fim],
  );
  return resultado.rows.map(paraBloqueioDaAgenda);
}

/** Converte a data e hora da oficina em instantes, valida e grava. Lança ErroDeValidacao. */
export async function criarBloqueio(
  pool: PoolDeConexoes,
  oficinaId: string,
  dados: DadosDoNovoBloqueio,
  agora: Date = new Date(),
): Promise<BloqueioDaAgenda> {
  const resultadoDaOficina = await pool.query<{ fuso_horario: string }>('SELECT fuso_horario FROM oficina WHERE id = $1', [oficinaId]);
  const fusoHorario = resultadoDaOficina.rows[0]?.fuso_horario;
  if (!fusoHorario) {
    throw new Error(`Oficina ${oficinaId} não encontrada`);
  }

  const { inicio, fim } = converterPeriodo(dados, fusoHorario);
  validarPeriodo(inicio, fim, agora);
  const motivo = validarMotivo(dados.motivo);

  const resultado = await pool.query<LinhaBloqueio>(
    `INSERT INTO bloqueio_agenda (oficina_id, inicio, fim, motivo)
     VALUES ($1, $2, $3, $4)
     RETURNING id, inicio, fim, motivo, $5::text AS fuso_horario`,
    [oficinaId, inicio, fim, motivo, fusoHorario],
  );
  return paraBloqueioDaAgenda(resultado.rows[0]!);
}

/** DELETE de verdade. false se o id não é UUID, se não existe ou é de outra oficina. */
export async function excluirBloqueio(pool: PoolDeConexoes, oficinaId: string, bloqueioId: string): Promise<boolean> {
  if (!ehUuid(bloqueioId)) {
    return false;
  }
  const resultado = await pool.query('DELETE FROM bloqueio_agenda WHERE oficina_id = $1 AND id = $2', [oficinaId, bloqueioId]);
  return (resultado.rowCount ?? 0) > 0;
}

function converterPeriodo(dados: DadosDoNovoBloqueio, fusoHorario: string): { inicio: Date; fim: Date } {
  const inicio = instanteNoFusoDaOficina(dados.dataInicio, dados.horarioInicio ?? MEIA_NOITE, fusoHorario);
  const dataFim = dados.dataFim ?? dados.dataInicio;
  if (dados.horarioFim !== undefined && dados.horarioFim !== null) {
    return { inicio, fim: instanteNoFusoDaOficina(dataFim, dados.horarioFim, fusoHorario) };
  }
  // Sem horário de fim: até o fim do dia, ou seja, 00:00 do dia seguinte (fim exclusivo).
  // A primeira conversão valida a data (2026-02-30 não pode virar 03/03 no cálculo do dia seguinte).
  instanteNoFusoDaOficina(dataFim, MEIA_NOITE, fusoHorario);
  return { inicio, fim: instanteNoFusoDaOficina(somarDias(dataFim, 1), MEIA_NOITE, fusoHorario) };
}

function validarPeriodo(inicio: Date, fim: Date, agora: Date): void {
  if (fim.getTime() <= inicio.getTime()) {
    throw new ErroDeValidacao('O fim do bloqueio precisa ser depois do início');
  }
  if (fim.getTime() <= agora.getTime()) {
    throw new ErroDeValidacao('Este período já terminou');
  }
  if (fim.getTime() - inicio.getTime() > DURACAO_MAXIMA_DO_BLOQUEIO_EM_DIAS * MILISSEGUNDOS_EM_UM_DIA) {
    throw new ErroDeValidacao(`O bloqueio pode durar no máximo ${DURACAO_MAXIMA_DO_BLOQUEIO_EM_DIAS} dias`);
  }
}

function validarMotivo(motivo: unknown): string | null {
  if (motivo === undefined || motivo === null) {
    return null;
  }
  if (typeof motivo !== 'string') {
    throw new ErroDeValidacao('O motivo precisa ser um texto');
  }
  const motivoSemEspacos = motivo.trim();
  // Conta caracteres como a pessoa vê (emoji conta como um).
  if ([...motivoSemEspacos].length > TAMANHO_MAXIMO_DO_MOTIVO_DO_BLOQUEIO) {
    throw new ErroDeValidacao(`O motivo pode ter no máximo ${TAMANHO_MAXIMO_DO_MOTIVO_DO_BLOQUEIO} caracteres`);
  }
  return motivoSemEspacos || null;
}

function paraBloqueioDaAgenda(linha: LinhaBloqueio): BloqueioDaAgenda {
  const inicioNaOficina = dataEHorarioNoFusoDaOficina(linha.inicio, linha.fuso_horario);
  const fimNaOficina = dataEHorarioNoFusoDaOficina(linha.fim, linha.fuso_horario);
  const fimEhMeiaNoite = fimNaOficina.horario === MEIA_NOITE;
  return {
    id: linha.id,
    dataInicio: inicioNaOficina.data,
    horarioInicio: inicioNaOficina.horario === MEIA_NOITE ? null : inicioNaOficina.horario,
    // Fim às 00:00 é o fim do dia anterior (fim exclusivo), como o dono digitou.
    dataFim: fimEhMeiaNoite ? somarDias(fimNaOficina.data, -1) : fimNaOficina.data,
    horarioFim: fimEhMeiaNoite ? null : fimNaOficina.horario,
    motivo: linha.motivo,
    inicio: linha.inicio,
    fim: linha.fim,
  };
}

/** Soma dias a uma data do calendário "AAAA-MM-DD" (sem fuso: é só aritmética de calendário). */
export function somarDias(data: string, quantidadeDeDias: number): string {
  const [ano, mes, dia] = data.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(ano, mes - 1, dia + quantidadeDeDias)).toISOString().slice(0, 10);
}
