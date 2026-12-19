import { LIMITES_DO_WHATSAPP, type ConteudoDaMensagem, type LinhaDaLista } from '@oficinabot/whatsapp';
import type { ResultadoDaConfirmacaoDoAgendamento } from '../agenda/agendamento-pelo-bot.ts';
import { somarDias } from '../agenda/bloqueios.ts';
import { PADRAO_DE_DATA, dataEHorarioNoFusoDaOficina } from '../agenda/fuso-horario.ts';
import type { DiaComHorariosDisponiveis, HorarioDisponivel } from '../agenda/horarios-disponiveis.ts';
import { ehUuid } from '../identificadores.ts';
import { descreverPrecoDoServico } from './formatacao.ts';
import { nomeCurtoDoDia } from './fluxo-informacoes.ts';
import {
  montarDescricaoDaLinhaDoServico,
  PREFIXO_DE_AGENDAR_SERVICO,
  TEXTO_SERVICO_INDISPONIVEL,
  TITULO_DA_LINHA_VER_MAIS,
  type ServicoParaOBot,
} from './fluxo-precos.ts';

// Agendamento pelo bot (issue #13): peças puras usadas por responder-mensagem-do-bot.ts.
// Os horários vêm prontos de carregarDadosParaOBot (buscarHorariosDisponiveis, a mesma regra
// que a criação revalida), e a gravação é feita pelo worker antes do bot
// (confirmarAgendamentoDoBot): aqui só se montam as mensagens.

export const ETAPA_AGENDANDO_SERVICO = 'agendando_servico';
export const ETAPA_AGENDANDO_DIA = 'agendando_dia';
export const ETAPA_AGENDANDO_HORARIO = 'agendando_horario';
export const ETAPA_AGENDANDO_CONFIRMACAO = 'agendando_confirmacao';
export const ETAPA_AGENDADO = 'agendado';

/** Ids que valem em qualquer etapa, como os "menu:*". "agendar:servico:<id>" vem de fluxo-precos.ts (#11). */
export const PREFIXO_DO_AGENDAMENTO = 'agendar:';
export const PREFIXO_DA_PAGINA_DE_SERVICOS_PARA_AGENDAR = 'agendar:servicos:pagina:';
export const PREFIXO_DO_DIA_PARA_AGENDAR = 'agendar:dia:';
export const PREFIXO_DO_HORARIO_PARA_AGENDAR = 'agendar:horario:';
export const PREFIXO_DA_CONFIRMACAO_DO_AGENDAMENTO = 'agendar:confirmar:';

/** Dias oferecidos: de hoje até 13 dias à frente. */
export const DIAS_OFERECIDOS_PARA_AGENDAR = 14;

export const TEXTO_ESCOLHA_O_SERVICO_PARA_AGENDAR = 'Para qual serviço você quer agendar?';
export const TEXTO_DIA_LOTOU = 'Esse dia acabou de lotar 😕';
export const TEXTO_HORARIO_PREENCHIDO = 'Esse horário acabou de ser preenchido 😕 Escolha outro:';
const TEXTO_DO_BOTAO_DOS_SERVICOS = 'Ver serviços';
const TEXTO_DO_BOTAO_DOS_DIAS = 'Ver dias';
const TEXTO_DO_BOTAO_DOS_HORARIOS = 'Ver horários';
const TITULO_DA_LINHA_VER_MAIS_HORARIOS = 'Ver mais horários';

export function textoEscolhaODia(nomeDoServico: string): string {
  return `Qual dia fica melhor para ${nomeDoServico}?`;
}

export function textoNenhumDiaLivre(nomeDoServico: string): string {
  return `Não encontrei horário livre nos próximos ${DIAS_OFERECIDOS_PARA_AGENDAR} dias para ${nomeDoServico} 😕`;
}

