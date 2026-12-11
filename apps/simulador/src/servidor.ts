import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import Fastify, { type FastifyInstance } from 'fastify';
import { calcularAssinaturaDoWebhook } from '@oficinabot/whatsapp';
import type { ConfiguracaoDoSimulador } from './configuracao.ts';
import {
  montarWebhookDeMensagem,
  montarWebhookDeStatus,
  type MensagemDoClienteSimulado,
  type RemetenteSimulado,
  type StatusSimulado,
} from './payloads-webhook.ts';

// Simulador local do WhatsApp (só desenvolvimento). Faz os dois papéis da Meta:
//  - recebe os envios do bot em POST /v23.0/:phoneNumberId/messages, como a Cloud API;
//  - manda ao webhook da API, assinadas, as mensagens do "cliente" e os status de entrega.
// Tudo em memória. A página (public/) acompanha por Server-Sent Events.

export interface BotaoNaTela {
  id: string;
  titulo: string;
}

export interface ListaNaTela {
  textoDoBotao: string;
  secoes: { titulo: string; linhas: { id: string; titulo: string; descricao?: string }[] }[];
}

export interface MensagemNaTela {
  whatsappMessageId: string;
  autor: 'cliente' | 'bot';
  phoneNumberId: string;
  telefone: string;
  horario: string; // ISO 8601
  texto: string;
  botoes?: BotaoNaTela[];
  lista?: ListaNaTela;
  /** Mensagens do bot: último status aceito pelo webhook. */
  statusDeEntrega?: 'enviada' | 'entregue' | 'lida' | null;
  /** Mensagens do cliente: o que o webhook respondeu. */
  respostaDoWebhook?: { statusHttp: number; aceita: boolean; detalhe: string };
}

export interface DependenciasDoSimulador {
  /** Troca o fetch usado para chamar o webhook (testes). */
  buscar?: typeof fetch;
  /** Intervalo entre os status sent, delivered e read. Padrão: 1 s. */
  intervaloDosStatusEmMilissegundos?: number;
  logger?: boolean;
}

const STATUS_DO_WEBHOOK_PARA_TELA: Record<StatusSimulado, 'enviada' | 'entregue' | 'lida'> = {
  sent: 'enviada',
  delivered: 'entregue',
  read: 'lida',
};

const ARQUIVOS_DA_PAGINA: Record<string, { arquivo: string; tipo: string }> = {
  '/': { arquivo: 'index.html', tipo: 'text/html; charset=utf-8' },
  '/app.js': { arquivo: 'app.js', tipo: 'text/javascript; charset=utf-8' },
  '/estilo.css': { arquivo: 'estilo.css', tipo: 'text/css; charset=utf-8' },
};

function erroNoFormatoDaMeta(mensagem: string, codigo: number) {
  return { error: { message: mensagem, type: 'OAuthException', code: codigo } };
}

/** Lê o corpo enviado pelo bot (formato da Cloud API) e devolve o que a tela mostra, ou o motivo da recusa. */
function lerCorpoDoEnvio(corpo: unknown): { conteudo: Pick<MensagemNaTela, 'texto' | 'botoes' | 'lista'>; para: string } | { erro: string } {
  const envio = corpo as {
    messaging_product?: unknown;
    to?: unknown;
    type?: unknown;
    text?: { body?: unknown };
    interactive?: {
      type?: unknown;
      body?: { text?: unknown };
      action?: {
        buttons?: { reply?: { id?: unknown; title?: unknown } }[];
        button?: unknown;
        sections?: { title?: unknown; rows?: { id?: unknown; title?: unknown; description?: unknown }[] }[];
      };
    };
  } | null;

  if (envio?.messaging_product !== 'whatsapp') {
    return { erro: '(#100) messaging_product deve ser "whatsapp"' };
  }
  if (typeof envio.to !== 'string' || !envio.to) {
    return { erro: '(#100) Campo "to" ausente' };
  }
  if (envio.type === 'text' && typeof envio.text?.body === 'string') {
    return { para: envio.to, conteudo: { texto: envio.text.body } };
  }
  if (envio.type === 'interactive' && typeof envio.interactive?.body?.text === 'string') {
    const corpoDoTexto = envio.interactive.body.text;
    if (envio.interactive.type === 'button' && Array.isArray(envio.interactive.action?.buttons)) {
      return {
        para: envio.to,
        conteudo: {
          texto: corpoDoTexto,
          botoes: envio.interactive.action.buttons.map((botao) => ({ id: String(botao.reply?.id), titulo: String(botao.reply?.title) })),
        },
      };
    }
    if (envio.interactive.type === 'list' && Array.isArray(envio.interactive.action?.sections)) {
      return {
        para: envio.to,
        conteudo: {
          texto: corpoDoTexto,
          lista: {
            textoDoBotao: String(envio.interactive.action.button),
            secoes: envio.interactive.action.sections.map((secao) => ({
              titulo: String(secao.title),
              linhas: (secao.rows ?? []).map((linha) => ({
                id: String(linha.id),
                titulo: String(linha.title),
                ...(typeof linha.description === 'string' ? { descricao: linha.description } : {}),
              })),
            })),
          },
        },
      };
    }
  }
  return { erro: '(#100) Tipo de mensagem não suportado pelo simulador (só text e interactive button/list)' };
}

