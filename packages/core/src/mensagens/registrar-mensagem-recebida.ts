import { executarEmTransacao, type ConexaoDoBanco, type PoolDeConexoes } from '@oficinabot/banco';

export interface DadosMensagemRecebida {
  phoneNumberId: string;
  telefoneWhatsapp: string;
  nomePerfil: string | null;
  whatsappMessageId: string;
  tipo: string;
  conteudoTexto: string | null;
  recebidaEm: Date;
}

export type ResultadoRegistroMensagem =
  | {
      situacao: 'registrada';
      oficinaId: string;
      clienteId: string;
      conversaId: string;
      mensagemId: string;
      /** oficina.bot_ativo lido junto com a oficina: false = bot pausado, não responder. */
      botAtivo: boolean;
    }
  | {
      situacao: 'duplicada';
      /** A decisão de resposta ainda não foi marcada (resposta_decidida_em nulo). */
      respostaPendente: boolean;
      oficinaId: string;
      clienteId: string;
      conversaId: string;
      mensagemId: string;
    }
  | { situacao: 'oficina_nao_encontrada' };

/**
 * Grava a mensagem que o cliente mandou, criando cliente e conversa se for preciso.
 *
 * Idempotente: a mesma whatsapp_message_id é gravada uma vez só, mesmo com o
 * webhook repetido pela Meta ou com dois jobs iguais rodando ao mesmo tempo.
 *
 * O chamador decide a resposta quando a situação for "registrada" ou "duplicada"
 * com respostaPendente (a decisão anterior não chegou a ser marcada, por exemplo
 * porque o enfileiramento falhou), e marca a decisão com marcarRespostaDecidida.
 */
export async function registrarMensagemRecebida(
  pool: PoolDeConexoes,
  mensagem: DadosMensagemRecebida,
): Promise<ResultadoRegistroMensagem> {
  return executarEmTransacao(pool, async (conexao) => {
    const oficina = await buscarOficinaAtivaPeloPhoneNumberId(conexao, mensagem.phoneNumberId);
    if (!oficina) {
      return { situacao: 'oficina_nao_encontrada' };
    }
    const { oficinaId, botAtivo } = oficina;

    // Serializa o processamento das mensagens de um mesmo cliente: evita duas
    // conversas abertas criadas em paralelo e torna a checagem abaixo segura.
    await conexao.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
      `${oficinaId}:${mensagem.telefoneWhatsapp}`,
    ]);

    const mensagemExistente = await buscarMensagemJaRegistrada(conexao, oficinaId, mensagem.whatsappMessageId);
    if (mensagemExistente) {
      return mensagemExistente;
    }

    const clienteId = await obterOuCriarCliente(conexao, oficinaId, mensagem.telefoneWhatsapp, mensagem.nomePerfil);
    const conversaId = await obterOuCriarConversaAberta(conexao, oficinaId, clienteId);

    // ON CONFLICT é a última barreira: a constraint UNIQUE decide de vez.
    const resultadoInsercao = await conexao.query<{ id: string }>(
      `INSERT INTO mensagem
         (oficina_id, conversa_id, whatsapp_message_id, direcao, autor, tipo, conteudo_texto, criado_em)
       VALUES ($1, $2, $3, 'entrada', 'cliente', $4, $5, $6)
       ON CONFLICT (whatsapp_message_id) DO NOTHING
       RETURNING id`,
      [oficinaId, conversaId, mensagem.whatsappMessageId, mensagem.tipo, mensagem.conteudoTexto, mensagem.recebidaEm],
    );
    const mensagemInserida = resultadoInsercao.rows[0];
    if (!mensagemInserida) {
      // Gravada por outro processo entre a checagem e o INSERT: devolve a que ficou.
      const mensagemGravadaPorOutro = await buscarMensagemJaRegistrada(conexao, oficinaId, mensagem.whatsappMessageId);
      if (!mensagemGravadaPorOutro) {
        throw new Error(`Mensagem ${mensagem.whatsappMessageId} em conflito, mas não encontrada`);
      }
      return mensagemGravadaPorOutro;
    }

    await atualizarJanelaDaConversa(conexao, conversaId, mensagem.recebidaEm);

    return { situacao: 'registrada', oficinaId, clienteId, conversaId, mensagemId: mensagemInserida.id, botAtivo };
  });
}

async function buscarOficinaAtivaPeloPhoneNumberId(
  conexao: ConexaoDoBanco,
  phoneNumberId: string,
): Promise<{ oficinaId: string; botAtivo: boolean } | null> {
  const resultado = await conexao.query<{ id: string; bot_ativo: boolean }>(
    'SELECT id, bot_ativo FROM oficina WHERE whatsapp_phone_number_id = $1 AND ativa',
    [phoneNumberId],
  );
  const oficina = resultado.rows[0];
  return oficina ? { oficinaId: oficina.id, botAtivo: oficina.bot_ativo } : null;
}

