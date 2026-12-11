import type { MensagemComBotoes, MensagemComLista } from './tipos-envio.ts';

// Corpos de requisição no formato exato da Cloud API (POST /{phone-number-id}/messages).
// Os limites vêm da documentação oficial da Meta (mensagens de texto, botões de
// resposta e lista). Estourar um limite lança ErroDeLimiteDoWhatsapp antes do envio.

export const LIMITES_DO_WHATSAPP = {
  texto: 4096,
  corpoComBotoes: 1024,
  quantidadeDeBotoes: 3,
  tituloDoBotao: 20,
  idDoBotao: 256,
  corpoDaLista: 4096,
  textoDoBotaoDaLista: 20,
  quantidadeDeSecoes: 10,
  tituloDaSecao: 24,
  linhasNoTotal: 10,
  tituloDaLinha: 24,
  descricaoDaLinha: 72,
  idDaLinha: 200,
} as const;

export class ErroDeLimiteDoWhatsapp extends Error {
  name = 'ErroDeLimiteDoWhatsapp';
}

interface CorpoBaseDeEnvio {
  messaging_product: 'whatsapp';
  recipient_type: 'individual';
  to: string;
}

export interface CorpoDeEnvioDeTexto extends CorpoBaseDeEnvio {
  type: 'text';
  text: { body: string };
}

export interface CorpoDeEnvioDeBotoes extends CorpoBaseDeEnvio {
  type: 'interactive';
  interactive: {
    type: 'button';
    body: { text: string };
    action: { buttons: { type: 'reply'; reply: { id: string; title: string } }[] };
  };
}

export interface CorpoDeEnvioDeLista extends CorpoBaseDeEnvio {
  type: 'interactive';
  interactive: {
    type: 'list';
    body: { text: string };
    action: {
      button: string;
      sections: { title: string; rows: { id: string; title: string; description?: string }[] }[];
    };
  };
}

export type CorpoDeEnvio = CorpoDeEnvioDeTexto | CorpoDeEnvioDeBotoes | CorpoDeEnvioDeLista;

function cabecalhoDoEnvio(telefoneWhatsapp: string): CorpoBaseDeEnvio {
  return { messaging_product: 'whatsapp', recipient_type: 'individual', to: telefoneWhatsapp };
}

function exigirTexto(valor: string, descricao: string, tamanhoMaximo: number): void {
  if (valor.trim().length === 0) {
    throw new ErroDeLimiteDoWhatsapp(`${descricao} não pode ficar vazio`);
  }
  // A Meta conta caracteres; [...valor] conta emojis como um caractere só.
  const quantidadeDeCaracteres = [...valor].length;
  if (quantidadeDeCaracteres > tamanhoMaximo) {
    throw new ErroDeLimiteDoWhatsapp(`${descricao} tem ${quantidadeDeCaracteres} caracteres; o limite do WhatsApp é ${tamanhoMaximo}`);
  }
}

function exigirValoresUnicos(valores: string[], descricao: string): void {
  const repetido = valores.find((valor, posicao) => valores.indexOf(valor) !== posicao);
  if (repetido !== undefined) {
    throw new ErroDeLimiteDoWhatsapp(`${descricao} repetido: "${repetido}"; cada um precisa ser único`);
  }
}

export function montarCorpoDeTexto(telefoneWhatsapp: string, texto: string): CorpoDeEnvioDeTexto {
  exigirTexto(texto, 'O texto', LIMITES_DO_WHATSAPP.texto);
  return { ...cabecalhoDoEnvio(telefoneWhatsapp), type: 'text', text: { body: texto } };
}