export function construirSimulador(configuracao: ConfiguracaoDoSimulador, dependencias: DependenciasDoSimulador = {}): FastifyInstance {
  const app = Fastify({ logger: dependencias.logger ?? true });
  const buscar = dependencias.buscar ?? fetch;
  const intervaloDosStatus = dependencias.intervaloDosStatusEmMilissegundos ?? 1_000;

  const mensagens: MensagemNaTela[] = [];
  const opcoes = { statusAutomaticos: true };
  const conexoesDaPagina = new Set<ServerResponse>();
  const temporizadores = new Set<NodeJS.Timeout>();

  function estadoAtual() {
    return { mensagens, opcoes, urlDoWebhook: configuracao.urlDoWebhook };
  }

  function avisarPagina(): void {
    const evento = `data: ${JSON.stringify(estadoAtual())}\n\n`;
    for (const conexao of conexoesDaPagina) {
      conexao.write(evento);
    }
  }

  /** Assina com o App Secret e faz o POST no webhook da API, como a Meta. */
  async function postarNoWebhook(payload: object): Promise<{ statusHttp: number; aceita: boolean; detalhe: string }> {
    const corpo = Buffer.from(JSON.stringify(payload));
    try {
      const resposta = await buscar(configuracao.urlDoWebhook, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-hub-signature-256': calcularAssinaturaDoWebhook(corpo, configuracao.segredoDoApp),
        },
        body: corpo,
        signal: AbortSignal.timeout(10_000),
      });
      const textoDaResposta = (await resposta.text()).slice(0, 200);
      return {
        statusHttp: resposta.status,
        aceita: resposta.ok,
        detalhe: resposta.ok ? 'OK' : `HTTP ${resposta.status}${textoDaResposta ? `: ${textoDaResposta}` : ''}`,
      };
    } catch (erro) {
      return {
        statusHttp: 0,
        aceita: false,
        detalhe: `Não foi possível chamar o webhook em ${configuracao.urlDoWebhook} (${(erro as Error).message}). A API está rodando?`,
      };
    }
  }

  function agendarStatusDeEntrega(mensagemDoBot: MensagemNaTela): void {
    const sequencia: StatusSimulado[] = ['sent', 'delivered', 'read'];
    sequencia.forEach((status, posicao) => {
      const temporizador = setTimeout(async () => {
        temporizadores.delete(temporizador);
        if (!opcoes.statusAutomaticos || !mensagens.includes(mensagemDoBot)) {
          return;
        }
        const resultado = await postarNoWebhook(
          montarWebhookDeStatus(mensagemDoBot.phoneNumberId, mensagemDoBot.telefone, mensagemDoBot.whatsappMessageId, status),
        );
        if (resultado.aceita) {
          mensagemDoBot.statusDeEntrega = STATUS_DO_WEBHOOK_PARA_TELA[status];
          avisarPagina();
        } else {
          app.log.warn(`Status ${status} recusado pelo webhook: ${resultado.detalhe}`);
        }
      }, intervaloDosStatus * (posicao + 1));
      temporizador.unref();
      temporizadores.add(temporizador);
    });
  }

  // Página: arquivos estáticos lidos de public/ (sem build, sem framework).
  for (const [caminho, { arquivo, tipo }] of Object.entries(ARQUIVOS_DA_PAGINA)) {
    app.get(caminho, async (_requisicao, resposta) => {
      const conteudo = await readFile(new URL(`../public/${arquivo}`, import.meta.url));
      return resposta.type(tipo).send(conteudo);
    });
  }

  // Atualização em tempo real (Server-Sent Events): manda o estado inteiro a cada mudança.
  app.get('/simulador/eventos', (requisicao, resposta) => {
    resposta.hijack();
    resposta.raw.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
    conexoesDaPagina.add(resposta.raw);
    resposta.raw.write(`data: ${JSON.stringify(estadoAtual())}\n\n`);
    requisicao.raw.on('close', () => conexoesDaPagina.delete(resposta.raw));
  });

  // O "cliente" manda uma mensagem: o servidor monta o payload da Meta, assina e posta no webhook.
  app.post<{ Body: RemetenteSimulado & MensagemDoClienteSimulado }>('/simulador/mensagens', async (requisicao, resposta) => {
    const { phoneNumberId, telefone, nome, ...mensagem } = requisicao.body ?? ({} as RemetenteSimulado & MensagemDoClienteSimulado);
    if (!phoneNumberId?.trim() || !telefone?.trim()) {
      return resposta.code(400).send({ mensagem: 'Informe o phone_number_id da oficina e o telefone do cliente' });
    }
    if (mensagem.tipo === 'texto' && !mensagem.texto?.trim()) {
      return resposta.code(400).send({ mensagem: 'Mensagem vazia' });
    }
    if (!['texto', 'resposta_botao', 'resposta_lista'].includes(mensagem.tipo)) {
      return resposta.code(400).send({ mensagem: 'Tipo de mensagem desconhecido' });
    }

    const remetente = { phoneNumberId: phoneNumberId.trim(), telefone: telefone.trim(), nome: nome?.trim() || 'Cliente do simulador' };
    const whatsappMessageId = `wamid.simulador-${randomUUID()}`;
    const mensagemNaTela: MensagemNaTela = {
      whatsappMessageId,
      autor: 'cliente',
      phoneNumberId: remetente.phoneNumberId,
      telefone: remetente.telefone,
      horario: new Date().toISOString(),
      texto: mensagem.tipo === 'texto' ? mensagem.texto : mensagem.tituloDaOpcao,
    };
    mensagens.push(mensagemNaTela);
    avisarPagina();

    mensagemNaTela.respostaDoWebhook = await postarNoWebhook(montarWebhookDeMensagem(remetente, whatsappMessageId, mensagem));
    avisarPagina();
    return mensagemNaTela;
  });

  app.post('/simulador/limpar', async () => {
    mensagens.length = 0;
    avisarPagina();
    return { ok: true };
  });

  app.patch<{ Body: { statusAutomaticos?: boolean } }>('/simulador/opcoes', async (requisicao) => {
    if (typeof requisicao.body?.statusAutomaticos === 'boolean') {
      opcoes.statusAutomaticos = requisicao.body.statusAutomaticos;
    }
    avisarPagina();
    return opcoes;
  });

  // Imitação da Cloud API: o worker "envia" para cá quando WHATSAPP_API_URL aponta para o simulador.
  app.post<{ Params: { phoneNumberId: string } }>('/v23.0/:phoneNumberId/messages', async (requisicao, resposta) => {
    if (requisicao.headers.authorization !== `Bearer ${configuracao.tokenDeAcesso}`) {
      return resposta.code(401).send(erroNoFormatoDaMeta('Invalid OAuth access token - Cannot parse access token', 190));
    }
    const leitura = lerCorpoDoEnvio(requisicao.body);
    if ('erro' in leitura) {
      return resposta.code(400).send(erroNoFormatoDaMeta(leitura.erro, 100));
    }

    const mensagemDoBot: MensagemNaTela = {
      whatsappMessageId: `wamid.simulador-${randomUUID()}`,
      autor: 'bot',
      phoneNumberId: requisicao.params.phoneNumberId,
      telefone: leitura.para,
      horario: new Date().toISOString(),
      statusDeEntrega: null,
      ...leitura.conteudo,
    };
    mensagens.push(mensagemDoBot);
    avisarPagina();
    if (opcoes.statusAutomaticos) {
      agendarStatusDeEntrega(mensagemDoBot);
    }

    return {
      messaging_product: 'whatsapp',
      contacts: [{ input: leitura.para, wa_id: leitura.para }],
      messages: [{ id: mensagemDoBot.whatsappMessageId }],
    };
  });

  // Fecha as conexões SSE e cancela os status pendentes; sem isso o close ficaria esperando.
  app.addHook('preClose', async () => {
    for (const temporizador of temporizadores) {
      clearTimeout(temporizador);
    }
    for (const conexao of conexoesDaPagina) {
      conexao.end();
    }
  });

  return app;
}
