import type { ConteudoDaMensagem, LinhaDaLista, MensagemComLista } from '@oficinabot/whatsapp';
import {
  ETAPA_DETALHE_DO_SERVICO,
  ETAPA_ESCOLHENDO_SERVICO,
  lerNumeroDaPagina,
  montarDetalheDoServico,
  montarListaDeServicos,
  PREFIXO_DA_PAGINA_DE_SERVICOS,
  PREFIXO_DO_SERVICO,
  TEXTO_DA_LISTA_DE_SERVICOS,
  TEXTO_SEM_SERVICOS,
  TEXTO_SERVICO_INDISPONIVEL,
  type ServicoParaOBot,
} from './fluxo-precos.ts';
import {
  ETAPA_AGUARDANDO_MEDIDA_DO_PNEU,
  ETAPA_RESULTADO_DO_PNEU,
  ID_OUTRA_MEDIDA,
  interpretarMedidaDoPneu,
  mesmaMedida,
  montarMedidaNaoEntendida,
  montarPedidoDaMedida,
  montarResultadoDoPneu,
  TEXTO_SEM_PNEUS_CADASTRADOS,
  type MedidaDoPneu,
  type PneusDaMedidaPedida,
} from './fluxo-pneus.ts';
import { comecaComSaudacao, ehSaudacao, identificarOpcaoPorPalavraChave } from './entender-texto.ts';
import { ETAPA_INFORMACOES, montarInformacoesDaOficina, TEXTO_SEM_INFORMACOES, type InformacoesDaOficina } from './fluxo-informacoes.ts';
import { colocarAvisoNoComeco, montarAvisoForaDoHorario, podeDarOAvisoForaDoHorario } from './fluxo-fora-do-horario.ts';
import {
  interpretarIdDeAgendamento,
  PREFIXO_DO_AGENDAMENTO,
  responderOpcaoDeAgendamento,
  type AgendamentoParaOBot,
  type OpcaoDeAgendamento,
} from './fluxo-agendamento.ts';

// Lógica do bot (issue #10): função PURA, sem banco e sem fila. Recebe a mensagem do cliente,
// o estado da conversa e os dados da oficina, e devolve a resposta e o novo estado da conversa.
// Quem carrega os dados e grava a etapa é dados-do-bot.ts; quem enfileira é o worker.

/** Contexto parcial de um fluxo (conversa.contexto_etapa, JSONB). */
export type ContextoDaEtapa = Record<string, unknown>;

export const ETAPA_MENU = 'menu';

export const IDS_DO_MENU = {
  precos: 'menu:precos',
  agendar: 'menu:agendar',
  pneus: 'menu:pneus',
  informacoes: 'menu:informacoes',
  atendente: 'menu:atendente',
  /** Volta ao menu (botão "Menu"); não tem linha no menu. */
  inicio: 'menu:inicio',
} as const;

const PREFIXO_DAS_OPCOES_DO_MENU = 'menu:';

/**
 * Depois de mais de 12h sem mensagem do cliente, a conversa recomeça (#97): a etapa e o
 * contexto anteriores são ignorados. A conversa não é encerrada no banco (isso é da #16/#21).
 */
export const INTERVALO_PARA_RECOMECAR_A_CONVERSA_EM_HORAS = 12;
const INTERVALO_PARA_RECOMECAR_A_CONVERSA_EM_MILISSEGUNDOS = INTERVALO_PARA_RECOMECAR_A_CONVERSA_EM_HORAS * 60 * 60 * 1000;

export const TEXTO_DA_OPCAO_EM_CONSTRUCAO = 'Essa opção ainda está em construção. Escolha outra:';
export const TEXTO_NAO_ENTENDI = 'Não entendi 😅 Escolha uma das opções:';
/** Corpo do menu aberto pelo botão "Menu" (menu:inicio), sem repetir as boas-vindas. */
export const TEXTO_DO_MENU_SEM_BOAS_VINDAS = 'Como posso ajudar?';
export const TEXTO_DO_BOTAO_DO_MENU = 'Ver opções';
const TITULO_DA_SECAO_DO_MENU = 'Opções';

/** Boas-vindas usada quando a oficina não personalizou a sua (oficina.mensagem_boas_vindas). */
export function mensagemDeBoasVindasPadrao(nomeDaOficina: string): string {
  return `Olá! 👋 Bem-vindo(a) à ${nomeDaOficina}. Como posso ajudar?`;
}