export function montarCorpoDeBotoes(telefoneWhatsapp: string, mensagem: MensagemComBotoes): CorpoDeEnvioDeBotoes {
  exigirTexto(mensagem.corpo, 'O corpo da mensagem com botões', LIMITES_DO_WHATSAPP.corpoComBotoes);
  if (mensagem.botoes.length === 0 || mensagem.botoes.length > LIMITES_DO_WHATSAPP.quantidadeDeBotoes) {
    throw new ErroDeLimiteDoWhatsapp(
      `A mensagem tem ${mensagem.botoes.length} botões; o WhatsApp aceita de 1 a ${LIMITES_DO_WHATSAPP.quantidadeDeBotoes}`,
    );
  }
  for (const botao of mensagem.botoes) {
    exigirTexto(botao.id, 'O id do botão', LIMITES_DO_WHATSAPP.idDoBotao);
    exigirTexto(botao.titulo, `O título do botão "${botao.titulo}"`, LIMITES_DO_WHATSAPP.tituloDoBotao);
  }
  exigirValoresUnicos(mensagem.botoes.map((botao) => botao.id), 'Id de botão');
  exigirValoresUnicos(mensagem.botoes.map((botao) => botao.titulo), 'Título de botão');

  return {
    ...cabecalhoDoEnvio(telefoneWhatsapp),
    type: 'interactive',
    interactive: {
      type: 'button',
      body: { text: mensagem.corpo },
      action: { buttons: mensagem.botoes.map((botao) => ({ type: 'reply', reply: { id: botao.id, title: botao.titulo } })) },
    },
  };
}

export function montarCorpoDeLista(telefoneWhatsapp: string, mensagem: MensagemComLista): CorpoDeEnvioDeLista {
  exigirTexto(mensagem.corpo, 'O corpo da lista', LIMITES_DO_WHATSAPP.corpoDaLista);
  exigirTexto(mensagem.textoDoBotao, 'O texto do botão da lista', LIMITES_DO_WHATSAPP.textoDoBotaoDaLista);
  if (mensagem.secoes.length === 0 || mensagem.secoes.length > LIMITES_DO_WHATSAPP.quantidadeDeSecoes) {
    throw new ErroDeLimiteDoWhatsapp(
      `A lista tem ${mensagem.secoes.length} seções; o WhatsApp aceita de 1 a ${LIMITES_DO_WHATSAPP.quantidadeDeSecoes}`,
    );
  }

  const todasAsLinhas = mensagem.secoes.flatMap((secao) => secao.linhas);
  if (todasAsLinhas.length === 0 || todasAsLinhas.length > LIMITES_DO_WHATSAPP.linhasNoTotal) {
    throw new ErroDeLimiteDoWhatsapp(
      `A lista tem ${todasAsLinhas.length} linhas no total; o WhatsApp aceita de 1 a ${LIMITES_DO_WHATSAPP.linhasNoTotal}`,
    );
  }
  for (const secao of mensagem.secoes) {
    exigirTexto(secao.titulo, 'O título da seção', LIMITES_DO_WHATSAPP.tituloDaSecao);
    if (secao.linhas.length === 0) {
      throw new ErroDeLimiteDoWhatsapp(`A seção "${secao.titulo}" não tem linhas`);
    }
  }
  for (const linha of todasAsLinhas) {
    exigirTexto(linha.id, 'O id da linha', LIMITES_DO_WHATSAPP.idDaLinha);
    exigirTexto(linha.titulo, `O título da linha "${linha.titulo}"`, LIMITES_DO_WHATSAPP.tituloDaLinha);
    if (linha.descricao !== undefined) {
      exigirTexto(linha.descricao, `A descrição da linha "${linha.titulo}"`, LIMITES_DO_WHATSAPP.descricaoDaLinha);
    }
  }
  exigirValoresUnicos(todasAsLinhas.map((linha) => linha.id), 'Id de linha');

  return {
    ...cabecalhoDoEnvio(telefoneWhatsapp),
    type: 'interactive',
    interactive: {
      type: 'list',
      body: { text: mensagem.corpo },
      action: {
        button: mensagem.textoDoBotao,
        sections: mensagem.secoes.map((secao) => ({
          title: secao.titulo,
          rows: secao.linhas.map((linha) => ({
            id: linha.id,
            title: linha.titulo,
            ...(linha.descricao !== undefined ? { description: linha.descricao } : {}),
          })),
        })),
      },
    },
  };
}
