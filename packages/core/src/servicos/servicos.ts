import { executarEmTransacao, type PoolDeConexoes } from '@oficinabot/banco';
import { LIMITES_DO_WHATSAPP } from '@oficinabot/whatsapp';
import { ErroDeValidacao } from '../autenticacao/criar-usuario.ts';
import { ErroDeConflito } from '../erros.ts';
import { ehUuid } from '../identificadores.ts';
import type { NichoOficina } from '../oficina/dados-da-oficina.ts';

// Catálogo de serviços (issues #24 a #27). Isolamento por oficina: assinatura
// (pool, oficinaId, ...) e oficina_id no WHERE de toda consulta de serviço.

export const TIPOS_DE_PRECO = ['fixo', 'a_partir_de', 'sob_avaliacao'] as const;
export type TipoPreco = (typeof TIPOS_DE_PRECO)[number];

/** O bot lista os serviços numa lista do WhatsApp: nome e descrição seguem os limites da linha. */
export const TAMANHO_MAXIMO_DO_NOME_DO_SERVICO = LIMITES_DO_WHATSAPP.tituloDaLinha;
export const TAMANHO_MAXIMO_DA_DESCRICAO_DO_SERVICO = LIMITES_DO_WHATSAPP.descricaoDaLinha;
export const DURACAO_MINIMA_EM_MINUTOS = 5;
export const DURACAO_MAXIMA_EM_MINUTOS = 1440;

export interface ServicoDaOficina {
  id: string;
  nome: string;
  descricao: string | null;
  tipoPreco: TipoPreco;
  precoCentavos: number | null;
  duracaoEstimadaMinutos: number | null;
  ativo: boolean;
  servicoPadraoId: string | null;
}

export interface ServicoDoCatalogo {
  id: string;
  nicho: NichoOficina;
  nome: string;
  descricao: string | null;
  tipoPrecoSugerido: TipoPreco;
  duracaoEstimadaMinutosSugerida: number | null;
  /** Serviço da oficina criado a partir deste modelo, ou null se ainda não foi ativado. */
  servicoIdDaOficina: string | null;
}

/** Corpo do POST /servicos: com servicoPadraoId ativa do catálogo; sem ele, cria um serviço próprio. */
export interface DadosDoNovoServico {
  servicoPadraoId?: string;
  nome?: string;
  descricao?: string | null;
  tipoPreco?: string;
  precoCentavos?: number | null;
  duracaoEstimadaMinutos?: number | null;
}

/** Corpo do PATCH /servicos/:id. Campo ausente não muda. */
export interface AlteracoesDoServico {
  nome?: string;
  descricao?: string | null;
  tipoPreco?: string;
  precoCentavos?: number | null;
  duracaoEstimadaMinutos?: number | null;
  ativo?: boolean;
}

interface EstadoDoServico {
  nome: string;
  descricao: string | null;
  tipoPreco: string;
  precoCentavos: number | null;
  duracaoEstimadaMinutos: number | null;
}

interface LinhaServico {
  id: string;
  nome: string;
  descricao: string | null;
  tipo_preco: TipoPreco;
  preco_centavos: number | null;
  duracao_estimada_minutos: number | null;
  ativo: boolean;
  servico_padrao_id: string | null;
}

const COLUNAS_DO_SERVICO = 'id, nome, descricao, tipo_preco, preco_centavos, duracao_estimada_minutos, ativo, servico_padrao_id';
const INDICE_NOME_UNICO = 'idx_servico_oficina_nome_unico';
const INDICE_MODELO_UNICO = 'idx_servico_oficina_padrao_unico';
const CODIGO_POSTGRES_VIOLACAO_DE_UNICIDADE = '23505';