export interface MensagemParaOBot {
  /** text, interactive, button, image, audio, sticker... */
  tipo: string;
  conteudoTexto: string | null;
  /** Id do botão ou da linha da lista clicada; null nos outros tipos. */
  idDaOpcaoEscolhida: string | null;
  /** Instante em que o cliente mandou esta mensagem. */
  recebidaEm: Date;
}

export interface ConversaParaOBot {
  /** null na primeira mensagem da conversa. */
  etapaAtual: string | null;
  contextoEtapa: ContextoDaEtapa;
  /** Instante da mensagem de entrada anterior do cliente nesta conversa; null se for a primeira (#97). */
  mensagemAnteriorDoClienteEm: Date | null;
  /** Quando o aviso de fora do horário foi dado nesta conversa; null se nunca (#17). */
  avisoForaDoHorarioEm: Date | null;
}

export interface OficinaParaOBot {
  nome: string;
  mensagemBoasVindas: string | null;
  /** Aviso de fora do horário personalizado (#34); null = texto padrão (#17). */
  mensagemForaDoHorario: string | null;
  /** false: a oficina desligou o aviso de fora do horário; o bot responde como no horário (#17). */
  avisoForaDoHorarioAtivo: boolean;
  /** Pelo menos um pneu cadastrado, mesmo com quantidade 0. */
  temPneusCadastrados: boolean;
  /** Serviços ativos da oficina, ordenados por nome (#11). */
  servicosAtivos: ServicoParaOBot[];
  /**
   * Pneus (inclusive zerados) da medida digitada na mensagem (#12). Só vem preenchido quando
   * o texto tem uma medida (interpretarMedidaDoPneu) e a oficina tem pneus cadastrados.
   */
  pneusDaMedidaPedida: PneusDaMedidaPedida | null;
  /** Endereço, formas de pagamento, fuso, horário da semana e bloqueios de hoje até 15 dias à frente (#15, #17). */
  informacoes: InformacoesDaOficina;
  /**
   * Agenda do serviço de um id "agendar:*" (#13): os horários livres dos próximos 14 dias e, no
   * "Confirmar", o resultado da gravação. Só vem preenchido quando o id da mensagem é desses.
   */
  agendamento: AgendamentoParaOBot | null;
}

export interface EntradaDoBot {
  mensagem: MensagemParaOBot;
  conversa: ConversaParaOBot;
  oficina: OficinaParaOBot;
}

/** A resposta de um fluxo, antes do aviso de fora do horário. */
interface RespostaDoFluxo {
  conteudo: ConteudoDaMensagem;
  novaEtapa: string;
  novoContexto: ContextoDaEtapa;
}

export interface RespostaDoBot extends RespostaDoFluxo {
  /** O aviso de fora do horário foi no começo da resposta: o worker grava conversa.aviso_fora_do_horario_em (#17). */
  avisoForaDoHorarioDado: boolean;
}

/**
 * A resposta do fluxo e, se a oficina estiver fechada, o aviso de fora do horário no começo
 * dela (#17), no máximo uma vez a cada 12h por conversa, se a oficina não desligou o aviso. As informações (#15) já mostram a
 * situação de hoje e vão sem o aviso. Se com o aviso a mensagem passar do limite do WhatsApp,
 * ela vai sem ele, e o aviso fica para a próxima.
 */
export function responderMensagemDoBot(entrada: EntradaDoBot): RespostaDoBot {
  const { mensagem, conversa, oficina } = entrada;
  const respostaDoFluxo = responderPeloFluxo(entrada);
  if (
    !oficina.avisoForaDoHorarioAtivo ||
    respostaDoFluxo.novaEtapa === ETAPA_INFORMACOES ||
    !podeDarOAvisoForaDoHorario(conversa.avisoForaDoHorarioEm, mensagem.recebidaEm)
  ) {
    return { ...respostaDoFluxo, avisoForaDoHorarioDado: false };
  }
  const aviso = montarAvisoForaDoHorario(mensagem.recebidaEm, oficina.informacoes, oficina.mensagemForaDoHorario, oficina.temPneusCadastrados);
  const conteudoComAviso = aviso === null ? null : colocarAvisoNoComeco(respostaDoFluxo.conteudo, aviso);
  if (conteudoComAviso === null) {
    return { ...respostaDoFluxo, avisoForaDoHorarioDado: false };
  }
  return { ...respostaDoFluxo, conteudo: conteudoComAviso, avisoForaDoHorarioDado: true };
}

