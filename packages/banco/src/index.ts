import pg from 'pg';

export type PoolDeConexoes = pg.Pool;
export type ConexaoDoBanco = pg.PoolClient;

export function criarPoolDeConexoes(urlDoBanco: string): PoolDeConexoes {
  return new pg.Pool({ connectionString: urlDoBanco });
}

/**
 * Roda a operação numa transação: COMMIT se ela terminar, ROLLBACK se lançar erro.
 * A conexão volta ao pool nos dois casos.
 */
export async function executarEmTransacao<Resultado>(
  pool: PoolDeConexoes,
  operacao: (conexao: ConexaoDoBanco) => Promise<Resultado>,
): Promise<Resultado> {
  const conexao = await pool.connect();
  try {
    await conexao.query('BEGIN');
    const resultado = await operacao(conexao);
    await conexao.query('COMMIT');
    return resultado;
  } catch (erro) {
    await conexao.query('ROLLBACK');
    throw erro;
  } finally {
    conexao.release();
  }
}
