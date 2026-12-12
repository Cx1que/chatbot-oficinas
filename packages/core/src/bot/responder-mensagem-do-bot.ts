import type { ConteudoDaMensagem, LinhaDaLista, MensagemComLista } from '@oficinabot/whatsapp';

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
} as const;

const PREFIXO_DAS_OPCOES_DO_MENU = 'menu:';

/** Saudações que reabrem o menu, já normalizadas (minúsculas, sem acento). */
export const SAUDACOES_QUE_REABREM_O_MENU = ['menu', 'oi', 'ola', 'inicio', 'bom dia', 'boa tarde', 'boa noite'] as const;

export const TEXTO_DA_OPCAO_EM_CONSTRUCAO = 'Essa opção ainda está em construção. Escolha outra:';
export const TEXTO_NAO_ENTENDI = 'Não entendi 😅 Escolha uma das opções:';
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
}

export interface ConversaParaOBot {
  /** null na primeira mensagem da conversa. */
  etapaAtual: string | null;
  contextoEtapa: ContextoDaEtapa;
}

export interface OficinaParaOBot {
  nome: string;
  mensagemBoasVindas: string | null;
  /** Pelo menos um pneu cadastrado, mesmo com quantidade 0. */
  temPneusCadastrados: boolean;
}

export interface EntradaDoBot {
  mensagem: MensagemParaOBot;
  conversa: ConversaParaOBot;
  oficina: OficinaParaOBot;
}

export interface RespostaDoBot {
  conteudo: ConteudoDaMensagem;
  novaEtapa: string;
  novoContexto: ContextoDaEtapa;
}

export function responderMensagemDoBot(entrada: EntradaDoBot): RespostaDoBot {
  const { mensagem, conversa, oficina } = entrada;

  // Clique numa opção do menu vale em qualquer etapa, inclusive numa lista antiga.
  if (mensagem.idDaOpcaoEscolhida?.startsWith(PREFIXO_DAS_OPCOES_DO_MENU)) {
    const respostaDaOpcao = responderOpcaoDoMenu(mensagem.idDaOpcaoEscolhida, oficina);
    if (respostaDaOpcao !== null) {
      return respostaDaOpcao;
    }
  }

  if (conversa.etapaAtual === null || ehSaudacaoQueReabreOMenu(mensagem)) {
    return mostrarMenu(boasVindasDaOficina(oficina), oficina);
  }

  // Texto livre, figurinha, áudio, imagem ou id desconhecido.
  // Ignorar "ok"/figurinhas e limitar respostas é da #18.
  return mostrarMenu(TEXTO_NAO_ENTENDI, oficina);
}

/** null quando o id começa com "menu:" mas não é uma opção conhecida. */
function responderOpcaoDoMenu(idDaOpcao: string, oficina: OficinaParaOBot): RespostaDoBot | null {
  switch (idDaOpcao) {
    case IDS_DO_MENU.precos:
      // #11 substitui: preços e serviços.
      return mostrarMenu(TEXTO_DA_OPCAO_EM_CONSTRUCAO, oficina);
    case IDS_DO_MENU.agendar:
      // #13 substitui: agendamento.
      return mostrarMenu(TEXTO_DA_OPCAO_EM_CONSTRUCAO, oficina);
    case IDS_DO_MENU.pneus:
      // #12 substitui: consulta de pneus.
      return mostrarMenu(TEXTO_DA_OPCAO_EM_CONSTRUCAO, oficina);
    case IDS_DO_MENU.informacoes:
      // #15 substitui: endereço e horário.
      return mostrarMenu(TEXTO_DA_OPCAO_EM_CONSTRUCAO, oficina);
    case IDS_DO_MENU.atendente:
      // #16 substitui: falar com atendente.
      return mostrarMenu(TEXTO_DA_OPCAO_EM_CONSTRUCAO, oficina);
    default:
      return null;
  }
}

function mostrarMenu(corpo: string, oficina: OficinaParaOBot): RespostaDoBot {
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

function ehSaudacaoQueReabreOMenu(mensagem: MensagemParaOBot): boolean {
  if (mensagem.idDaOpcaoEscolhida !== null || mensagem.conteudoTexto === null) {
    return false;
  }
  return (SAUDACOES_QUE_REABREM_O_MENU as readonly string[]).includes(normalizarTexto(mensagem.conteudoTexto));
}

/** Minúsculas, sem acentos, sem espaços e pontuação nas pontas, espaços internos únicos. */
export function normalizarTexto(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/^[\s\p{P}]+|[\s\p{P}]+$/gu, '')
    .replace(/\s+/g, ' ');
}