function responderPeloFluxo(entrada: EntradaDoBot): RespostaDoFluxo {
  const { mensagem, conversa, oficina } = entrada;
  // Conversa recomeçada (mais de 12h desde a mensagem anterior do cliente): como uma conversa nova.
  const etapaAtual = conversaRecomecou(mensagem, conversa) ? null : conversa.etapaAtual;
  const textoDigitado = textoDigitadoPeloCliente(mensagem);

  // Ordem: cliques → saudação exata → medida de pneu → palavra-chave → começa com saudação →
  // etapa de pedido da medida → primeira mensagem ou conversa recomeçada → "não entendi".
  // Clique numa opção ("menu:*", "servico:*", "servicos:pagina:*", "agendar:*", "pneus:outra")
  // vale em qualquer etapa, inclusive numa lista antiga.
  const idDaOpcao = mensagem.idDaOpcaoEscolhida;
  if (idDaOpcao?.startsWith(PREFIXO_DAS_OPCOES_DO_MENU)) {
    const respostaDaOpcao = responderOpcaoDoMenu(idDaOpcao, oficina, mensagem.recebidaEm);
    if (respostaDaOpcao !== null) {
      return respostaDaOpcao;
    }
  }
  if (idDaOpcao?.startsWith(PREFIXO_DA_PAGINA_DE_SERVICOS)) {
    return mostrarListaDeServicos(oficina, lerNumeroDaPagina(idDaOpcao), TEXTO_DA_LISTA_DE_SERVICOS);
  }
  if (idDaOpcao?.startsWith(PREFIXO_DO_SERVICO)) {
    return mostrarDetalheDoServico(oficina, idDaOpcao.slice(PREFIXO_DO_SERVICO.length));
  }
  // Agendamento (#13): "agendar:servico:*" (também do detalhe do serviço, #11), "agendar:dia:*"...
  // Um id "agendar:*" que não se lê segue as outras regras (cai no "não entendi").
  const opcaoDeAgendamento = idDaOpcao?.startsWith(PREFIXO_DO_AGENDAMENTO) ? interpretarIdDeAgendamento(idDaOpcao) : null;
  if (opcaoDeAgendamento !== null) {
    return responderAgendamento(opcaoDeAgendamento, oficina, mensagem.recebidaEm);
  }
  if (idDaOpcao === ID_OUTRA_MEDIDA) {
    return pedirMedidaDoPneu(oficina);
  }

  if (textoDigitado !== null && ehSaudacao(textoDigitado)) {
    return mostrarMenu(boasVindasDaOficina(oficina), oficina);
  }

  // Medida digitada em qualquer etapa, desde que a oficina tenha pneus cadastrados.
  const medidaDigitada = textoDigitado !== null ? interpretarMedidaDoPneu(textoDigitado) : null;
  if (medidaDigitada !== null && oficina.temPneusCadastrados) {
    return mostrarResultadoDoPneu(oficina, medidaDigitada);
  }

  // Palavra-chave de uma opção do menu: o mesmo tratamento do clique na opção (#97).
  const opcaoPorPalavraChave = textoDigitado !== null ? identificarOpcaoPorPalavraChave(textoDigitado, oficina) : null;
  if (opcaoPorPalavraChave !== null) {
    return responderOpcaoDoMenu(IDS_DO_MENU[opcaoPorPalavraChave], oficina, mensagem.recebidaEm)!;
  }

  if (textoDigitado !== null && comecaComSaudacao(textoDigitado)) {
    return mostrarMenu(boasVindasDaOficina(oficina), oficina);
  }

  if (etapaAtual === ETAPA_AGUARDANDO_MEDIDA_DO_PNEU && idDaOpcao === null) {
    if (!oficina.temPneusCadastrados) {
      return mostrarMenu(TEXTO_SEM_PNEUS_CADASTRADOS, oficina);
    }
    return {
      conteudo: montarMedidaNaoEntendida({ atendente: IDS_DO_MENU.atendente, menu: IDS_DO_MENU.inicio }),
      novaEtapa: ETAPA_AGUARDANDO_MEDIDA_DO_PNEU,
      novoContexto: {},
    };
  }

  if (etapaAtual === null) {
    return mostrarMenu(boasVindasDaOficina(oficina), oficina);
  }

  // Texto livre, figurinha, áudio, imagem ou id desconhecido. Grupos só de "ok", "obrigado",
  // figurinha ou reação nem chegam aqui (#18, grupoSoTemEncerramentos); o limite fica em limite-de-respostas.ts.
  return mostrarMenu(TEXTO_NAO_ENTENDI, oficina);
}

