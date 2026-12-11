// Envio de mensagens pelo WhatsApp: o bot fala com CanalDeMensagens, nunca
// direto com a Meta. Hoje o adaptador aponta para o simulador; depois, para
// a Cloud API, só trocando a configuração.

export interface DestinoDaMensagem {
  /** Número da oficina que envia (phone_number_id da Meta). */
  phoneNumberId: string;
  /** wa_id do cliente que recebe. */
  telefoneWhatsapp: string;
}

export interface BotaoDeResposta {
  id: string;
  titulo: string;
}

export interface MensagemComBotoes {
  corpo: string;
  botoes: BotaoDeResposta[];
}

export interface LinhaDaLista {
  id: string;
  titulo: string;
  descricao?: string;
}

export interface SecaoDaLista {
  titulo: string;
  linhas: LinhaDaLista[];
}

export interface MensagemComLista {
  corpo: string;
  textoDoBotao: string;
  secoes: SecaoDaLista[];
}

export interface ResultadoDoEnvio {
  whatsappMessageId: string;
}

export interface CanalDeMensagens {
  enviarTexto(destino: DestinoDaMensagem, texto: string): Promise<ResultadoDoEnvio>;
  enviarBotoes(destino: DestinoDaMensagem, mensagem: MensagemComBotoes): Promise<ResultadoDoEnvio>;
  enviarLista(destino: DestinoDaMensagem, mensagem: MensagemComLista): Promise<ResultadoDoEnvio>;
}

/** Conteúdo serializável (vai no job da fila de envio). */
export type ConteudoDaMensagem =
  | { tipo: 'texto'; texto: string }
  | ({ tipo: 'botoes' } & MensagemComBotoes)
  | ({ tipo: 'lista' } & MensagemComLista);

export function enviarConteudo(
  canal: CanalDeMensagens,
  destino: DestinoDaMensagem,
  conteudo: ConteudoDaMensagem,
): Promise<ResultadoDoEnvio> {
  switch (conteudo.tipo) {
    case 'texto':
      return canal.enviarTexto(destino, conteudo.texto);
    case 'botoes':
      return canal.enviarBotoes(destino, { corpo: conteudo.corpo, botoes: conteudo.botoes });
    case 'lista':
      return canal.enviarLista(destino, { corpo: conteudo.corpo, textoDoBotao: conteudo.textoDoBotao, secoes: conteudo.secoes });
  }
}

/** Tipo e texto para gravar em `mensagem`: botões e lista guardam o corpo. */
export function resumirConteudoParaRegistro(conteudo: ConteudoDaMensagem): { tipo: 'text' | 'interactive'; texto: string } {
  return conteudo.tipo === 'texto' ? { tipo: 'text', texto: conteudo.texto } : { tipo: 'interactive', texto: conteudo.corpo };
}