/** Dados da agenda do serviço do id da mensagem, carregados por carregarDadosParaOBot. */
export interface AgendamentoParaOBot {
  servicoId: string;
  /** Os 14 dias (hoje a hoje + 13, inclusive os vazios) com os horários livres; null se o serviço não está ativo. */
  dias: DiaComHorariosDisponiveis[] | null;
  /** Só no "Confirmar": o resultado da gravação, feita pelo worker antes do bot. */
  confirmacao: ResultadoDaConfirmacaoDoAgendamento | null;
}

export type OpcaoDeAgendamento =
  | { tipo: 'pagina_de_servicos'; pagina: number }
  | { tipo: 'servico'; servicoId: string }
  | { tipo: 'dia'; servicoId: string; data: string; pagina: number }
  | { tipo: 'horario'; servicoId: string; inicio: Date }
  | { tipo: 'confirmar'; servicoId: string; inicio: Date };

/** O que o fluxo precisa da oficina. */
export interface OficinaParaAgendar {
  servicosAtivos: ServicoParaOBot[];
  agendamento: AgendamentoParaOBot | null;
  endereco: string | null;
  fusoHorario: string;
}

export interface IdsParaOAgendamento {
  menu: string;
  atendente: string;
}

/** A resposta do fluxo, no mesmo formato das outras. */
export interface RespostaDoAgendamento {
  conteudo: ConteudoDaMensagem;
  novaEtapa: string;
  novoContexto: Record<string, unknown>;
}

const EXPRESSAO_DE_DATA = new RegExp(PADRAO_DE_DATA);
const EXPRESSAO_DE_PAGINA = /^[1-9]\d*$/;
const TAMANHO_DO_UUID = 36;

/**
 * Lê um id "agendar:*"; null se não for um id de agendamento válido (vira "não entendi").
 * O início vai em ISO UTC ("2026-12-21T11:00:00.000Z"), que tem ":"; por isso o id do serviço
 * é lido pelo tamanho fixo do UUID.
 */
export function interpretarIdDeAgendamento(idDaOpcao: string): OpcaoDeAgendamento | null {
  if (idDaOpcao.startsWith(PREFIXO_DA_PAGINA_DE_SERVICOS_PARA_AGENDAR)) {
    const pagina = idDaOpcao.slice(PREFIXO_DA_PAGINA_DE_SERVICOS_PARA_AGENDAR.length);
    return EXPRESSAO_DE_PAGINA.test(pagina) ? { tipo: 'pagina_de_servicos', pagina: Number(pagina) } : null;
  }
  if (idDaOpcao.startsWith(PREFIXO_DE_AGENDAR_SERVICO)) {
    const servicoId = idDaOpcao.slice(PREFIXO_DE_AGENDAR_SERVICO.length);
    return ehUuid(servicoId) ? { tipo: 'servico', servicoId } : null;
  }
  if (idDaOpcao.startsWith(PREFIXO_DO_DIA_PARA_AGENDAR)) {
    const [servicoId, data, pagina, ...sobra] = idDaOpcao.slice(PREFIXO_DO_DIA_PARA_AGENDAR.length).split(':');
    if (servicoId === undefined || !ehUuid(servicoId) || data === undefined || !EXPRESSAO_DE_DATA.test(data) || sobra.length > 0) {
      return null;
    }
    if (pagina !== undefined && !EXPRESSAO_DE_PAGINA.test(pagina)) {
      return null;
    }
    return { tipo: 'dia', servicoId, data, pagina: pagina === undefined ? 1 : Number(pagina) };
  }
  for (const [prefixo, tipo] of [
    [PREFIXO_DO_HORARIO_PARA_AGENDAR, 'horario'],
    [PREFIXO_DA_CONFIRMACAO_DO_AGENDAMENTO, 'confirmar'],
  ] as const) {
    if (idDaOpcao.startsWith(prefixo)) {
      const resto = idDaOpcao.slice(prefixo.length);
      const servicoId = resto.slice(0, TAMANHO_DO_UUID);
      const textoDoInicio = resto.slice(TAMANHO_DO_UUID + 1);
      const inicio = new Date(textoDoInicio);
      // Só o ISO exato que o próprio bot gera.
      if (!ehUuid(servicoId) || resto[TAMANHO_DO_UUID] !== ':' || Number.isNaN(inicio.getTime()) || inicio.toISOString() !== textoDoInicio) {
        return null;
      }
      return { tipo, servicoId, inicio };
    }
  }
  return null;
}

