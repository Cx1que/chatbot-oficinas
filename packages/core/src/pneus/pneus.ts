import { executarEmTransacao, type PoolDeConexoes } from '@oficinabot/banco';
import { ErroDeValidacao } from '../autenticacao/criar-usuario.ts';
import { ErroDeConflito } from '../erros.ts';
import { ehUuid } from '../identificadores.ts';

// Estoque de pneus por medida (issue #28). Isolamento por oficina: assinatura
// (pool, oficinaId, ...) e oficina_id no WHERE de toda consulta.
// A medida "175/65 R14" fica em colunas separadas (largura, perfil, aro) para busca exata.
// Interpretar o texto que o cliente digita é outra issue (#12).

export const LARGURA_MINIMA_DO_PNEU = 70;
export const LARGURA_MAXIMA_DO_PNEU = 400;
export const PERFIL_MINIMO_DO_PNEU = 20;
export const PERFIL_MAXIMO_DO_PNEU = 100;
export const ARO_MINIMO_DO_PNEU = 10;
export const ARO_MAXIMO_DO_PNEU = 26;
export const TAMANHO_MAXIMO_DA_MARCA_DO_PNEU = 30;

export interface PneuDaOficina {
  id: string;
  largura: number;
  perfil: number;
  aro: number;
  /** Medida formatada, ex.: "175/65 R14". */
  medida: string;
  marca: string | null;
  /** Preço por unidade, em centavos. */
  precoCentavos: number;
  quantidade: number;
  atualizadoEm: Date;
}

/** Busca exata em cada campo informado; os campos se combinam. */
export interface FiltroDePneus {
  largura?: number;
  perfil?: number;
  aro?: number;
}

export interface DadosDoNovoPneu {
  largura: number;
  perfil: number;
  aro: number;
  marca?: string | null;
  precoCentavos: number;
  /** Padrão: 0. */
  quantidade?: number;
}

/** Campo ausente não muda. */
export interface AlteracoesDoPneu {
  largura?: number;
  perfil?: number;
  aro?: number;
  marca?: string | null;
  precoCentavos?: number;
  quantidade?: number;
}

interface EstadoDoPneu {
  largura: number | undefined;
  perfil: number | undefined;
  aro: number | undefined;
  marca: string | null | undefined;
  precoCentavos: number | undefined;
  quantidade: number | undefined;
}

export interface PneuValidado {
  largura: number;
  perfil: number;
  aro: number;
  marca: string | null;
  precoCentavos: number;
  quantidade: number;
}

interface LinhaPneu {
  id: string;
  largura: number;
  perfil: number;
  aro: number;
  marca: string | null;
  preco_centavos: number;
  quantidade: number;
  atualizado_em: Date;
}

const COLUNAS_DO_PNEU = 'id, largura, perfil, aro, marca, preco_centavos, quantidade, atualizado_em';
const INDICE_MEDIDA_MARCA_UNICA = 'idx_pneu_medida_marca_unica';
const CODIGO_POSTGRES_VIOLACAO_DE_UNICIDADE = '23505';

/** "175/65 R14". */
export function formatarMedidaDoPneu(largura: number, perfil: number, aro: number): string {
  return `${largura}/${perfil} R${aro}`;
}

export async function listarPneus(pool: PoolDeConexoes, oficinaId: string, filtro: FiltroDePneus = {}): Promise<PneuDaOficina[]> {
  // Inclui os pneus com quantidade 0: o dono vê o que está em falta.
  const resultado = await pool.query<LinhaPneu>(
    `SELECT ${COLUNAS_DO_PNEU}
     FROM pneu_estoque
     WHERE oficina_id = $1
       AND ($2::integer IS NULL OR largura = $2)
       AND ($3::integer IS NULL OR perfil = $3)
       AND ($4::integer IS NULL OR aro = $4)
     ORDER BY largura, perfil, aro, lower(marca) NULLS FIRST, marca`,
    [oficinaId, filtro.largura ?? null, filtro.perfil ?? null, filtro.aro ?? null],
  );
  return resultado.rows.map(paraPneuDaOficina);
}

/** Cadastra um pneu. Lança ErroDeValidacao (400) e ErroDeConflito (409: mesma medida e marca). */
export async function criarPneu(pool: PoolDeConexoes, oficinaId: string, dados: DadosDoNovoPneu): Promise<PneuDaOficina> {
  const pneu = validarDadosDoPneu({
    largura: dados.largura,
    perfil: dados.perfil,
    aro: dados.aro,
    marca: dados.marca,
    precoCentavos: dados.precoCentavos,
    quantidade: dados.quantidade ?? 0,
  });

  try {
    const resultado = await pool.query<LinhaPneu>(
      `INSERT INTO pneu_estoque (oficina_id, largura, perfil, aro, marca, preco_centavos, quantidade)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING ${COLUNAS_DO_PNEU}`,
      [oficinaId, pneu.largura, pneu.perfil, pneu.aro, pneu.marca, pneu.precoCentavos, pneu.quantidade],
    );
    return paraPneuDaOficina(resultado.rows[0]!);
  } catch (erro) {
    throw traduzirViolacaoDeUnicidade(erro, pneu);
  }
}

/**
 * Altera um pneu da oficina (campo ausente não muda) e atualiza atualizado_em.
 * Devolve null se o id não é UUID, se o pneu não existe ou é de outra oficina.
 */
