import type { PoolDeConexoes } from '@oficinabot/banco';
import { ErroDeValidacao } from '../autenticacao/criar-usuario.ts';

// Isolamento por oficina: toda função tem a assinatura (pool, oficinaId, ...) e filtra pelo oficinaId no SQL.
// Os campos de conexão com o WhatsApp não saem daqui.

export interface DadosDaOficina {
  id: string;
  nome: string;
  nicho: 'mecanica' | 'borracharia';
  endereco: string | null;
  formasPagamento: string | null;
  capacidadeAtendimentosSimultaneos: number;
  botAtivo: boolean;
}

/** Campos que o dono pode editar. Ausente = não muda; null ou texto vazio = apaga (exceto o nome). */
export interface AlteracoesDaOficina {
  nome?: string;
  endereco?: string | null;
  formasPagamento?: string | null;
}

interface LinhaOficina {
  id: string;
  nome: string;
  nicho: 'mecanica' | 'borracharia';
  endereco: string | null;
  formas_pagamento: string | null;
  capacidade_atendimentos_simultaneos: number;
  bot_ativo: boolean;
}

const COLUNAS_PUBLICAS = 'id, nome, nicho, endereco, formas_pagamento, capacidade_atendimentos_simultaneos, bot_ativo';

export async function buscarDadosDaOficina(pool: PoolDeConexoes, oficinaId: string): Promise<DadosDaOficina | null> {
  const resultado = await pool.query<LinhaOficina>(`SELECT ${COLUNAS_PUBLICAS} FROM oficina WHERE id = $1`, [oficinaId]);
  return resultado.rows[0] ? paraDadosDaOficina(resultado.rows[0]) : null;
}

/**
 * Altera nome, endereço e formas de pagamento da oficina. Devolve os dados atualizados,
 * ou null se a oficina não existe. Lança ErroDeValidacao se o nome ficar vazio.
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

  // Cada coluna só muda se o campo veio: $n::boolean diz se veio, o valor vem em seguida.
  const resultado = await pool.query<LinhaOficina>(
    `UPDATE oficina
     SET nome             = CASE WHEN $2::boolean THEN $3 ELSE nome END,
         endereco         = CASE WHEN $4::boolean THEN $5 ELSE endereco END,
         formas_pagamento = CASE WHEN $6::boolean THEN $7 ELSE formas_pagamento END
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
    nicho: linha.nicho,
    endereco: linha.endereco,
    formasPagamento: linha.formas_pagamento,
    capacidadeAtendimentosSimultaneos: linha.capacidade_atendimentos_simultaneos,
    botAtivo: linha.bot_ativo,
  };
}