/**
 * A mensagem já gravada, com o que o worker precisa para retomar a resposta.
 * Só uma mensagem de entrada desta oficina pode ter resposta pendente.
 */
async function buscarMensagemJaRegistrada(
  conexao: ConexaoDoBanco,
  oficinaId: string,
  whatsappMessageId: string,
): Promise<Extract<ResultadoRegistroMensagem, { situacao: 'duplicada' }> | null> {
  const resultado = await conexao.query<{
    mensagem_id: string;
    oficina_id: string;
    conversa_id: string;
    cliente_id: string;
    direcao: 'entrada' | 'saida';
    resposta_decidida_em: Date | null;
  }>(
    `SELECT mensagem.id AS mensagem_id, mensagem.oficina_id, mensagem.conversa_id, conversa.cliente_id,
            mensagem.direcao, mensagem.resposta_decidida_em
     FROM mensagem
     JOIN conversa ON conversa.id = mensagem.conversa_id
     WHERE mensagem.whatsapp_message_id = $1`,
    [whatsappMessageId],
  );
  const existente = resultado.rows[0];
  if (!existente) {
    return null;
  }
  return {
    situacao: 'duplicada',
    respostaPendente: existente.direcao === 'entrada' && existente.oficina_id === oficinaId && existente.resposta_decidida_em === null,
    oficinaId: existente.oficina_id,
    clienteId: existente.cliente_id,
    conversaId: existente.conversa_id,
    mensagemId: existente.mensagem_id,
  };
}

/**
 * Marca que a resposta à mensagem recebida foi decidida (enfileirada, ou decidido
 * não responder). Depois disso, uma repetição do webhook não decide de novo.
 * Devolve false se a mensagem não é desta oficina ou já estava marcada.
 */
export async function marcarRespostaDecidida(
  executor: PoolDeConexoes | ConexaoDoBanco,
  oficinaId: string,
  mensagemId: string,
): Promise<boolean> {
  const resultado = await executor.query(
    `UPDATE mensagem SET resposta_decidida_em = now()
     WHERE oficina_id = $1 AND id = $2 AND direcao = 'entrada' AND resposta_decidida_em IS NULL`,
    [oficinaId, mensagemId],
  );
  return (resultado.rowCount ?? 0) > 0;
}

async function obterOuCriarCliente(
  conexao: ConexaoDoBanco,
  oficinaId: string,
  telefoneWhatsapp: string,
  nomePerfil: string | null,
): Promise<string> {
  // O nome do perfil só preenche um nome vazio: não sobrescreve o que a oficina corrigiu.
  const resultado = await conexao.query<{ id: string }>(
    `INSERT INTO cliente (oficina_id, telefone_whatsapp, nome)
     VALUES ($1, $2, $3)
     ON CONFLICT (oficina_id, telefone_whatsapp)
       DO UPDATE SET nome = COALESCE(cliente.nome, EXCLUDED.nome)
     RETURNING id`,
    [oficinaId, telefoneWhatsapp, nomePerfil],
  );
  return resultado.rows[0]!.id;
}

async function obterOuCriarConversaAberta(
  conexao: ConexaoDoBanco,
  oficinaId: string,
  clienteId: string,
): Promise<string> {
  const conversaExistente = await conexao.query<{ id: string }>(
    `SELECT id FROM conversa
     WHERE oficina_id = $1 AND cliente_id = $2 AND encerrada_em IS NULL
     ORDER BY criado_em DESC
     LIMIT 1`,
    [oficinaId, clienteId],
  );
  if (conversaExistente.rows[0]) {
    return conversaExistente.rows[0].id;
  }

  const conversaNova = await conexao.query<{ id: string }>(
    'INSERT INTO conversa (oficina_id, cliente_id) VALUES ($1, $2) RETURNING id',
    [oficinaId, clienteId],
  );
  return conversaNova.rows[0]!.id;
}

/** Janela de 24h da Meta: conta a partir da última mensagem do cliente. Nunca recua. */
async function atualizarJanelaDaConversa(conexao: ConexaoDoBanco, conversaId: string, recebidaEm: Date): Promise<void> {
  await conexao.query(
    `UPDATE conversa
     SET ultima_mensagem_em = GREATEST(ultima_mensagem_em, $2::timestamptz),
         janela_atendimento_expira_em = GREATEST(janela_atendimento_expira_em, $2::timestamptz + interval '24 hours')
     WHERE id = $1`,
    [conversaId, recebidaEm],
  );
}