/** Mais de 12h desde a mensagem anterior do cliente (#97): etapa, contexto e contagem de respostas (#18) recomeçam. */
export function conversaRecomecou(mensagem: MensagemParaOBot, conversa: ConversaParaOBot): boolean {
  if (conversa.mensagemAnteriorDoClienteEm === null) {
    return false;
  }
  return mensagem.recebidaEm.getTime() - conversa.mensagemAnteriorDoClienteEm.getTime() > INTERVALO_PARA_RECOMECAR_A_CONVERSA_EM_MILISSEGUNDOS;
}

/** O texto digitado pelo cliente; null num clique ou numa mensagem sem texto. */
function textoDigitadoPeloCliente(mensagem: MensagemParaOBot): string | null {
  return mensagem.idDaOpcaoEscolhida === null ? mensagem.conteudoTexto : null;
}

/** null quando o id começa com "menu:" mas não é uma opção conhecida. */
function responderOpcaoDoMenu(idDaOpcao: string, oficina: OficinaParaOBot, agora: Date): RespostaDoFluxo | null {
  switch (idDaOpcao) {
    case IDS_DO_MENU.precos:
      return mostrarListaDeServicos(oficina, 1, TEXTO_DA_LISTA_DE_SERVICOS);
    case IDS_DO_MENU.agendar:
      return responderAgendamento({ tipo: 'pagina_de_servicos', pagina: 1 }, oficina, agora);
    case IDS_DO_MENU.pneus:
      return pedirMedidaDoPneu(oficina);
    case IDS_DO_MENU.informacoes:
      return mostrarInformacoes(oficina, agora);
    case IDS_DO_MENU.atendente:
      // #16 substitui: falar com atendente.
      return mostrarMenu(TEXTO_DA_OPCAO_EM_CONSTRUCAO, oficina);
    case IDS_DO_MENU.inicio:
      return mostrarMenu(TEXTO_DO_MENU_SEM_BOAS_VINDAS, oficina);
    default:
      return null;
  }
}

/** Fluxo de agendamento (#13); sem serviços ativos, o mesmo aviso da #11 com o menu. */
function responderAgendamento(opcao: OpcaoDeAgendamento, oficina: OficinaParaOBot, agora: Date): RespostaDoFluxo {
  return responderOpcaoDeAgendamento(
    opcao,
    {
      servicosAtivos: oficina.servicosAtivos,
      agendamento: oficina.agendamento,
      endereco: oficina.informacoes.endereco,
      fusoHorario: oficina.informacoes.fusoHorario,
    },
    agora,
    { menu: IDS_DO_MENU.inicio, atendente: IDS_DO_MENU.atendente },
    mostrarMenu(TEXTO_SEM_SERVICOS, oficina),
  );
}

/** Página da lista de serviços; sem serviços ativos, o aviso com o menu. */
function mostrarListaDeServicos(oficina: OficinaParaOBot, numeroDaPagina: number | null, corpo: string): RespostaDoFluxo {
  if (oficina.servicosAtivos.length === 0) {
    return mostrarMenu(TEXTO_SEM_SERVICOS, oficina);
  }
  return {
    conteudo: montarListaDeServicos(oficina.servicosAtivos, numeroDaPagina, corpo),
    novaEtapa: ETAPA_ESCOLHENDO_SERVICO,
    novoContexto: {},
  };
}

