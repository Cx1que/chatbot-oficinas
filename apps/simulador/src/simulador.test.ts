import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { FastifyInstance } from 'fastify';
import {
  assinaturaDoWebhookEhValida,
  calcularAssinaturaDoWebhook,
  criarCanalHttpDaCloudApi,
  ErroDeEnvioDoWhatsapp,
  extrairEventosDoWebhook,
} from '@oficinabot/whatsapp';
import { montarWebhookDeMensagem, montarWebhookDeStatus } from './payloads-webhook.ts';
import { construirSimulador } from './servidor.ts';

const SEGREDO_DO_APP = 'segredo-do-app-de-teste';
const TOKEN_DE_ACESSO = 'token-do-simulador-de-teste';
const REMETENTE = { phoneNumberId: 'simulador-oficina-teste', telefone: '5511977776666', nome: 'Maria' };

describe('payloads do simulador no formato da Meta', () => {
  function assinarELer(payload: object) {
    const corpoBruto = Buffer.from(JSON.stringify(payload));
    const assinatura = calcularAssinaturaDoWebhook(corpoBruto, SEGREDO_DO_APP);
    assert.equal(assinaturaDoWebhookEhValida(corpoBruto, assinatura, SEGREDO_DO_APP), true);
    return extrairEventosDoWebhook(JSON.parse(corpoBruto.toString('utf8')));
  }

  it('texto: assinatura válida e lido como mensagem de texto', () => {
    const momento = new Date('2026-12-11T12:00:00Z');
    const eventos = assinarELer(montarWebhookDeMensagem(REMETENTE, 'wamid.simulador-1', { tipo: 'texto', texto: 'Oi, tem pneu?' }, momento));

    assert.deepEqual(eventos, [
      {
        tipoEvento: 'mensagem_recebida',
        phoneNumberId: REMETENTE.phoneNumberId,
        telefoneWhatsapp: REMETENTE.telefone,
        nomePerfil: 'Maria',
        whatsappMessageId: 'wamid.simulador-1',
        tipo: 'text',
        conteudoTexto: 'Oi, tem pneu?',
        idDaOpcaoEscolhida: null,
        recebidaEm: momento,
      },
    ]);
  });

  it('button_reply: lido como interactive com o título e o id do botão', () => {
    const [evento] = assinarELer(
      montarWebhookDeMensagem(REMETENTE, 'wamid.simulador-2', {
        tipo: 'resposta_botao',
        idDaOpcao: 'agendar',
        tituloDaOpcao: 'Agendar',
        idDaMensagemDoBot: 'wamid.bot-1',
      }),
    );
    assert.ok(evento?.tipoEvento === 'mensagem_recebida');
    assert.equal(evento.tipo, 'interactive');
    assert.equal(evento.conteudoTexto, 'Agendar');
    assert.equal(evento.idDaOpcaoEscolhida, 'agendar');
  });

  it('list_reply: lido como interactive com o título e o id da linha', () => {
    const [evento] = assinarELer(
      montarWebhookDeMensagem(REMETENTE, 'wamid.simulador-3', {
        tipo: 'resposta_lista',
        idDaOpcao: 'alinhamento',
        tituloDaOpcao: 'Alinhamento',
        descricaoDaOpcao: 'Com balanceamento',
        idDaMensagemDoBot: 'wamid.bot-2',
      }),
    );
    assert.ok(evento?.tipoEvento === 'mensagem_recebida');
    assert.equal(evento.tipo, 'interactive');
    assert.equal(evento.conteudoTexto, 'Alinhamento');
    assert.equal(evento.idDaOpcaoEscolhida, 'alinhamento');
  });

  it('status: lido como status de entrega', () => {
    const eventos = assinarELer(montarWebhookDeStatus(REMETENTE.phoneNumberId, REMETENTE.telefone, 'wamid.bot-3', 'delivered'));
    assert.equal(eventos[0]?.tipoEvento, 'status_entrega');
    assert.ok(eventos[0]?.tipoEvento === 'status_entrega');
    assert.equal(eventos[0].status, 'entregue');
  });
});

