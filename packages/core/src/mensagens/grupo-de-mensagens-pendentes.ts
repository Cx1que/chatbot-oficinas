import type { ConexaoDoBanco, PoolDeConexoes } from '@oficinabot/banco';

// Mensagens picadas (issue #18): o cliente manda "oi", "tudo bem?" e "quanto custa?" em
// seguida, e o bot responde uma vez só. Cada mensagem recebida agenda a sua decisão, e só a
// mais nova das pendentes da conversa responde, pelo grupo todo. A ordem é a do instante em
// que o cliente mandou (criado_em, que é o timestamp do WhatsApp); no empate, o id.

/** Mensagem de entrada com a resposta ainda não decidida. */
export interface MensagemPendenteDoGrupo {
  id: string;
  /** text, interactive, button, image, audio, sticker, reaction... */
  tipo: string;
  conteudoTexto: string | null;
  recebidaEm: Date;
}

export type GrupoParaDecidir =
  /** Já decidida, por um grupo anterior ou por uma repetição deste job. */
  | { situacao: 'ja_decidida' }
  /** Há uma mensagem pendente mais nova na conversa: a decisão dela responde por esta também. */
  | { situacao: 'aguardando_a_mais_nova' }
  /** Esta é a mais nova das pendentes: o grupo são as pendentes até ela, em ordem. */
  | { situacao: 'mais_nova'; mensagens: MensagemPendenteDoGrupo[] };

/**
 * Serializa as decisões de uma mesma conversa até o fim da transação: duas decisões nunca
 * montam o mesmo grupo ao mesmo tempo (nem leem e gravam a etapa e o contador juntas).
 */
export async function travarDecisoesDaConversa(conexao: ConexaoDoBanco, oficinaId: string, conversaId: string): Promise<void> {
  await conexao.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`decisao:${oficinaId}:${conversaId}`]);
}

/**
 * O que fazer com a decisão agendada pela mensagem mensagemId. Uma pendente mais nova adia a
 * decisão para ela (a agendada dela já existe); uma mais nova já decidida não adia, porque
 * chegou antes desta (webhook fora de ordem) e já foi respondida.
 */
export async function buscarGrupoParaDecidir(
  executor: PoolDeConexoes | ConexaoDoBanco,
  oficinaId: string,
  conversaId: string,
  mensagemId: string,
): Promise<GrupoParaDecidir> {
  const resultadoDaMensagem = await executor.query<{ resposta_decidida_em: Date | null }>(
    `SELECT resposta_decidida_em FROM mensagem
      WHERE oficina_id = $1 AND conversa_id = $2 AND id = $3 AND direcao = 'entrada'`,
    [oficinaId, conversaId, mensagemId],
  );
  const mensagem = resultadoDaMensagem.rows[0];
  if (!mensagem || mensagem.resposta_decidida_em !== null) {
    return { situacao: 'ja_decidida' };
  }

  const resultadoDasPendentes = await executor.query<{
    id: string;
    tipo: string;
    conteudo_texto: string | null;
    criado_em: Date;
    eh_mais_nova_que_a_agendada: boolean;
  }>(
    `SELECT pendente.id, pendente.tipo, pendente.conteudo_texto, pendente.criado_em,
            (pendente.criado_em, pendente.id) > (agendada.criado_em, agendada.id) AS eh_mais_nova_que_a_agendada
       FROM mensagem AS pendente
       JOIN mensagem AS agendada ON agendada.id = $3 AND agendada.oficina_id = $1
      WHERE pendente.oficina_id = $1
        AND pendente.conversa_id = $2
        AND pendente.direcao = 'entrada'
        AND pendente.resposta_decidida_em IS NULL
      ORDER BY pendente.criado_em, pendente.id`,
    [oficinaId, conversaId, mensagemId],
  );
  if (resultadoDasPendentes.rows.some((pendente) => pendente.eh_mais_nova_que_a_agendada)) {
    return { situacao: 'aguardando_a_mais_nova' };
  }
  return {
    situacao: 'mais_nova',
    mensagens: resultadoDasPendentes.rows.map((pendente) => ({
      id: pendente.id,
      tipo: pendente.tipo,
      conteudoTexto: pendente.conteudo_texto,
      recebidaEm: pendente.criado_em,
    })),
  };
}

/** Marca a decisão de todas as mensagens do grupo. Devolve quantas estavam pendentes. */
export async function marcarGrupoComoDecidido(
  executor: PoolDeConexoes | ConexaoDoBanco,
  oficinaId: string,
  idsDasMensagens: string[],
): Promise<number> {
  const resultado = await executor.query(
    `UPDATE mensagem SET resposta_decidida_em = now()
      WHERE oficina_id = $1 AND id = ANY($2::uuid[]) AND direcao = 'entrada' AND resposta_decidida_em IS NULL`,
    [oficinaId, idsDasMensagens],
  );
  return resultado.rowCount ?? 0;
}