export async function alterarPneu(
  pool: PoolDeConexoes,
  oficinaId: string,
  pneuId: string,
  alteracoes: AlteracoesDoPneu,
): Promise<PneuDaOficina | null> {
  if (!ehUuid(pneuId)) {
    return null;
  }

  let pneuFinal: PneuValidado | undefined;
  try {
    return await executarEmTransacao(pool, async (conexao) => {
      const resultadoAtual = await conexao.query<LinhaPneu>(
        `SELECT ${COLUNAS_DO_PNEU} FROM pneu_estoque WHERE oficina_id = $1 AND id = $2 FOR UPDATE`,
        [oficinaId, pneuId],
      );
      const atual = resultadoAtual.rows[0];
      if (!atual) {
        return null;
      }

      pneuFinal = validarDadosDoPneu({
        largura: alteracoes.largura ?? atual.largura,
        perfil: alteracoes.perfil ?? atual.perfil,
        aro: alteracoes.aro ?? atual.aro,
        marca: alteracoes.marca !== undefined ? alteracoes.marca : atual.marca,
        precoCentavos: alteracoes.precoCentavos ?? atual.preco_centavos,
        quantidade: alteracoes.quantidade ?? atual.quantidade,
      });

      const resultado = await conexao.query<LinhaPneu>(
        `UPDATE pneu_estoque
         SET largura = $3, perfil = $4, aro = $5, marca = $6, preco_centavos = $7, quantidade = $8, atualizado_em = now()
         WHERE oficina_id = $1 AND id = $2
         RETURNING ${COLUNAS_DO_PNEU}`,
        [oficinaId, pneuId, pneuFinal.largura, pneuFinal.perfil, pneuFinal.aro, pneuFinal.marca, pneuFinal.precoCentavos, pneuFinal.quantidade],
      );
      return paraPneuDaOficina(resultado.rows[0]!);
    });
  } catch (erro) {
    throw pneuFinal ? traduzirViolacaoDeUnicidade(erro, pneuFinal) : erro;
  }
}

/**
 * Exclui de verdade (nenhuma tabela referencia pneu_estoque). Devolve false se o id
 * não é UUID, se o pneu não existe ou é de outra oficina.
 */
export async function excluirPneu(pool: PoolDeConexoes, oficinaId: string, pneuId: string): Promise<boolean> {
  if (!ehUuid(pneuId)) {
    return false;
  }
  const resultado = await pool.query('DELETE FROM pneu_estoque WHERE oficina_id = $1 AND id = $2', [oficinaId, pneuId]);
  return (resultado.rowCount ?? 0) > 0;
}

/** Regras do pneu sobre o estado final. Lança ErroDeValidacao com mensagem clara. */
export function validarDadosDoPneu(estado: EstadoDoPneu): PneuValidado {
  const largura = exigirInteiroNaFaixa(estado.largura, 'A largura', LARGURA_MINIMA_DO_PNEU, LARGURA_MAXIMA_DO_PNEU, 'ex.: 175 em 175/65 R14');
  const perfil = exigirInteiroNaFaixa(estado.perfil, 'O perfil', PERFIL_MINIMO_DO_PNEU, PERFIL_MAXIMO_DO_PNEU, 'ex.: 65 em 175/65 R14');
  const aro = exigirInteiroNaFaixa(estado.aro, 'O aro', ARO_MINIMO_DO_PNEU, ARO_MAXIMO_DO_PNEU, 'ex.: 14 em 175/65 R14');

  const marca = estado.marca?.trim() || null;
  if (marca !== null && [...marca].length > TAMANHO_MAXIMO_DA_MARCA_DO_PNEU) {
    throw new ErroDeValidacao(
      `A marca pode ter até ${TAMANHO_MAXIMO_DA_MARCA_DO_PNEU} caracteres (tem ${[...marca].length})`,
    );
  }

  const precoCentavos = estado.precoCentavos;
  if (precoCentavos === undefined || !Number.isSafeInteger(precoCentavos) || precoCentavos < 0) {
    throw new ErroDeValidacao('Informe precoCentavos: preço por unidade, em centavos, inteiro e maior ou igual a 0 (ex.: 35000 para R$ 350,00)');
  }

  const quantidade = estado.quantidade;
  if (quantidade === undefined || !Number.isSafeInteger(quantidade) || quantidade < 0) {
    throw new ErroDeValidacao('A quantidade precisa ser um inteiro maior ou igual a 0');
  }

  return { largura, perfil, aro, marca, precoCentavos, quantidade };
}

function exigirInteiroNaFaixa(valor: number | undefined, descricao: string, minimo: number, maximo: number, exemplo: string): number {
  if (valor === undefined || !Number.isInteger(valor) || valor < minimo || valor > maximo) {
    throw new ErroDeValidacao(`${descricao} do pneu precisa ser um inteiro de ${minimo} a ${maximo} (${exemplo})`);
  }
  return valor;
}

function traduzirViolacaoDeUnicidade(erro: unknown, pneu: PneuValidado): unknown {
  const erroDoPostgres = erro as { code?: string; constraint?: string };
  if (erroDoPostgres.code === CODIGO_POSTGRES_VIOLACAO_DE_UNICIDADE && erroDoPostgres.constraint === INDICE_MEDIDA_MARCA_UNICA) {
    const medida = formatarMedidaDoPneu(pneu.largura, pneu.perfil, pneu.aro);
    const descricaoDaMarca = pneu.marca === null ? 'sem marca' : `da marca "${pneu.marca}"`;
    return new ErroDeConflito(`Já existe o pneu ${medida} ${descricaoDaMarca} nesta oficina`);
  }
  return erro;
}

function paraPneuDaOficina(linha: LinhaPneu): PneuDaOficina {
  return {
    id: linha.id,
    largura: linha.largura,
    perfil: linha.perfil,
    aro: linha.aro,
    medida: formatarMedidaDoPneu(linha.largura, linha.perfil, linha.aro),
    marca: linha.marca,
    precoCentavos: linha.preco_centavos,
    quantidade: linha.quantidade,
    atualizadoEm: linha.atualizado_em,
  };
}
