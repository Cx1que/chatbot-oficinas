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
  | { situacao: 'registrada'; oficinaId: string; clienteId: string; conversaId: string; mensagemId: string }
  | { situacao: 'duplicada' }
  | { situacao: 'oficina_nao_encontrada' };

/**
 * Grava a mensagem que o cliente mandou, criando cliente e conversa se for preciso.
 *
 * Idempotente: a mesma whatsapp_message_id é gravada uma vez só, mesmo com o
 * webhook repetido pela Meta ou com dois jobs iguais rodando ao mesmo tempo.
 * O chamador só deve reagir (responder, notificar) quando a situação for "registrada".
 */
export async function registrarMensagemRecebida(
  pool: PoolDeConexoes,
  mensagem: DadosMensagemRecebida,
): Promise<ResultadoRegistroMensagem> {
  return executarEmTransacao(pool, async (conexao) => {
    const oficinaId = await buscarOficinaAtivaPeloPhoneNumberId(conexao, mensagem.phoneNumberId);
    if (!oficinaId) {
      return { situacao: 'oficina_nao_encontrada' };
    }

    // Serializa o processamento das mensagens de um mesmo cliente: evita duas
    // conversas abertas criadas em paralelo e torna a checagem abaixo segura.
    await conexao.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
      `${oficinaId}:${mensagem.telefoneWhatsapp}`,
    ]);

    if (await mensagemJaRegistrada(conexao, mensagem.whatsappMessageId)) {
      return { situacao: 'duplicada' };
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
      return { situacao: 'duplicada' };
    }

    await atualizarJanelaDaConversa(conexao, conversaId, mensagem.recebidaEm);

    return { situacao: 'registrada', oficinaId, clienteId, conversaId, mensagemId: mensagemInserida.id };
  });
}

async function buscarOficinaAtivaPeloPhoneNumberId(
  conexao: ConexaoDoBanco,
  phoneNumberId: string,
): Promise<string | null> {
  const resultado = await conexao.query<{ id: string }>(
    'SELECT id FROM oficina WHERE whatsapp_phone_number_id = $1 AND ativa',
    [phoneNumberId],
  );
  return resultado.rows[0]?.id ?? null;
}

async function mensagemJaRegistrada(conexao: ConexaoDoBanco, whatsappMessageId: string): Promise<boolean> {
  const resultado = await conexao.query('SELECT 1 FROM mensagem WHERE whatsapp_message_id = $1', [whatsappMessageId]);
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