/** O id do serviço de que a opção precisa da agenda; null para a lista de serviços. */
export function servicoDaOpcaoDeAgendamento(opcao: OpcaoDeAgendamento): string | null {
  return opcao.tipo === 'pagina_de_servicos' ? null : opcao.servicoId;
}

export function idDoDiaParaAgendar(servicoId: string, data: string, pagina?: number): string {
  return `${PREFIXO_DO_DIA_PARA_AGENDAR}${servicoId}:${data}${pagina !== undefined && pagina > 1 ? `:${pagina}` : ''}`;
}

export function idDoHorarioParaAgendar(servicoId: string, inicio: Date): string {
  return `${PREFIXO_DO_HORARIO_PARA_AGENDAR}${servicoId}:${inicio.toISOString()}`;
}

export function idDaConfirmacaoDoAgendamento(servicoId: string, inicio: Date): string {
  return `${PREFIXO_DA_CONFIRMACAO_DO_AGENDAMENTO}${servicoId}:${inicio.toISOString()}`;
}

/**
 * Responde a uma opção de agendamento. respostaSemServicos é a do menu com o aviso de "sem
 * serviços" (a mesma da #11), montada por quem chama.
 */
export function responderOpcaoDeAgendamento(
  opcao: OpcaoDeAgendamento,
  oficina: OficinaParaAgendar,
  agora: Date,
  ids: IdsParaOAgendamento,
  respostaSemServicos: RespostaDoAgendamento,
): RespostaDoAgendamento {
  const listaDeServicos = (pagina: number, corpo: string) =>
    oficina.servicosAtivos.length === 0 ? respostaSemServicos : mostrarServicosParaAgendar(oficina.servicosAtivos, pagina, corpo);
  if (opcao.tipo === 'pagina_de_servicos') {
    return listaDeServicos(opcao.pagina, TEXTO_ESCOLHA_O_SERVICO_PARA_AGENDAR);
  }

  const agendamento = oficina.agendamento;
  if (agendamento === null || agendamento.servicoId !== opcao.servicoId) {
    // carregarDadosParaOBot carrega a agenda do serviço do mesmo id; sem ela, os dados vieram incompletos.
    throw new Error('A agenda do serviço escolhido não foi carregada (oficina.agendamento)');
  }
  const servicoIndisponivel = () => listaDeServicos(1, `${TEXTO_SERVICO_INDISPONIVEL}\n\n${TEXTO_ESCOLHA_O_SERVICO_PARA_AGENDAR}`);
  const servico = oficina.servicosAtivos.find((servicoAtivo) => servicoAtivo.id === opcao.servicoId);

  if (opcao.tipo === 'confirmar') {
    const confirmacao = agendamento.confirmacao;
    if (confirmacao === null) {
      throw new Error('O resultado da confirmação do agendamento não foi carregado (oficina.agendamento.confirmacao)');
    }
    if (confirmacao.situacao === 'criado' || confirmacao.situacao === 'ja_agendado') {
      return mostrarAgendado(servico?.nome ?? null, confirmacao.agendamento, oficina, agora, ids);
    }
    if (confirmacao.situacao === 'servico_indisponivel' || servico === undefined) {
      return servicoIndisponivel();
    }
    return mostrarHorariosDepoisDeOcupado(servico, opcao.inicio, agendamento, oficina, agora, ids);
  }

  if (servico === undefined || agendamento.dias === null) {
    return servicoIndisponivel();
  }
  const dias = agendamento.dias;
  switch (opcao.tipo) {
    case 'servico':
      return mostrarDias(servico, dias, textoEscolhaODia(servico.nome), oficina, agora, ids);
    case 'dia':
      return mostrarHorariosDoDia(servico, dias, opcao.data, opcao.pagina, null, oficina, agora, ids);
    case 'horario': {
      const horario = encontrarHorario(dias, opcao.inicio);
      if (horario === undefined) {
        return mostrarHorariosDepoisDeOcupado(servico, opcao.inicio, agendamento, oficina, agora, ids);
      }
      return mostrarConfirmacao(servico, horario, oficina, agora, ids);
    }
  }
}

