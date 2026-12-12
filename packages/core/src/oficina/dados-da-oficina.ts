import type { PoolDeConexoes } from '@oficinabot/banco';
import { ErroDeValidacao } from '../erros.ts';

// Isolamento por oficina: toda função tem a assinatura (pool, oficinaId, ...) e filtra pelo oficinaId no SQL.
// Os campos de conexão com o WhatsApp não saem daqui.

export const NICHOS_DE_OFICINA = ['mecanica', 'borracharia'] as const;
export type NichoOficina = (typeof NICHOS_DE_OFICINA)[number];

/** Quantos carros a oficina atende ao mesmo tempo (issue #30). O banco garante só o mínimo. */
export const CAPACIDADE_MINIMA_DE_ATENDIMENTOS = 1;
export const CAPACIDADE_MAXIMA_DE_ATENDIMENTOS = 20;

export interface DadosDaOficina {
  id: string;
  nome: string;
  /** Uma oficina pode atuar em mais de um nicho (pelo menos um). */
  nichos: NichoOficina[];
  endereco: string | null;
  formasPagamento: string | null;
  capacidadeAtendimentosSimultaneos: number;
  botAtivo: boolean;
}

/** Campos que o dono pode editar. Ausente = não muda; null ou texto vazio = apaga (exceto nome e nichos). */
export interface AlteracoesDaOficina {
  nome?: string;
  nichos?: string[];
  endereco?: string | null;
  formasPagamento?: string | null;
  /** Inteiro de 1 a 20; null não é aceito (a capacidade não pode ser apagada). */
  capacidadeAtendimentosSimultaneos?: number;
}

interface LinhaOficina {
  id: string;
  nome: string;
  nichos: NichoOficina[];
  endereco: string | null;
  formas_pagamento: string | null;
  capacidade_atendimentos_simultaneos: number;
  bot_ativo: boolean;
}

// nichos::text[]: o driver pg não converte arrays de enum (viriam como o texto "{mecanica}").
const COLUNAS_PUBLICAS = 'id, nome, nichos::text[] AS nichos, endereco, formas_pagamento, capacidade_atendimentos_simultaneos, bot_ativo';

export async function buscarDadosDaOficina(pool: PoolDeConexoes, oficinaId: string): Promise<DadosDaOficina | null> {
  const resultado = await pool.query<LinhaOficina>(`SELECT ${COLUNAS_PUBLICAS} FROM oficina WHERE id = $1`, [oficinaId]);
  return resultado.rows[0] ? paraDadosDaOficina(resultado.rows[0]) : null;
}

/** Lista com 1 ou mais nichos válidos, sem repetição. Lança ErroDeValidacao. */
export function validarNichos(nichos: string[]): NichoOficina[] {
  if (nichos.length === 0) {
    throw new ErroDeValidacao('Informe pelo menos um nicho');
  }
  const nichoInvalido = nichos.find((nicho) => !(NICHOS_DE_OFICINA as readonly string[]).includes(nicho));
  if (nichoInvalido !== undefined) {
    throw new ErroDeValidacao(`Nicho inválido: "${nichoInvalido}". Use ${NICHOS_DE_OFICINA.join(' ou ')}`);
  }
  if (new Set(nichos).size !== nichos.length) {
    throw new ErroDeValidacao('Os nichos não podem se repetir');
  }
  return nichos as NichoOficina[];
}

/** Inteiro de 1 a 20 (null, texto e fração são recusados). Lança ErroDeValidacao. */
export function validarCapacidadeDeAtendimentos(capacidade: unknown): number {
  if (
    typeof capacidade !== 'number' ||
    !Number.isInteger(capacidade) ||
    capacidade < CAPACIDADE_MINIMA_DE_ATENDIMENTOS ||
    capacidade > CAPACIDADE_MAXIMA_DE_ATENDIMENTOS
  ) {
    throw new ErroDeValidacao(
      `A capacidade precisa ser um inteiro de ${CAPACIDADE_MINIMA_DE_ATENDIMENTOS} a ${CAPACIDADE_MAXIMA_DE_ATENDIMENTOS} (quantos carros a oficina atende ao mesmo tempo)`,
    );
  }
  return capacidade;
}

/**
 * Altera nome, nichos, endereço, formas de pagamento e capacidade de atendimentos
 * simultâneos da oficina. Devolve os dados atualizados, ou null se a oficina não existe.
 * Lança ErroDeValidacao se o nome ficar vazio, os nichos forem inválidos ou a capacidade
 * estiver fora de 1 a 20.
 */
export async function atualizarDadosDaOficina(
  pool: PoolDeConexoes,
  oficinaId: string,
  alteracoes: AlteracoesDaOficina,
): Promise<DadosDaOficina | null> {
  const nome = alteracoes.nome?.trim();
  if (alteracoes.nome !== undefined && !nome) {
    throw new ErroDeValidacao('O nome da oficina não pode ficar vazio');
  }
  const nichos = alteracoes.nichos !== undefined ? validarNichos(alteracoes.nichos) : null;
  const capacidade =
    alteracoes.capacidadeAtendimentosSimultaneos !== undefined
      ? validarCapacidadeDeAtendimentos(alteracoes.capacidadeAtendimentosSimultaneos)
      : null;

  // Cada coluna só muda se o campo veio: $n::boolean diz se veio, o valor vem em seguida.
  const resultado = await pool.query<LinhaOficina>(
    `UPDATE oficina
     SET nome             = CASE WHEN $2::boolean THEN $3 ELSE nome END,
         endereco         = CASE WHEN $4::boolean THEN $5 ELSE endereco END,
         formas_pagamento = CASE WHEN $6::boolean THEN $7 ELSE formas_pagamento END,
         nichos           = CASE WHEN $8::boolean THEN $9::nicho_oficina[] ELSE nichos END,
         capacidade_atendimentos_simultaneos =
                            CASE WHEN $10::boolean THEN $11::integer ELSE capacidade_atendimentos_simultaneos END
     WHERE id = $1
     RETURNING ${COLUNAS_PUBLICAS}`,
    [
      oficinaId,
      alteracoes.nome !== undefined,
      nome ?? null,
      alteracoes.endereco !== undefined,
      textoOuNulo(alteracoes.endereco),
      alteracoes.formasPagamento !== undefined,
      textoOuNulo(alteracoes.formasPagamento),
      nichos !== null,
      nichos,
      capacidade !== null,
      capacidade,
    ],
  );
  return resultado.rows[0] ? paraDadosDaOficina(resultado.rows[0]) : null;
}

function textoOuNulo(valor: string | null | undefined): string | null {
  return valor?.trim() || null;
}

function paraDadosDaOficina(linha: LinhaOficina): DadosDaOficina {
  return {
    id: linha.id,
    nome: linha.nome,
    nichos: linha.nichos,
    endereco: linha.endereco,
    formasPagamento: linha.formas_pagamento,
    capacidadeAtendimentosSimultaneos: linha.capacidade_atendimentos_simultaneos,
    botAtivo: linha.bot_ativo,
  };
}
