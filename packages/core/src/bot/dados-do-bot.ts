import type { PoolDeConexoes } from '@oficinabot/banco';
import { listarPneus } from '../pneus/pneus.ts';
import { listarServicos } from '../servicos/servicos.ts';
import { interpretarMedidaDoPneu, type PneusDaMedidaPedida } from './fluxo-pneus.ts';
import type { ContextoDaEtapa, ConversaParaOBot, MensagemParaOBot, OficinaParaOBot } from './responder-mensagem-do-bot.ts';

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

/**
 * null se a oficina ou a conversa não existir (ou a conversa for de outra oficina).
 * A mensagem decide o que mais carregar: os pneus só quando o texto traz uma medida (#12).
 */
export async function carregarDadosParaOBot(
  pool: PoolDeConexoes,
  oficinaId: string,
  conversaId: string,
  mensagem: Pick<MensagemParaOBot, 'conteudoTexto' | 'idDaOpcaoEscolhida'>,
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
  const pneusDaMedidaPedida = linhaOficina.tem_pneus_cadastrados ? await carregarPneusDaMedidaPedida(pool, oficinaId, mensagem) : null;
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
      pneusDaMedidaPedida,
    },
    conversa: { etapaAtual: linhaConversa.etapa_atual, contextoEtapa: linhaConversa.contexto_etapa },
  };
}

/** Pneus (inclusive zerados) da medida digitada; null se a mensagem não for texto com medida. */
async function carregarPneusDaMedidaPedida(
  pool: PoolDeConexoes,
  oficinaId: string,
  mensagem: Pick<MensagemParaOBot, 'conteudoTexto' | 'idDaOpcaoEscolhida'>,
): Promise<PneusDaMedidaPedida | null> {
  if (mensagem.idDaOpcaoEscolhida !== null || mensagem.conteudoTexto === null) {
    return null;
  }
  const medida = interpretarMedidaDoPneu(mensagem.conteudoTexto);
  if (medida === null) {
    return null;
  }
  const pneus = await listarPneus(pool, oficinaId, medida);
  return {
    medida,
    pneus: pneus.map((pneu) => ({ marca: pneu.marca, precoCentavos: pneu.precoCentavos, quantidade: pneu.quantidade })),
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