/** Lista de serviços para agendar: até 10; mais, páginas de 9 + "Ver mais serviços". */
function mostrarServicosParaAgendar(servicos: ServicoParaOBot[], paginaPedida: number, corpo: string): RespostaDoAgendamento {
  const { itens, pagina, totalDePaginas } = escolherPagina(servicos, paginaPedida);
  const linhas: LinhaDaLista[] = itens.map((servico) => ({
    id: `${PREFIXO_DE_AGENDAR_SERVICO}${servico.id}`,
    titulo: servico.nome,
    descricao: montarDescricaoDaLinhaDoServico(servico),
  }));
  if (pagina < totalDePaginas) {
    linhas.push({
      id: `${PREFIXO_DA_PAGINA_DE_SERVICOS_PARA_AGENDAR}${pagina + 1}`,
      titulo: TITULO_DA_LINHA_VER_MAIS,
      descricao: `Página ${pagina + 1} de ${totalDePaginas}`,
    });
  }
  return {
    conteudo: { tipo: 'lista', corpo, textoDoBotao: TEXTO_DO_BOTAO_DOS_SERVICOS, secoes: [{ titulo: 'Serviços', linhas }] },
    novaEtapa: ETAPA_AGENDANDO_SERVICO,
    novoContexto: {},
  };
}

/** Os dias com horário livre (no máximo 10). Nenhum: o aviso com "Falar com atendente" e "Menu". */
function mostrarDias(
  servico: ServicoParaOBot,
  dias: DiaComHorariosDisponiveis[],
  corpo: string,
  oficina: OficinaParaAgendar,
  agora: Date,
  ids: IdsParaOAgendamento,
): RespostaDoAgendamento {
  const diasLivres = dias.filter((dia) => dia.horarios.length > 0).slice(0, LIMITES_DO_WHATSAPP.linhasNoTotal);
  if (diasLivres.length === 0) {
    return {
      conteudo: {
        tipo: 'botoes',
        corpo: textoNenhumDiaLivre(servico.nome),
        botoes: [
          { id: ids.atendente, titulo: 'Falar com atendente' },
          { id: ids.menu, titulo: 'Menu' },
        ],
      },
      novaEtapa: ETAPA_AGENDANDO_DIA,
      novoContexto: { servicoId: servico.id },
    };
  }
  const hoje = dataEHorarioNoFusoDaOficina(agora, oficina.fusoHorario).data;
  const linhas: LinhaDaLista[] = diasLivres.map((dia) => ({
    id: idDoDiaParaAgendar(servico.id, dia.data),
    titulo: rotuloDoDia(dia.data, dia.diaSemana, hoje),
    descricao: dia.horarios.length === 1 ? '1 horário livre' : `${dia.horarios.length} horários livres`,
  }));
  return {
    conteudo: { tipo: 'lista', corpo, textoDoBotao: TEXTO_DO_BOTAO_DOS_DIAS, secoes: [{ titulo: 'Dias', linhas }] },
    novaEtapa: ETAPA_AGENDANDO_DIA,
    novoContexto: { servicoId: servico.id },
  };
}

/**
 * Os horários do dia: até 10; mais, páginas de 9 + "Ver mais horários". corpoNoLugarDoPadrao
 * troca "Escolha o horário de ..." (ex.: o aviso de horário preenchido). Dia sem horário
 * (lotou, ou fora dos 14 dias): o aviso com a lista de dias.
 */
