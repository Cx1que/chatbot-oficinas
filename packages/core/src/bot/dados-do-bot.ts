import type { PoolDeConexoes } from '@oficinabot/banco';
import { listarServicos } from '../servicos/servicos.ts';
import type { ContextoDaEtapa, ConversaParaOBot, OficinaParaOBot } from './responder-mensagem-do-bot.ts';

// Carrega o que responderMensagemDoBot precisa e grava o novo estado da conversa.
// Isolamento por oficina: assinatura (pool, oficinaId, ...) e oficina_id no WHERE de cada consulta.

export interface DadosParaOBot {
  oficina: OficinaParaOBot;
  conversa: ConversaParaOBot;
}

interface LinhaOficinaDoBot {
  nome: string;
  mensagem_boas_vindas: string | null;
  tem_pneus_cadastrados: boolean;
}

interface LinhaConversaDoBot {
  etapa_atual: string | null;
  contexto_etapa: ContextoDaEtapa;
}

/** null se a oficina ou a conversa não existir (ou a conversa for de outra oficina). */
export async function carregarDadosParaOBot(
  pool: PoolDeConexoes,
  oficinaId: string,
  conversaId: string,
): Promise<DadosParaOBot | null> {
  const resultadoOficina = await pool.query<LinhaOficinaDoBot>(
    `SELECT nome,
            mensagem_boas_vindas,
            EXISTS (SELECT 1 FROM pneu_estoque WHERE oficina_id = $1) AS tem_pneus_cadastrados
       FROM oficina
      WHERE id = $1`,
    [oficinaId],
  );
  const resultadoConversa = await pool.query<LinhaConversaDoBot>(
    `SELECT etapa_atual, contexto_etapa FROM conversa WHERE id = $2 AND oficina_id = $1`,
    [oficinaId, conversaId],
  );
  const linhaOficina = resultadoOficina.rows[0];
  const linhaConversa = resultadoConversa.rows[0];
  if (!linhaOficina || !linhaConversa) {
    return null;
  }
  // Serviços ativos, ordenados por nome: preço e duração lidos do banco a cada mensagem (#11).
  const servicosAtivos = await listarServicos(pool, oficinaId, { ativo: true });
  return {
    oficina: {
      nome: linhaOficina.nome,
      mensagemBoasVindas: linhaOficina.mensagem_boas_vindas,
      temPneusCadastrados: linhaOficina.tem_pneus_cadastrados,
      servicosAtivos: servicosAtivos.map((servico) => ({
        id: servico.id,
        nome: servico.nome,
        descricao: servico.descricao,
        tipoPreco: servico.tipoPreco,
        precoCentavos: servico.precoCentavos,
        duracaoEstimadaMinutos: servico.duracaoEstimadaMinutos,
      })),
    },
    conversa: { etapaAtual: linhaConversa.etapa_atual, contextoEtapa: linhaConversa.contexto_etapa },
  };
}

/** Grava etapa_atual e contexto_etapa. Devolve false se a conversa não for desta oficina. */
export async function gravarEtapaDaConversa(
  pool: PoolDeConexoes,
  oficinaId: string,
  conversaId: string,
  novaEtapa: string,
  novoContexto: ContextoDaEtapa,
): Promise<boolean> {
  const resultado = await pool.query(
    `UPDATE conversa SET etapa_atual = $3, contexto_etapa = $4 WHERE id = $2 AND oficina_id = $1`,
    [oficinaId, conversaId, novaEtapa, JSON.stringify(novoContexto)],
  );
  return resultado.rowCount === 1;
}