describe('servidor do simulador', () => {
  interface ChamadaAoWebhook {
    url: string;
    assinatura: string;
    corpoBruto: Buffer;
  }

  let simulador: FastifyInstance;
  let urlDaApiSimulada: string;
  let chamadasAoWebhook: ChamadaAoWebhook[];
  let statusHttpDoWebhook: number;

  // Faz o papel do webhook da API: guarda o que recebeu e responde o status configurado.
  const webhookFalso: typeof fetch = async (url, opcoes) => {
    chamadasAoWebhook.push({
      url: String(url),
      assinatura: String((opcoes?.headers as Record<string, string>)['x-hub-signature-256']),
      corpoBruto: Buffer.from(opcoes?.body as Buffer),
    });
    return new Response(statusHttpDoWebhook === 200 ? '' : '{"message":"assinatura inválida"}', { status: statusHttpDoWebhook });
  };

  before(async () => {
    simulador = construirSimulador(
      { porta: 0, urlDoWebhook: 'http://webhook.falso/webhooks/whatsapp', segredoDoApp: SEGREDO_DO_APP, tokenDeAcesso: TOKEN_DE_ACESSO },
      { buscar: webhookFalso, intervaloDosStatusEmMilissegundos: 10, logger: false },
    );
    await simulador.listen({ host: '127.0.0.1', port: 0 });
    urlDaApiSimulada = `http://127.0.0.1:${(simulador.server.address() as AddressInfo).port}/v23.0`;
  });

  after(async () => {
    await simulador.close();
  });

  beforeEach(async () => {
    chamadasAoWebhook = [];
    statusHttpDoWebhook = 200;
    await simulador.inject({ method: 'POST', url: '/simulador/limpar' });
  });

  it('mensagem do cliente vai ao webhook assinada com o App Secret, no formato da Meta', async () => {
    const resposta = await simulador.inject({
      method: 'POST',
      url: '/simulador/mensagens',
      payload: { ...REMETENTE, tipo: 'texto', texto: 'Olá' },
    });

    assert.equal(resposta.statusCode, 200);
    assert.deepEqual(resposta.json().respostaDoWebhook, { statusHttp: 200, aceita: true, detalhe: 'OK' });
    assert.equal(chamadasAoWebhook.length, 1);
    const [chamada] = chamadasAoWebhook as [ChamadaAoWebhook];
    assert.equal(chamada.url, 'http://webhook.falso/webhooks/whatsapp');
    assert.equal(assinaturaDoWebhookEhValida(chamada.corpoBruto, chamada.assinatura, SEGREDO_DO_APP), true);
    const [evento] = extrairEventosDoWebhook(JSON.parse(chamada.corpoBruto.toString('utf8')));
    assert.ok(evento?.tipoEvento === 'mensagem_recebida');
    assert.equal(evento.conteudoTexto, 'Olá');
    assert.match(evento.whatsappMessageId, /^wamid\.simulador-[0-9a-f-]{36}$/);
  });

  it('mostra quando o webhook recusa (ex.: 401 por segredo errado)', async () => {
    statusHttpDoWebhook = 401;
    const resposta = await simulador.inject({ method: 'POST', url: '/simulador/mensagens', payload: { ...REMETENTE, tipo: 'texto', texto: 'Olá' } });
    assert.equal(resposta.json().respostaDoWebhook.aceita, false);
    assert.match(resposta.json().respostaDoWebhook.detalhe, /HTTP 401/);
  });

  it('a imitação da Cloud API recusa token errado com o erro no formato da Meta', async () => {
    const canalComTokenErrado = criarCanalHttpDaCloudApi({ urlBase: urlDaApiSimulada, tokenDeAcesso: 'token-errado' });
    await assert.rejects(canalComTokenErrado.enviarTexto({ phoneNumberId: 'x', telefoneWhatsapp: '1' }, 'oi'), (erro: unknown) => {
      assert.ok(erro instanceof ErroDeEnvioDoWhatsapp);
      assert.equal(erro.statusHttp, 401);
      assert.match(erro.message, /Invalid OAuth access token/);
      return true;
    });
  });

  it('o adaptador HTTP envia ao simulador e recebe um wamid; depois vêm os status sent, delivered e read assinados', async () => {
    const canal = criarCanalHttpDaCloudApi({ urlBase: urlDaApiSimulada, tokenDeAcesso: TOKEN_DE_ACESSO });

    const { whatsappMessageId } = await canal.enviarBotoes(
      { phoneNumberId: REMETENTE.phoneNumberId, telefoneWhatsapp: REMETENTE.telefone },
      { corpo: 'Escolha', botoes: [{ id: 'agendar', titulo: 'Agendar' }] },
    );
    assert.match(whatsappMessageId, /^wamid\.simulador-[0-9a-f-]{36}$/);

    // Espera os três status (intervalo de 10 ms no teste).
    for (let tentativa = 0; tentativa < 50 && chamadasAoWebhook.length < 3; tentativa += 1) {
      await new Promise((resolver) => setTimeout(resolver, 10));
    }
    const statusRecebidos = chamadasAoWebhook.map((chamada) => {
      assert.equal(assinaturaDoWebhookEhValida(chamada.corpoBruto, chamada.assinatura, SEGREDO_DO_APP), true);
      const [evento] = extrairEventosDoWebhook(JSON.parse(chamada.corpoBruto.toString('utf8')));
      assert.ok(evento?.tipoEvento === 'status_entrega');
      assert.equal(evento.whatsappMessageId, whatsappMessageId);
      return evento.status;
    });
    assert.deepEqual(statusRecebidos, ['enviada', 'entregue', 'lida']);
  });
});