function mostrarHorariosDoDia(
  servico: ServicoParaOBot,
  dias: DiaComHorariosDisponiveis[],
  data: string,
  paginaPedida: number,
  corpoNoLugarDoPadrao: string | null,
  oficina: OficinaParaAgendar,
  agora: Date,
  ids: IdsParaOAgendamento,
): RespostaDoAgendamento {
  const dia = dias.find((diaDaAgenda) => diaDaAgenda.data === data);
  if (dia === undefined || dia.horarios.length === 0) {
    return mostrarDias(servico, dias, `${corpoNoLugarDoPadrao ?? TEXTO_DIA_LOTOU}\n\n${textoEscolhaODia(servico.nome)}`, oficina, agora, ids);
  }
  const hoje = dataEHorarioNoFusoDaOficina(agora, oficina.fusoHorario).data;
  const { itens, pagina, totalDePaginas } = escolherPagina(dia.horarios, paginaPedida);
  const linhas: LinhaDaLista[] = itens.map((horario) => ({
    id: idDoHorarioParaAgendar(servico.id, horario.inicio),
    titulo: horario.horario,
    descricao: `até ${dataEHorarioNoFusoDaOficina(horario.fim, oficina.fusoHorario).horario}`,
  }));
  if (pagina < totalDePaginas) {
    linhas.push({
      id: idDoDiaParaAgendar(servico.id, data, pagina + 1),
      titulo: TITULO_DA_LINHA_VER_MAIS_HORARIOS,
      descricao: `Página ${pagina + 1} de ${totalDePaginas}`,
    });
  }
  return {
    conteudo: {
      tipo: 'lista',
      corpo: corpoNoLugarDoPadrao ?? `Escolha o horário de ${rotuloDoDia(dia.data, dia.diaSemana, hoje)}:`,
      textoDoBotao: TEXTO_DO_BOTAO_DOS_HORARIOS,
      secoes: [{ titulo: 'Horários', linhas }],
    },
    novaEtapa: ETAPA_AGENDANDO_HORARIO,
    novoContexto: { servicoId: servico.id, data },
  };
}

/** O horário escolhido saiu da lista: os outros horários do mesmo dia, ou os dias, se o dia lotou. */
function mostrarHorariosDepoisDeOcupado(
  servico: ServicoParaOBot,
  inicio: Date,
  agendamento: AgendamentoParaOBot,
  oficina: OficinaParaAgendar,
  agora: Date,
  ids: IdsParaOAgendamento,
): RespostaDoAgendamento {
  const data = dataEHorarioNoFusoDaOficina(inicio, oficina.fusoHorario).data;
  return mostrarHorariosDoDia(servico, agendamento.dias ?? [], data, 1, TEXTO_HORARIO_PREENCHIDO, oficina, agora, ids);
}

function mostrarConfirmacao(
  servico: ServicoParaOBot,
  horario: HorarioDisponivel,
  oficina: OficinaParaAgendar,
  agora: Date,
  ids: IdsParaOAgendamento,
): RespostaDoAgendamento {
  const hoje = dataEHorarioNoFusoDaOficina(agora, oficina.fusoHorario).data;
  const noFuso = dataEHorarioNoFusoDaOficina(horario.inicio, oficina.fusoHorario);
  const corpo = [
    'Confirma o agendamento?',
    `🔧 ${servico.nome}`,
    `📅 ${rotuloDoDia(noFuso.data, noFuso.diaSemana, hoje)} às ${noFuso.horario}`,
    `💰 ${descreverPrecoDoServico(servico)}`,
  ].join('\n');
  return {
    conteudo: {
      tipo: 'botoes',
      corpo,
      botoes: [
        { id: idDaConfirmacaoDoAgendamento(servico.id, horario.inicio), titulo: 'Confirmar' },
        { id: idDoDiaParaAgendar(servico.id, noFuso.data), titulo: 'Outro horário' },
        { id: ids.menu, titulo: 'Cancelar' },
      ],
    },
    novaEtapa: ETAPA_AGENDANDO_CONFIRMACAO,
    novoContexto: { servicoId: servico.id, inicio: horario.inicio.toISOString() },
  };
}

