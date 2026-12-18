import { ehSoEncerramento } from './entender-texto.ts';
import type { MensagemParaOBot } from './responder-mensagem-do-bot.ts';

// Mensagens picadas (issue #18): peça pura que transforma o grupo de mensagens pendentes de
// uma conversa numa entrada só para responderMensagemDoBot.

/** Figurinha e reação (o WhatsApp manda a reação como uma mensagem do tipo "reaction"). */
const TIPOS_SEM_RESPOSTA = ['sticker', 'reaction'];

/**
 * Todas as mensagens do grupo são encerramento ("ok", "obrigado", "👍"), figurinha ou reação:
 * o bot não responde. Encerramento junto com outro conteúdo no grupo: responde normalmente.
 */
export function grupoSoTemEncerramentos(mensagensDoGrupo: MensagemParaOBot[]): boolean {
  return mensagensDoGrupo.every(
    (mensagem) =>
      TIPOS_SEM_RESPOSTA.includes(mensagem.tipo) ||
      (mensagem.tipo === 'text' && mensagem.conteudoTexto !== null && ehSoEncerramento(mensagem.conteudoTexto)),
  );
}

/**
 * O grupo, em ordem, vira uma mensagem: se a última é um clique (botão ou lista), vale o
 * clique; senão, os textos das mensagens de texto, juntados com "\n", viram uma mensagem de
 * texto com o instante da última. Sem nenhum texto (figurinha, áudio...), vale a última.
 */
export function montarMensagemDoGrupo(mensagensDoGrupo: MensagemParaOBot[]): MensagemParaOBot {
  const ultimaMensagem = mensagensDoGrupo.at(-1);
  if (ultimaMensagem === undefined) {
    throw new Error('O grupo de mensagens está vazio');
  }
  if (ultimaMensagem.idDaOpcaoEscolhida !== null) {
    return ultimaMensagem;
  }
  const textos = mensagensDoGrupo
    .filter((mensagem) => mensagem.tipo === 'text' && mensagem.conteudoTexto !== null)
    .map((mensagem) => mensagem.conteudoTexto!);
  if (textos.length === 0) {
    return ultimaMensagem;
  }
  return { tipo: 'text', conteudoTexto: textos.join('\n'), idDaOpcaoEscolhida: null, recebidaEm: ultimaMensagem.recebidaEm };
}