export async function listarCatalogoPadrao(
  pool: PoolDeConexoes,
  oficinaId: string,
  filtro: { todos?: boolean } = {},
): Promise<ServicoDoCatalogo[]> {
  const resultado = await pool.query<{
    id: string;
    nicho: NichoOficina;
    nome: string;
    descricao: string | null;
    tipo_preco: TipoPreco;
    duracao_estimada_minutos: number | null;
    servico_id_da_oficina: string | null;
  }>(
    `SELECT servico_padrao.id, servico_padrao.nicho, servico_padrao.nome, servico_padrao.descricao,
            servico_padrao.tipo_preco, servico_padrao.duracao_estimada_minutos,
            servico.id AS servico_id_da_oficina
     FROM servico_padrao
     LEFT JOIN servico ON servico.servico_padrao_id = servico_padrao.id AND servico.oficina_id = $1
     WHERE $2::boolean
        OR servico_padrao.nicho = ANY (SELECT unnest(oficina.nichos) FROM oficina WHERE oficina.id = $1)
     ORDER BY servico_padrao.nicho, servico_padrao.nome`,
    [oficinaId, filtro.todos === true],
  );
  return resultado.rows.map((linha) => ({
    id: linha.id,
    nicho: linha.nicho,
    nome: linha.nome,
    descricao: linha.descricao,
    tipoPrecoSugerido: linha.tipo_preco,
    duracaoEstimadaMinutosSugerida: linha.duracao_estimada_minutos,
    servicoIdDaOficina: linha.servico_id_da_oficina,
  }));
}

export async function listarServicos(
  pool: PoolDeConexoes,
  oficinaId: string,
  filtro: { ativo?: boolean } = {},
): Promise<ServicoDaOficina[]> {
  const resultado = await pool.query<LinhaServico>(
    `SELECT ${COLUNAS_DO_SERVICO}
     FROM servico
     WHERE oficina_id = $1 AND ($2::boolean IS NULL OR ativo = $2)
     ORDER BY lower(nome), nome`,
    [oficinaId, filtro.ativo ?? null],
  );
  return resultado.rows.map(paraServicoDaOficina);
}

/**
 * Cria um serviço da oficina: ativando um modelo do catálogo (copia nome, descrição,
 * tipo e duração; os campos enviados substituem os do modelo) ou do zero.
 * Lança ErroDeValidacao (400) e ErroDeConflito (409: nome repetido ou modelo já ativado).
 */
export async function criarServico(pool: PoolDeConexoes, oficinaId: string, dados: DadosDoNovoServico): Promise<ServicoDaOficina> {
  let estadoBase: EstadoDoServico;
  let servicoPadraoId: string | null = null;

  if (dados.servicoPadraoId !== undefined) {
    const modelo = ehUuid(dados.servicoPadraoId)
      ? (
          await pool.query<{ id: string; nome: string; descricao: string | null; tipo_preco: TipoPreco; duracao_estimada_minutos: number | null }>(
            'SELECT id, nome, descricao, tipo_preco, duracao_estimada_minutos FROM servico_padrao WHERE id = $1',
            [dados.servicoPadraoId],
          )
        ).rows[0]
      : undefined;
    if (!modelo) {
      throw new ErroDeValidacao(`Serviço do catálogo não encontrado: "${dados.servicoPadraoId}"`);
    }
    servicoPadraoId = modelo.id;
    // O preço nunca vem do modelo: o catálogo só sugere tipo e duração.
    estadoBase = {
      nome: modelo.nome,
      descricao: modelo.descricao,
      tipoPreco: modelo.tipo_preco,
      precoCentavos: null,
      duracaoEstimadaMinutos: modelo.duracao_estimada_minutos,
    };
  } else {
    if (dados.nome === undefined || dados.tipoPreco === undefined) {
      throw new ErroDeValidacao('Informe o nome e o tipo de preço do serviço, ou o servicoPadraoId para ativar um serviço do catálogo');
    }
    estadoBase = { nome: '', descricao: null, tipoPreco: '', precoCentavos: null, duracaoEstimadaMinutos: null };
  }

  const estadoFinal = validarEstadoDoServico({
    nome: dados.nome ?? estadoBase.nome,
    descricao: dados.descricao !== undefined ? dados.descricao : estadoBase.descricao,
    tipoPreco: dados.tipoPreco ?? estadoBase.tipoPreco,
    precoCentavos: dados.precoCentavos ?? estadoBase.precoCentavos,
    duracaoEstimadaMinutos: dados.duracaoEstimadaMinutos !== undefined ? dados.duracaoEstimadaMinutos : estadoBase.duracaoEstimadaMinutos,
  });

  try {
    const resultado = await pool.query<LinhaServico>(
      `INSERT INTO servico (oficina_id, servico_padrao_id, nome, descricao, tipo_preco, preco_centavos, duracao_estimada_minutos)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING ${COLUNAS_DO_SERVICO}`,
      [
        oficinaId,
        servicoPadraoId,
        estadoFinal.nome,
        estadoFinal.descricao,
        estadoFinal.tipoPreco,
        estadoFinal.precoCentavos,
        estadoFinal.duracaoEstimadaMinutos,
      ],
    );
    return paraServicoDaOficina(resultado.rows[0]!);
  } catch (erro) {
    throw traduzirViolacaoDeUnicidade(erro, estadoFinal.nome);
  }
}