function mostrarAgendado(
  nomeDoServico: string | null,
  agendamento: { id: string; inicio: Date },
  oficina: OficinaParaAgendar,
  agora: Date,
  ids: IdsParaOAgendamento,
): RespostaDoAgendamento {
  const hoje = dataEHorarioNoFusoDaOficina(agora, oficina.fusoHorario).data;
  const noFuso = dataEHorarioNoFusoDaOficina(agendamento.inicio, oficina.fusoHorario);
  // O serviço foi desativado logo depois de agendado: a mensagem sai sem o nome.
  const oQue = nomeDoServico ?? 'Seu horário ficou';
  const linhas = [`✅ Agendado! ${oQue} ${diaNaFrase(noFuso.data, noFuso.diaSemana, hoje)} às ${noFuso.horario}. Te esperamos!`];
  if (oficina.endereco) {
    linhas.push(`📍 ${oficina.endereco}`);
  }
  return {
    conteudo: {
      tipo: 'botoes',
      corpo: linhas.join('\n'),
      botoes: [
        { id: ids.menu, titulo: 'Menu' },
        { id: ids.atendente, titulo: 'Falar com atendente' },
      ],
    },
    novaEtapa: ETAPA_AGENDADO,
    novoContexto: { agendamentoId: agendamento.id },
  };
}

function encontrarHorario(dias: DiaComHorariosDisponiveis[], inicio: Date): HorarioDisponivel | undefined {
  for (const dia of dias) {
    const horario = dia.horarios.find((horarioLivre) => horarioLivre.inicio.getTime() === inicio.getTime());
    if (horario !== undefined) {
      return horario;
    }
  }
  return undefined;
}

/** "Hoje, 21/12", "Amanhã, 22/12" ou "Segunda, 21/12" (cabe nos 24 caracteres do título da linha). */
export function rotuloDoDia(data: string, diaSemana: number, hoje: string): string {
  const diaEMes = diaEMesDe(data);
  if (data === hoje) {
    return `Hoje, ${diaEMes}`;
  }
  if (data === somarDias(hoje, 1)) {
    return `Amanhã, ${diaEMes}`;
  }
  return `${nomeCurtoDoDia(diaSemana)}, ${diaEMes}`;
}

/** "hoje, 21/12", "amanhã, 22/12", "na segunda, 21/12" ou "no sábado, 26/12". */
export function diaNaFrase(data: string, diaSemana: number, hoje: string): string {
  const rotulo = rotuloDoDia(data, diaSemana, hoje);
  if (data === hoje || data === somarDias(hoje, 1)) {
    return rotulo.charAt(0).toLowerCase() + rotulo.slice(1);
  }
  // Sábado e domingo são masculinos ("no sábado"); os outros dias, femininos ("na segunda").
  const artigo = diaSemana === 0 || diaSemana === 6 ? 'no' : 'na';
  return `${artigo} ${rotulo.charAt(0).toLowerCase()}${rotulo.slice(1)}`;
}

function diaEMesDe(data: string): string {
  const [, mes, dia] = data.split('-');
  return `${dia}/${mes}`;
}

/**
 * Até 10 itens: uma página. Mais: páginas de 9 + a linha "Ver mais", e a última pode ter até 10.
 * Página inexistente vira a última válida.
 */
function escolherPagina<Item>(itens: readonly Item[], paginaPedida: number): { itens: Item[]; pagina: number; totalDePaginas: number } {
  const paginas: Item[][] = [];
  let restantes = [...itens];
  while (restantes.length > LIMITES_DO_WHATSAPP.linhasNoTotal) {
    paginas.push(restantes.slice(0, LIMITES_DO_WHATSAPP.linhasNoTotal - 1));
    restantes = restantes.slice(LIMITES_DO_WHATSAPP.linhasNoTotal - 1);
  }
  paginas.push(restantes);
  const pagina = paginaPedida >= 1 && paginaPedida <= paginas.length ? paginaPedida : paginas.length;
  return { itens: paginas[pagina - 1]!, pagina, totalDePaginas: paginas.length };
}
