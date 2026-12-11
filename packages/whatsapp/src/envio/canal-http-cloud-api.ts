import {
  montarCorpoDeBotoes,
  montarCorpoDeLista,
  montarCorpoDeTexto,
  type CorpoDeEnvio,
} from './montar-corpo-de-envio.ts';
import type { CanalDeMensagens, DestinoDaMensagem, ResultadoDoEnvio } from './tipos-envio.ts';

// Adaptador único, no formato da Cloud API. Só a configuração muda:
//   desenvolvimento: urlBase = http://127.0.0.1:3100/v23.0 (simulador)
//   produção:        urlBase = https://graph.facebook.com/v23.0 (Meta), com o token real

export interface ConfiguracaoDoCanalHttp {
  /** Ex.: https://graph.facebook.com/v23.0 (sem a barra final). */
  urlBase: string;
  tokenDeAcesso: string;
  /** Tempo máximo de cada envio. Padrão: 15 s. */
  tempoLimiteEmMilissegundos?: number;
  /** Troca o fetch global (testes). */
  buscar?: typeof fetch;
}

/** Falha HTTP no envio. A mensagem traz o status e o erro da Meta, nunca o token. */
export class ErroDeEnvioDoWhatsapp extends Error {
  name = 'ErroDeEnvioDoWhatsapp';
  statusHttp: number;

  constructor(statusHttp: number, mensagemDoErro: string) {
    super(`Envio ao WhatsApp falhou com HTTP ${statusHttp}: ${mensagemDoErro}`);
    this.statusHttp = statusHttp;
  }
}

export function criarCanalHttpDaCloudApi(configuracao: ConfiguracaoDoCanalHttp): CanalDeMensagens {
  const urlBase = configuracao.urlBase.replace(/\/+$/, '');
  const buscar = configuracao.buscar ?? fetch;
  const tempoLimite = configuracao.tempoLimiteEmMilissegundos ?? 15_000;

  async function enviar(destino: DestinoDaMensagem, corpo: CorpoDeEnvio): Promise<ResultadoDoEnvio> {
    const resposta = await buscar(`${urlBase}/${encodeURIComponent(destino.phoneNumberId)}/messages`, {
      method: 'POST',
      headers: { authorization: `Bearer ${configuracao.tokenDeAcesso}`, 'content-type': 'application/json' },
      body: JSON.stringify(corpo),
      signal: AbortSignal.timeout(tempoLimite),
    });

    const textoDaResposta = await resposta.text();
    let corpoDaResposta: unknown = null;
    try {
      corpoDaResposta = textoDaResposta ? JSON.parse(textoDaResposta) : null;
    } catch {
      // resposta que não é JSON: o texto bruto entra na mensagem de erro abaixo
    }

    if (!resposta.ok) {
      // Formato de erro da Meta: { "error": { "message": "...", "code": 190, ... } }
      const mensagemDaMeta = (corpoDaResposta as { error?: { message?: unknown } } | null)?.error?.message;
      throw new ErroDeEnvioDoWhatsapp(
        resposta.status,
        typeof mensagemDaMeta === 'string' ? mensagemDaMeta : textoDaResposta.slice(0, 300) || resposta.statusText,
      );
    }

    const whatsappMessageId = (corpoDaResposta as { messages?: { id?: unknown }[] } | null)?.messages?.[0]?.id;
    if (typeof whatsappMessageId !== 'string' || !whatsappMessageId) {
      throw new ErroDeEnvioDoWhatsapp(resposta.status, 'resposta sem messages[0].id');
    }
    return { whatsappMessageId };
  }

  // async: um limite estourado na montagem vira Promise rejeitada, como a interface promete,
  // e não uma exceção síncrona que escaparia de quem trata o erro com .catch().
  return {
    enviarTexto: async (destino, texto) => enviar(destino, montarCorpoDeTexto(destino.telefoneWhatsapp, texto)),
    enviarBotoes: async (destino, mensagem) => enviar(destino, montarCorpoDeBotoes(destino.telefoneWhatsapp, mensagem)),
    enviarLista: async (destino, mensagem) => enviar(destino, montarCorpoDeLista(destino.telefoneWhatsapp, mensagem)),
  };
}
