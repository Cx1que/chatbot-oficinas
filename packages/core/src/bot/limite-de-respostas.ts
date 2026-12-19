import { conversaRecomecou, ETAPA_MENU, responderMensagemDoBot, type ConversaParaOBot, type EntradaDoBot, type MensagemParaOBot, type RespostaDoBot } from './responder-mensagem-do-bot.ts';

// Limite de respostas do bot por conversa (issue #18): função PURA. O worker carrega a contagem
// (conversa.quantidade_respostas_bot) e o limite da oficina, e grava a nova contagem junto com a etapa.

/** A última resposta do bot na conversa, no lugar da resposta do fluxo. */
export const TEXTO_DE_ENCAMINHAMENTO_PELO_LIMITE = 'Vou chamar alguém da oficina para continuar o seu atendimento 🙂';

export interface LimiteDeRespostasDaConversa {
  /** Respostas do bot já enfileiradas nesta conversa (conversa.quantidade_respostas_bot). */
  quantidadeRespostasBot: number;
  /** oficina.limite_respostas_bot_por_conversa (5 a 100, padrão 30). */
  limiteRespostasBotPorConversa: number;
}

export type DecisaoDoBot =
  | { responde: true; resposta: RespostaDoBot; novaQuantidadeRespostasBot: number }
  /** Limite atingido: sem resposta, e a etapa e a contagem ficam como estão. */
  | { responde: false };

/**
 * A resposta do bot respeitando o limite da conversa. A contagem zera quando a conversa
 * recomeça (#97, mais de 12h desde a mensagem anterior do cliente): a resposta do recomeço
 * já conta como 1.
 * - quantidade < limite - 1: a resposta do fluxo (responderMensagemDoBot);
 * - quantidade = limite - 1: TEXTO_DE_ENCAMINHAMENTO_PELO_LIMITE, sem mudar a etapa (a última);
 * - quantidade >= limite: não responde.
 */
export function decidirRespostaDoBot(entrada: EntradaDoBot, limiteDeRespostas: LimiteDeRespostasDaConversa): DecisaoDoBot {
  const { mensagem, conversa } = entrada;
  const quantidadeRespostasBot = quantidadeEfetivaDeRespostas(mensagem, conversa, limiteDeRespostas);
  const limite = limiteDeRespostas.limiteRespostasBotPorConversa;
  if (quantidadeRespostasBot >= limite) {
    return { responde: false };
  }
  if (quantidadeRespostasBot === limite - 1) {
    // #16 entra aqui: além de avisar, passar a conversa para um humano (conversa.atendida_por_humano),
    // e a devolução ao bot (#22) zera a contagem.
    return {
      responde: true,
      resposta: {
        conteudo: { tipo: 'texto', texto: TEXTO_DE_ENCAMINHAMENTO_PELO_LIMITE },
        // A etapa fica como está; sem etapa (limite atingido logo na primeira resposta, o que o mínimo de 5 impede), o menu.
        novaEtapa: conversa.etapaAtual ?? ETAPA_MENU,
        novoContexto: conversa.contextoEtapa,
        avisoForaDoHorarioDado: false,
      },
      novaQuantidadeRespostasBot: quantidadeRespostasBot + 1,
    };
  }
  return { responde: true, resposta: responderMensagemDoBot(entrada), novaQuantidadeRespostasBot: quantidadeRespostasBot + 1 };
}

/**
 * Se a resposta a esta mensagem vai ser a do fluxo (e não o encaminhamento nem o silêncio do limite).
 * O worker consulta antes de gravar um agendamento confirmado pelo bot (#13): sem a resposta do
 * fluxo, o cliente não saberia que o horário foi marcado.
 */
export function limitePermiteRespostaDoFluxo(
  mensagem: MensagemParaOBot,
  conversa: ConversaParaOBot,
  limiteDeRespostas: LimiteDeRespostasDaConversa,
): boolean {
  return quantidadeEfetivaDeRespostas(mensagem, conversa, limiteDeRespostas) < limiteDeRespostas.limiteRespostasBotPorConversa - 1;
}

/** A contagem que vale para esta mensagem: zera quando a conversa recomeça (#97). */
function quantidadeEfetivaDeRespostas(mensagem: MensagemParaOBot, conversa: ConversaParaOBot, limiteDeRespostas: LimiteDeRespostasDaConversa): number {
  return conversaRecomecou(mensagem, conversa) ? 0 : limiteDeRespostas.quantidadeRespostasBot;
}
