import type { PoolDeConexoes } from '@oficinabot/banco';
import { ErroDeConflito } from '../erros.ts';
import { ehUuid } from '../identificadores.ts';
import { criarAgendamento } from './agendamentos.ts';
import { STATUS_QUE_OCUPAM_VAGA } from './horarios-disponiveis.ts';

// Gravação do agendamento pelo bot (issue #13). O worker chama esta função ANTES de chamar o
// bot, só para o clique em "Confirmar" (agendar:confirmar:...), e entrega o resultado ao bot
// como dado: o bot continua puro e só monta a mensagem.
//
// Idempotência: agendamento.mensagem_confirmacao_id (UNIQUE) guarda a mensagem do clique.
// A repetição do job de decisão (o processo caiu depois de gravar) encontra o agendamento
// já criado e responde a mesma coisa; o jobId do envio impede a segunda resposta.

export type SituacaoDaConfirmacao = 'criado' | 'ja_agendado' | 'indisponivel' | 'servico_indisponivel';

export type ResultadoDaConfirmacaoDoAgendamento =
  /** criado: por esta mensagem (agora ou numa execução anterior). ja_agendado: o cliente já tinha esse serviço nesse início (toque duplo). */
  | { situacao: 'criado' | 'ja_agendado'; agendamento: { id: string; inicio: Date; fim: Date } }
  /** O horário não cabe mais (ocupado, passou ou saiu da agenda). */
  | { situacao: 'indisponivel' }
  /** O serviço não existe mais, foi desativado ou é de outra oficina. */
  | { situacao: 'servico_indisponivel' };

export interface ConfirmacaoDoAgendamentoPeloBot {
  conversaId: string;
  /** mensagem.id do clique em "Confirmar" (a mais nova do grupo). */
  mensagemId: string;
  servicoId: string;
  inicio: Date;
  /** Padrão: o instante atual. */
  agora?: Date;
}

interface LinhaDoAgendamentoExistente {
  id: string;
  inicio: Date;
  fim: Date;
}

/**
 * Grava o agendamento do clique em "Confirmar", nesta ordem:
 * 1. já existe agendamento desta mensagem → "criado" com ele (repetição do job);
 * 2. o cliente da conversa já tem agendamento que ocupa vaga desse serviço nesse início → "ja_agendado";
 * 3. senão, criarAgendamento (origem 'bot', cliente da conversa, a agenda travada e revalidada):
 *    "criado"; horário que não cabe → "indisponivel"; serviço inativo → "servico_indisponivel".
 * Lança erro se a conversa ou a mensagem não forem da oficina.
 */
export async function confirmarAgendamentoDoBot(
  pool: PoolDeConexoes,
  oficinaId: string,
  confirmacao: ConfirmacaoDoAgendamentoPeloBot,
): Promise<ResultadoDaConfirmacaoDoAgendamento> {
  const { conversaId, mensagemId, servicoId, inicio } = confirmacao;
  const resultadoConversa = await pool.query<{ cliente_id: string }>(
    `SELECT conversa.cliente_id
       FROM conversa
       JOIN mensagem ON mensagem.conversa_id = conversa.id AND mensagem.oficina_id = conversa.oficina_id
      WHERE conversa.oficina_id = $1 AND conversa.id = $2 AND mensagem.id = $3`,
    [oficinaId, conversaId, mensagemId],
  );
  const clienteId = resultadoConversa.rows[0]?.cliente_id;
  if (clienteId === undefined) {
    throw new Error(`Mensagem ${mensagemId} não encontrada na conversa ${conversaId} da oficina ${oficinaId}`);
  }

  const daMesmaMensagem = await buscarAgendamentoDaMensagem(pool, oficinaId, mensagemId);
  if (daMesmaMensagem !== null) {
    return { situacao: 'criado', agendamento: daMesmaMensagem };
  }
  if (!ehUuid(servicoId) || !(await servicoEstaAtivo(pool, oficinaId, servicoId))) {
    return { situacao: 'servico_indisponivel' };
  }
  const jaAgendado = await pool.query<LinhaDoAgendamentoExistente>(
    `SELECT id, inicio, fim
       FROM agendamento
      WHERE oficina_id = $1 AND cliente_id = $2 AND servico_id = $3 AND inicio = $4
        AND status = ANY($5::status_agendamento[])
      ORDER BY criado_em
      LIMIT 1`,
    [oficinaId, clienteId, servicoId, inicio, STATUS_QUE_OCUPAM_VAGA],
  );
  if (jaAgendado.rows[0]) {
    return { situacao: 'ja_agendado', agendamento: jaAgendado.rows[0] };
  }

  try {
    const agendamento = await criarAgendamento(pool, oficinaId, {
      clienteId,
      servicoId,
      inicio,
      origem: 'bot',
      mensagemConfirmacaoId: mensagemId,
      ...(confirmacao.agora !== undefined ? { agora: confirmacao.agora } : {}),
    });
    return { situacao: 'criado', agendamento: { id: agendamento.id, inicio: agendamento.inicio, fim: agendamento.fim } };
  } catch (erro) {
    if (erro instanceof ErroDeConflito) {
      return { situacao: 'indisponivel' };
    }
    // Duas execuções da mesma mensagem ao mesmo tempo: a UNIQUE barrou a segunda; vale o da primeira.
    if (ehViolacaoDaMensagemDeConfirmacao(erro)) {
      const criadoPelaOutra = await buscarAgendamentoDaMensagem(pool, oficinaId, mensagemId);
      if (criadoPelaOutra !== null) {
        return { situacao: 'criado', agendamento: criadoPelaOutra };
      }
    }
    throw erro;
  }
}

async function buscarAgendamentoDaMensagem(pool: PoolDeConexoes, oficinaId: string, mensagemId: string): Promise<LinhaDoAgendamentoExistente | null> {
  const resultado = await pool.query<LinhaDoAgendamentoExistente>(
    'SELECT id, inicio, fim FROM agendamento WHERE oficina_id = $1 AND mensagem_confirmacao_id = $2',
    [oficinaId, mensagemId],
  );
  return resultado.rows[0] ?? null;
}

async function servicoEstaAtivo(pool: PoolDeConexoes, oficinaId: string, servicoId: string): Promise<boolean> {
  const resultado = await pool.query('SELECT 1 FROM servico WHERE oficina_id = $1 AND id = $2 AND ativo', [oficinaId, servicoId]);
  return resultado.rowCount === 1;
}

function ehViolacaoDaMensagemDeConfirmacao(erro: unknown): boolean {
  return (
    typeof erro === 'object' &&
    erro !== null &&
    (erro as { code?: string }).code === '23505' &&
    String((erro as { constraint?: string }).constraint ?? '').includes('mensagem_confirmacao_id')
  );
}
