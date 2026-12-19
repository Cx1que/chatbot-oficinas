import type { ConexaoDoBanco, PoolDeConexoes } from '@oficinabot/banco';
import type { ResultadoDaConfirmacaoDoAgendamento } from '../agenda/agendamento-pelo-bot.ts';
import { buscarHorariosDisponiveis } from '../agenda/agendamentos.ts';
import { listarBloqueiosNoPeriodo, somarDias } from '../agenda/bloqueios.ts';
import { dataEHorarioNoFusoDaOficina, instanteNoFusoDaOficina } from '../agenda/fuso-horario.ts';
import { buscarHorariosDeFuncionamento } from '../agenda/horarios-funcionamento.ts';
import { listarPneus } from '../pneus/pneus.ts';
import { listarServicos } from '../servicos/servicos.ts';
import {
  DIAS_OFERECIDOS_PARA_AGENDAR,
  interpretarIdDeAgendamento,
  PREFIXO_DO_AGENDAMENTO,
  servicoDaOpcaoDeAgendamento,
  type AgendamentoParaOBot,
} from './fluxo-agendamento.ts';
import { DIAS_PARA_PROCURAR_A_PROXIMA_ABERTURA } from './fluxo-fora-do-horario.ts';
import type { InformacoesDaOficina } from './fluxo-informacoes.ts';
import { interpretarMedidaDoPneu, type PneusDaMedidaPedida } from './fluxo-pneus.ts';
import type { LimiteDeRespostasDaConversa } from './limite-de-respostas.ts';
import type { ContextoDaEtapa, ConversaParaOBot, MensagemParaOBot, OficinaParaOBot } from './responder-mensagem-do-bot.ts';

// Carrega o que responderMensagemDoBot precisa e grava o novo estado da conversa.
// Isolamento por oficina: assinatura (pool, oficinaId, ...) e oficina_id no WHERE de cada consulta.

export interface DadosParaOBot {
  oficina: OficinaParaOBot;
  conversa: ConversaParaOBot;
  /** Contagem de respostas do bot na conversa e o limite da oficina (#18), para decidirRespostaDoBot. */
  limiteDeRespostas: LimiteDeRespostasDaConversa;
}

interface LinhaOficinaDoBot {
  nome: string;
  mensagem_boas_vindas: string | null;
  mensagem_fora_do_horario: string | null;
  aviso_fora_do_horario_ativo: boolean;
  tem_pneus_cadastrados: boolean;
  endereco: string | null;
  formas_pagamento: string | null;
  fuso_horario: string;
  limite_respostas_bot_por_conversa: number;
}

interface LinhaConversaDoBot {
  etapa_atual: string | null;
  contexto_etapa: ContextoDaEtapa;
  aviso_fora_do_horario_em: Date | null;
  quantidade_respostas_bot: number;
}

/**
 * A mensagem para a qual o bot vai responder: a do grupo de mensagens picadas (#18), já
 * juntada, com o instante da última. As mensagens do grupo já estão gravadas.
 */
export interface MensagemParaCarregarOBot extends Pick<MensagemParaOBot, 'conteudoTexto' | 'idDaOpcaoEscolhida' | 'recebidaEm'> {
  /** mensagem.id de cada mensagem do grupo (uma só, se o cliente mandou uma). */
  idsDasMensagensDoGrupo: string[];
  /** Instante da primeira mensagem do grupo. */
  grupoComecouEm: Date;
  /**
   * Só no clique em "Confirmar" (agendar:confirmar:..., #13): o resultado da gravação, que o
   * worker faz antes de carregar os dados. Vai para o bot em oficina.agendamento.confirmacao.
   */
  confirmacaoDoAgendamento?: ResultadoDaConfirmacaoDoAgendamento | null;
}