/**
 * Altera um serviço da oficina. Devolve null se o id não é UUID, se o serviço não
 * existe ou é de outra oficina. As regras de tipo de preço valem sobre o estado final:
 * mudar para sob_avaliacao apaga o preço; fixo e a_partir_de exigem preço.
 */
export async function atualizarServico(
  pool: PoolDeConexoes,
  oficinaId: string,
  servicoId: string,
  alteracoes: AlteracoesDoServico,
): Promise<ServicoDaOficina | null> {
  if (!ehUuid(servicoId)) {
    return null;
  }

  try {
    return await executarEmTransacao(pool, async (conexao) => {
      const resultadoAtual = await conexao.query<LinhaServico>(
        `SELECT ${COLUNAS_DO_SERVICO} FROM servico WHERE oficina_id = $1 AND id = $2 FOR UPDATE`,
        [oficinaId, servicoId],
      );
      const atual = resultadoAtual.rows[0];
      if (!atual) {
        return null;
      }

      const tipoPrecoFinal = alteracoes.tipoPreco ?? atual.tipo_preco;
      let precoFinal: number | null;
      if (tipoPrecoFinal === 'sob_avaliacao') {
        if (alteracoes.precoCentavos !== undefined && alteracoes.precoCentavos !== null) {
          throw new ErroDeValidacao('Serviço "sob avaliação" não tem preço: não envie precoCentavos');
        }
        precoFinal = null; // mudar para sob_avaliacao apaga o preço
      } else {
        precoFinal = alteracoes.precoCentavos !== undefined ? alteracoes.precoCentavos : atual.preco_centavos;
      }

      const estadoFinal = validarEstadoDoServico({
        nome: alteracoes.nome ?? atual.nome,
        descricao: alteracoes.descricao !== undefined ? alteracoes.descricao : atual.descricao,
        tipoPreco: tipoPrecoFinal,
        precoCentavos: precoFinal,
        duracaoEstimadaMinutos:
          alteracoes.duracaoEstimadaMinutos !== undefined ? alteracoes.duracaoEstimadaMinutos : atual.duracao_estimada_minutos,
      });

      const resultado = await conexao.query<LinhaServico>(
        `UPDATE servico
         SET nome = $3, descricao = $4, tipo_preco = $5, preco_centavos = $6, duracao_estimada_minutos = $7, ativo = $8
         WHERE oficina_id = $1 AND id = $2
         RETURNING ${COLUNAS_DO_SERVICO}`,
        [
          oficinaId,
          servicoId,
          estadoFinal.nome,
          estadoFinal.descricao,
          estadoFinal.tipoPreco,
          estadoFinal.precoCentavos,
          estadoFinal.duracaoEstimadaMinutos,
          alteracoes.ativo ?? atual.ativo,
        ],
      );
      return paraServicoDaOficina(resultado.rows[0]!);
    });
  } catch (erro) {
    throw traduzirViolacaoDeUnicidade(erro, alteracoes.nome?.trim() ?? '');
  }
}