/** Só serviços ativos desta oficina: qualquer outro id (desativado, apagado, inválido) é indisponível. */
function mostrarDetalheDoServico(oficina: OficinaParaOBot, servicoId: string): RespostaDoFluxo {
  const servico = oficina.servicosAtivos.find((servicoAtivo) => servicoAtivo.id === servicoId);
  if (servico === undefined) {
    return mostrarListaDeServicos(oficina, 1, `${TEXTO_SERVICO_INDISPONIVEL}\n\n${TEXTO_DA_LISTA_DE_SERVICOS}`);
  }
  return {
    conteudo: montarDetalheDoServico(servico, { verServicos: IDS_DO_MENU.precos, menu: IDS_DO_MENU.inicio }),
    novaEtapa: ETAPA_DETALHE_DO_SERVICO,
    novoContexto: { servicoId: servico.id },
  };
}

/** Endereço, horário (com a situação de hoje) e formas de pagamento; nada cadastrado, o aviso com o menu. */
function mostrarInformacoes(oficina: OficinaParaOBot, agora: Date): RespostaDoFluxo {
  const conteudo = montarInformacoesDaOficina(oficina.informacoes, agora, {
    agendar: IDS_DO_MENU.agendar,
    atendente: IDS_DO_MENU.atendente,
    menu: IDS_DO_MENU.inicio,
  });
  if (conteudo === null) {
    return mostrarMenu(TEXTO_SEM_INFORMACOES, oficina);
  }
  return { conteudo, novaEtapa: ETAPA_INFORMACOES, novoContexto: {} };
}

/** "Consultar pneu" ou "Outra medida"; sem pneus cadastrados (lista antiga), o aviso com o menu. */
function pedirMedidaDoPneu(oficina: OficinaParaOBot): RespostaDoFluxo {
  if (!oficina.temPneusCadastrados) {
    return mostrarMenu(TEXTO_SEM_PNEUS_CADASTRADOS, oficina);
  }
  return { conteudo: montarPedidoDaMedida(IDS_DO_MENU.inicio), novaEtapa: ETAPA_AGUARDANDO_MEDIDA_DO_PNEU, novoContexto: {} };
}

function mostrarResultadoDoPneu(oficina: OficinaParaOBot, medidaDigitada: MedidaDoPneu): RespostaDoFluxo {
  const pneusDaMedida = oficina.pneusDaMedidaPedida;
  if (pneusDaMedida === null || !mesmaMedida(pneusDaMedida.medida, medidaDigitada)) {
    // carregarDadosParaOBot carrega os pneus da medida do mesmo texto; sem eles, os dados vieram incompletos.
    throw new Error('Os pneus da medida digitada não foram carregados (oficina.pneusDaMedidaPedida)');
  }
  return {
    conteudo: montarResultadoDoPneu(pneusDaMedida, { atendente: IDS_DO_MENU.atendente, menu: IDS_DO_MENU.inicio }),
    novaEtapa: ETAPA_RESULTADO_DO_PNEU,
    novoContexto: { ...medidaDigitada },
  };
}

function mostrarMenu(corpo: string, oficina: OficinaParaOBot): RespostaDoFluxo {
  return { conteudo: montarMenu(corpo, oficina), novaEtapa: ETAPA_MENU, novoContexto: {} };
}

/** Lista (e não botões, que são no máximo 3) com as opções do menu. */
export function montarMenu(corpo: string, oficina: Pick<OficinaParaOBot, 'temPneusCadastrados'>): MensagemComLista & { tipo: 'lista' } {
  const linhas: LinhaDaLista[] = [
    { id: IDS_DO_MENU.precos, titulo: 'Preços e serviços', descricao: 'Veja os serviços e quanto custam' },
    { id: IDS_DO_MENU.agendar, titulo: 'Agendar horário', descricao: 'Marque um horário na oficina' },
    ...(oficina.temPneusCadastrados
      ? [{ id: IDS_DO_MENU.pneus, titulo: 'Consultar pneu', descricao: 'Preço e estoque pela medida do pneu' }]
      : []),
    { id: IDS_DO_MENU.informacoes, titulo: 'Endereço e horário', descricao: 'Onde fica e quando abre' },
    { id: IDS_DO_MENU.atendente, titulo: 'Falar com atendente', descricao: 'Converse com uma pessoa da oficina' },
  ];
  return { tipo: 'lista', corpo, textoDoBotao: TEXTO_DO_BOTAO_DO_MENU, secoes: [{ titulo: TITULO_DA_SECAO_DO_MENU, linhas }] };
}

function boasVindasDaOficina(oficina: OficinaParaOBot): string {
  return oficina.mensagemBoasVindas ?? mensagemDeBoasVindasPadrao(oficina.nome);
}