/**
 * null se a oficina ou a conversa não existir (ou a conversa for de outra oficina).
 * A mensagem decide o que mais carregar: os pneus só quando o texto traz uma medida (#12),
 * os horários livres só num clique "agendar:*" com um serviço (#13) e o instante da mensagem
 * anterior do cliente (#97). As informações da oficina (#15) vêm
 * sempre: são consultas pequenas, e a resposta fora do horário (#17) também as usa.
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
            mensagem_fora_do_horario,
            aviso_fora_do_horario_ativo,
            endereco,
            formas_pagamento,
            fuso_horario,
            limite_respostas_bot_por_conversa,
            EXISTS (SELECT 1 FROM pneu_estoque WHERE oficina_id = $1) AS tem_pneus_cadastrados
       FROM oficina
      WHERE id = $1`,
    [oficinaId],
  );
  const resultadoConversa = await pool.query<LinhaConversaDoBot>(
    `SELECT etapa_atual, contexto_etapa, aviso_fora_do_horario_em, quantidade_respostas_bot FROM conversa WHERE id = $2 AND oficina_id = $1`,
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
  const agendamento = await carregarAgendamentoParaOBot(pool, oficinaId, mensagem, linhaOficina.fuso_horario, servicosAtivos);
  const mensagemAnteriorDoClienteEm = await buscarMensagemAnteriorDoClienteEm(pool, oficinaId, conversaId, mensagem);
  const informacoes = await carregarInformacoesDaOficina(pool, oficinaId, linhaOficina, mensagem.recebidaEm);
  return {
    oficina: {
      nome: linhaOficina.nome,
      mensagemBoasVindas: linhaOficina.mensagem_boas_vindas,
      mensagemForaDoHorario: linhaOficina.mensagem_fora_do_horario,
      avisoForaDoHorarioAtivo: linhaOficina.aviso_fora_do_horario_ativo,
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
      agendamento,
      informacoes,
    },
    conversa: {
      etapaAtual: linhaConversa.etapa_atual,
      contextoEtapa: linhaConversa.contexto_etapa,
      mensagemAnteriorDoClienteEm,
      avisoForaDoHorarioEm: linhaConversa.aviso_fora_do_horario_em,
    },
    limiteDeRespostas: {
      quantidadeRespostasBot: linhaConversa.quantidade_respostas_bot,
      limiteRespostasBotPorConversa: linhaOficina.limite_respostas_bot_por_conversa,
    },
  };
}

/**
 * Endereço, formas de pagamento, fuso, a semana e os bloqueios que se cruzam com o período de
 * 00:00 de hoje a 00:00 de 15 dias à frente, no fuso da oficina: a linha de hoje (#15) usa os
 * de hoje e a próxima abertura (#17), procurada até 14 dias à frente, o resto. Do bloqueio vão
 * só o início e o fim: o motivo é interno e nunca chega ao cliente.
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
  const fimDoPeriodo = instanteNoFusoDaOficina(somarDias(hoje, DIAS_PARA_PROCURAR_A_PROXIMA_ABERTURA + 1), '00:00', fusoHorario);
  const semana = await buscarHorariosDeFuncionamento(pool, oficinaId);
  const bloqueios = await listarBloqueiosNoPeriodo(pool, oficinaId, inicioDeHoje, fimDoPeriodo);
  return {
    endereco: linhaOficina.endereco,
    formasPagamento: linhaOficina.formas_pagamento,
    fusoHorario,
    semana,
    bloqueiosDosProximosDias: bloqueios.map((bloqueio) => ({ inicio: bloqueio.inicio, fim: bloqueio.fim })),
  };
}

/**
 * Instante da mensagem de entrada do cliente anterior ao grupo, na mesma conversa (#97, #18).
 * Não usa conversa.ultima_mensagem_em, que já foi atualizada com a mensagem atual ao gravá-la.
 * Ignora as mensagens do grupo (pelo id) e as de saída do bot, e só olha para trás no tempo a
 * partir da primeira do grupo, o que vale também para a duplicada com resposta pendente e para a
 * entregue fora de ordem.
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
        AND id <> ALL($3::uuid[])
        AND criado_em <= $4`,
    [oficinaId, conversaId, mensagem.idsDasMensagensDoGrupo, mensagem.grupoComecouEm],
  );
  return resultado.rows[0]?.anterior_em ?? null;
}

/**
 * A agenda do serviço de um clique "agendar:*" (#13): os horários livres de hoje até 13 dias à
 * frente, no fuso da oficina, pela mesma regra que a criação revalida (buscarHorariosDisponiveis),
 * e o resultado da confirmação, se houver. Serviço que não está ativo: dias null. "Agora" é o
 * instante da mensagem, como no resto da resposta; a gravação usa o relógio real.
 */
async function carregarAgendamentoParaOBot(
  pool: PoolDeConexoes,
  oficinaId: string,
  mensagem: MensagemParaCarregarOBot,
  fusoHorario: string,
  servicosAtivos: { id: string }[],
): Promise<AgendamentoParaOBot | null> {
  const idDaOpcao = mensagem.idDaOpcaoEscolhida;
  const opcao = idDaOpcao?.startsWith(PREFIXO_DO_AGENDAMENTO) ? interpretarIdDeAgendamento(idDaOpcao) : null;
  const servicoId = opcao === null ? null : servicoDaOpcaoDeAgendamento(opcao);
  if (servicoId === null) {
    return null;
  }
  const confirmacao = mensagem.confirmacaoDoAgendamento ?? null;
  if (!servicosAtivos.some((servico) => servico.id === servicoId)) {
    return { servicoId, dias: null, confirmacao };
  }
  const hoje = dataEHorarioNoFusoDaOficina(mensagem.recebidaEm, fusoHorario).data;
  const horarios = await buscarHorariosDisponiveis(pool, oficinaId, {
    servicoId,
    dataInicio: hoje,
    dataFim: somarDias(hoje, DIAS_OFERECIDOS_PARA_AGENDAR - 1),
    agora: mensagem.recebidaEm,
  });
  return { servicoId, dias: horarios?.dias ?? null, confirmacao };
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

/**
 * Grava etapa_atual e contexto_etapa e, quando o aviso de fora do horário foi dado (#17),
 * aviso_fora_do_horario_em (sem voltar no tempo se uma mensagem chegar fora de ordem).
 * Devolve false se a conversa não for desta oficina.
 */
export async function gravarEtapaDaConversa(
  executor: PoolDeConexoes | ConexaoDoBanco,
  oficinaId: string,
  conversaId: string,
  novaEtapa: string,
  novoContexto: ContextoDaEtapa,
  avisoForaDoHorarioDadoEm: Date | null = null,
  novaQuantidadeRespostasBot: number | null = null,
): Promise<boolean> {
  // GREATEST ignora o null: sem aviso agora, o valor gravado continua o mesmo.
  // A contagem de respostas do bot (#18) muda no mesmo UPDATE; null a mantém.
  const resultado = await executor.query(
    `UPDATE conversa
        SET etapa_atual = $3,
            contexto_etapa = $4,
            aviso_fora_do_horario_em = GREATEST(aviso_fora_do_horario_em, $5::timestamptz),
            quantidade_respostas_bot = COALESCE($6::integer, quantidade_respostas_bot)
      WHERE id = $2 AND oficina_id = $1`,
    [oficinaId, conversaId, novaEtapa, JSON.stringify(novoContexto), avisoForaDoHorarioDadoEm, novaQuantidadeRespostasBot],
  );
  return resultado.rowCount === 1;
}