/** Regras sobre o estado final do serviço. Lança ErroDeValidacao com mensagem clara. */
function validarEstadoDoServico(estado: EstadoDoServico): EstadoDoServico & { tipoPreco: TipoPreco } {
  const nome = estado.nome.trim();
  const tamanhoDoNome = [...nome].length; // como no WhatsApp: emoji conta como um caractere
  if (tamanhoDoNome === 0 || tamanhoDoNome > TAMANHO_MAXIMO_DO_NOME_DO_SERVICO) {
    throw new ErroDeValidacao(
      `O nome do serviço precisa ter de 1 a ${TAMANHO_MAXIMO_DO_NOME_DO_SERVICO} caracteres (tem ${tamanhoDoNome}): é o limite do título na lista do WhatsApp`,
    );
  }

  const descricao = estado.descricao?.trim() || null;
  if (descricao !== null && [...descricao].length > TAMANHO_MAXIMO_DA_DESCRICAO_DO_SERVICO) {
    throw new ErroDeValidacao(
      `A descrição do serviço pode ter até ${TAMANHO_MAXIMO_DA_DESCRICAO_DO_SERVICO} caracteres (tem ${[...descricao].length}): é o limite na lista do WhatsApp`,
    );
  }

  if (!(TIPOS_DE_PRECO as readonly string[]).includes(estado.tipoPreco)) {
    throw new ErroDeValidacao(`Tipo de preço inválido: "${estado.tipoPreco}". Use ${TIPOS_DE_PRECO.join(', ')}`);
  }
  const tipoPreco = estado.tipoPreco as TipoPreco;

  if (tipoPreco === 'sob_avaliacao') {
    if (estado.precoCentavos !== null) {
      throw new ErroDeValidacao('Serviço "sob avaliação" não tem preço: não envie precoCentavos');
    }
  } else if (estado.precoCentavos === null || !Number.isSafeInteger(estado.precoCentavos) || estado.precoCentavos < 0) {
    throw new ErroDeValidacao(
      `O tipo de preço "${tipoPreco}" exige precoCentavos: valor em centavos, inteiro e maior ou igual a 0 (ex.: 5000 para R$ 50,00)`,
    );
  }

  const duracao = estado.duracaoEstimadaMinutos;
  if (duracao !== null && (!Number.isInteger(duracao) || duracao < DURACAO_MINIMA_EM_MINUTOS || duracao > DURACAO_MAXIMA_EM_MINUTOS)) {
    throw new ErroDeValidacao(
      `A duração estimada precisa ser um inteiro de ${DURACAO_MINIMA_EM_MINUTOS} a ${DURACAO_MAXIMA_EM_MINUTOS} minutos, ou nula`,
    );
  }

  return { nome, descricao, tipoPreco, precoCentavos: estado.precoCentavos, duracaoEstimadaMinutos: duracao };
}

function traduzirViolacaoDeUnicidade(erro: unknown, nomeDoServico: string): unknown {
  const erroDoPostgres = erro as { code?: string; constraint?: string };
  if (erroDoPostgres.code !== CODIGO_POSTGRES_VIOLACAO_DE_UNICIDADE) {
    return erro;
  }
  if (erroDoPostgres.constraint === INDICE_NOME_UNICO) {
    return new ErroDeConflito(`Já existe um serviço com o nome "${nomeDoServico}" nesta oficina`);
  }
  if (erroDoPostgres.constraint === INDICE_MODELO_UNICO) {
    return new ErroDeConflito('Este serviço do catálogo já foi ativado nesta oficina');
  }
  return erro;
}

function paraServicoDaOficina(linha: LinhaServico): ServicoDaOficina {
  return {
    id: linha.id,
    nome: linha.nome,
    descricao: linha.descricao,
    tipoPreco: linha.tipo_preco,
    precoCentavos: linha.preco_centavos,
    duracaoEstimadaMinutos: linha.duracao_estimada_minutos,
    ativo: linha.ativo,
    servicoPadraoId: linha.servico_padrao_id,
  };
}
