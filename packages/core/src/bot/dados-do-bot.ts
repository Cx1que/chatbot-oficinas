import type { PoolDeConexoes } from '@oficinabot/banco';
import { listarBloqueiosNoPeriodo, somarDias } from '../agenda/bloqueios.ts';
import { dataEHorarioNoFusoDaOficina, instanteNoFusoDaOficina } from '../agenda/fuso-horario.ts';
import { buscarHorariosDeFuncionamento } from '../agenda/horarios-funcionamento.ts';
import { listarPneus } from '../pneus/pneus.ts';
import { listarServicos } from '../servicos/servicos.ts';
import type { InformacoesDaOficina } from './fluxo-informacoes.ts';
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
  endereco: string | null;
  formas_pagamento: string | null;
  fuso_horario: string;
}

interface LinhaConversaDoBot {
  etapa_atual: string | null;
  contexto_etapa: ContextoDaEtapa;
}

/** A mensagem recebida, já gravada, para a qual o bot vai responder. */
export interface MensagemParaCarregarOBot extends Pick<MensagemParaOBot, 'conteudoTexto' | 'idDaOpcaoEscolhida' | 'recebidaEm'> {
  /** mensagem.id da mensagem recebida. */
  mensagemId: string;
}

/**
 * null se a oficina ou a conversa não existir (ou a conversa for de outra oficina).
 * A mensagem decide o que mais carregar: os pneus só quando o texto traz uma medida (#12)
 * e o instante da mensagem anterior do cliente (#97). As informações da oficina (#15) vêm
 * sempre: são consultas pequenas, e a resposta fora do horário (#17) também vai usá-las.
 */
export async function carregarDadosParaOBot(
  pool: PoolDeConexoes,
  oficinaId: string,
  conversaId: string,
  mensagem: MensagemParaCarregarOBot,
): Promise<DadosParaOBot | null> {
  const resultadoOficina = await pool.query<LinhaOficinaDoBot>(
    `SELECT nome,
            mensagem_boas_vindas,
            endereco,
            formas_pagamento,
            fuso_horario,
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
  const mensagemAnteriorDoClienteEm = await buscarMensagemAnteriorDoClienteEm(pool, oficinaId, conversaId, mensagem);
  const informacoes = await carregarInformacoesDaOficina(pool, oficinaId, linhaOficina, mensagem.recebidaEm);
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
      informacoes,
    },
    conversa: {
      etapaAtual: linhaConversa.etapa_atual,
      contextoEtapa: linhaConversa.contexto_etapa,
      mensagemAnteriorDoClienteEm,
    },
  };
}

/**
 * Endereço, formas de pagamento, fuso, a semana e os bloqueios que se cruzam com o dia local
 * de hoje da oficina (de 00:00 de hoje a 00:00 de amanhã no fuso dela). Do bloqueio vão só
 * o início e o fim: o motivo é interno e nunca chega ao cliente.
 */
async function carregarInformacoesDaOficina(
  pool: PoolDeConexoes,
  oficinaId: string,
  linhaOficina: LinhaOficinaDoBot,
  agora: Date,
): Promise<InformacoesDaOficina> {
  const fusoHorario = linhaOficina.fuso_horario;
  const hoje = dataEHorarioNoFusoDaOficina(agora, fusoHorario).data;
  const inicioDeHoje = instanteNoFusoDaOficina(hoje, '00:00', fusoHorario);
  const inicioDeAmanha = instanteNoFusoDaOficina(somarDias(hoje, 1), '00:00', fusoHorario);
  const semana = await buscarHorariosDeFuncionamento(pool, oficinaId);
  const bloqueiosDeHoje = await listarBloqueiosNoPeriodo(pool, oficinaId, inicioDeHoje, inicioDeAmanha);
  return {
    endereco: linhaOficina.endereco,
    formasPagamento: linhaOficina.formas_pagamento,
    fusoHorario,
    semana,
    bloqueiosDeHoje: bloqueiosDeHoje.map((bloqueio) => ({ inicio: bloqueio.inicio, fim: bloqueio.fim })),
  };
}

/**
 * Instante da mensagem de entrada do cliente anterior a esta, na mesma conversa (#97).
 * Não usa conversa.ultima_mensagem_em, que já foi atualizada com a mensagem atual ao gravá-la.
 * Ignora a própria mensagem (pelo id) e as mensagens de saída do bot, e só olha para trás no
 * tempo, o que vale também para a duplicada com resposta pendente e para a entregue fora de ordem.
 */
async function buscarMensagemAnteriorDoClienteEm(
  pool: PoolDeConexoes,
  oficinaId: string,
  conversaId: string,
  mensagem: MensagemParaCarregarOBot,
): Promise<Date | null> {
  const resultado = await pool.query<{ anterior_em: Date | null }>(
    `SELECT max(criado_em) AS anterior_em
       FROM mensagem
      WHERE oficina_id = $1
        AND conversa_id = $2
        AND direcao = 'entrada'
        AND id <> $3
        AND criado_em <= $4`,
    [oficinaId, conversaId, mensagem.mensagemId, mensagem.recebidaEm],
  );
  return resultado.rows[0]?.anterior_em ?? null;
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
