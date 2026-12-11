import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { criarPoolDeConexoes } from '@oficinabot/banco';
import { calcularAssinaturaDoWebhook, type DadosJobWebhookWhatsapp } from '@oficinabot/whatsapp';
import { construirApp } from '../app.ts';

const TOKEN_DE_VERIFICACAO = 'token-de-teste';
const SEGREDO_DO_APP = 'segredo-de-teste';
const CORPO_WEBHOOK = JSON.stringify({ object: 'whatsapp_business_account', entry: [] });

// As rotas do webhook não usam o banco: o pool nunca chega a abrir conexão.
const POOL_NAO_USADO = criarPoolDeConexoes('postgres://nao-usado:nao-usado@localhost:1/nao-usado');

function construirAppDeTeste(enfileirarWebhook: (dadosJob: DadosJobWebhookWhatsapp) => Promise<void>) {
  return construirApp({
    logger: false,
    webhookWhatsapp: { tokenDeVerificacao: TOKEN_DE_VERIFICACAO, segredoDoApp: SEGREDO_DO_APP, enfileirarWebhook },
    autenticacao: { pool: POOL_NAO_USADO, jwtSegredo: 'segredo-jwt-de-teste', cookieSeguro: false },
  });
}

function postarWebhook(app: ReturnType<typeof construirAppDeTeste>, corpo: string, assinatura?: string) {
  return app.inject({
    method: 'POST',
    url: '/webhooks/whatsapp',
    headers: {
      'content-type': 'application/json',
      ...(assinatura ? { 'x-hub-signature-256': assinatura } : {}),
    },
    payload: corpo,
  });
}

describe('GET /webhooks/whatsapp (verificação da Meta)', () => {
  const app = construirAppDeTeste(async () => {});

  it('devolve o hub.challenge quando o token confere', async () => {
    const resposta = await app.inject({
      method: 'GET',
      url: '/webhooks/whatsapp',
      query: { 'hub.mode': 'subscribe', 'hub.verify_token': TOKEN_DE_VERIFICACAO, 'hub.challenge': '1158201444' },
    });
    assert.equal(resposta.statusCode, 200);
    assert.equal(resposta.body, '1158201444');
  });

  it('responde 403 quando o token não confere', async () => {
    const resposta = await app.inject({
      method: 'GET',
      url: '/webhooks/whatsapp',
      query: { 'hub.mode': 'subscribe', 'hub.verify_token': 'token-errado', 'hub.challenge': '1158201444' },
    });
    assert.equal(resposta.statusCode, 403);
    assert.equal(resposta.body, '');
  });
});

describe('POST /webhooks/whatsapp', () => {
  it('rejeita assinatura inválida ou ausente, sem enfileirar', async () => {
    const jobsEnfileirados: DadosJobWebhookWhatsapp[] = [];
    const app = construirAppDeTeste(async (dadosJob) => {
      jobsEnfileirados.push(dadosJob);
    });

    const assinaturaComOutroSegredo = calcularAssinaturaDoWebhook(Buffer.from(CORPO_WEBHOOK), 'outro-segredo');
    assert.equal((await postarWebhook(app, CORPO_WEBHOOK, assinaturaComOutroSegredo)).statusCode, 401);
    assert.equal((await postarWebhook(app, CORPO_WEBHOOK)).statusCode, 401);
    assert.equal(jobsEnfileirados.length, 0);
  });

  it('com assinatura válida, enfileira o payload e responde 200', async () => {
    const jobsEnfileirados: DadosJobWebhookWhatsapp[] = [];
    const app = construirAppDeTeste(async (dadosJob) => {
      jobsEnfileirados.push(dadosJob);
    });

    const assinatura = calcularAssinaturaDoWebhook(Buffer.from(CORPO_WEBHOOK), SEGREDO_DO_APP);
    const resposta = await postarWebhook(app, CORPO_WEBHOOK, assinatura);

    assert.equal(resposta.statusCode, 200);
    assert.equal(jobsEnfileirados.length, 1);
    assert.deepEqual(jobsEnfileirados[0]!.payload, JSON.parse(CORPO_WEBHOOK));
  });

  it('valida a assinatura sobre o corpo exato recebido (espaços e ordem contam)', async () => {
    const app = construirAppDeTeste(async () => {});
    const corpoFormatadoDeOutroJeito = '{ "entry": [], "object": "whatsapp_business_account" }';
    const assinatura = calcularAssinaturaDoWebhook(Buffer.from(corpoFormatadoDeOutroJeito), SEGREDO_DO_APP);

    assert.equal((await postarWebhook(app, corpoFormatadoDeOutroJeito, assinatura)).statusCode, 200);
  });

  it('responde 400 para JSON inválido com assinatura válida', async () => {
    const app = construirAppDeTeste(async () => {});
    const corpoInvalido = '{"object":';
    const assinatura = calcularAssinaturaDoWebhook(Buffer.from(corpoInvalido), SEGREDO_DO_APP);

    assert.equal((await postarWebhook(app, corpoInvalido, assinatura)).statusCode, 400);
  });

  it('responde 500 quando não consegue enfileirar, para a Meta reenviar', async () => {
    const app = construirAppDeTeste(async () => {
      throw new Error('Redis fora do ar');
    });
    const assinatura = calcularAssinaturaDoWebhook(Buffer.from(CORPO_WEBHOOK), SEGREDO_DO_APP);

    assert.equal((await postarWebhook(app, CORPO_WEBHOOK, assinatura)).statusCode, 500);
  });
});

describe('POST /webhooks/whatsapp com a fila real no Redis', { skip: !process.env.REDIS_URL && 'REDIS_URL não definida' }, () => {
  let conexaoRedis: Redis;
  let filaDeTeste: Queue<DadosJobWebhookWhatsapp>;

  before(() => {
    conexaoRedis = new Redis(process.env.REDIS_URL!);
    // Fila com nome único: o teste não disputa jobs com um worker que esteja rodando.
    filaDeTeste = new Queue<DadosJobWebhookWhatsapp>(`teste-webhook-${randomUUID()}`, { connection: conexaoRedis });
  });

  after(async () => {
    await filaDeTeste.obliterate({ force: true });
    await filaDeTeste.close();
    await conexaoRedis.quit();
  });

  it('responde 200 com o job ainda esperando na fila, sem processamento', async () => {
    const app = construirAppDeTeste(async (dadosJob) => {
      await filaDeTeste.add('webhook', dadosJob);
    });
    const assinatura = calcularAssinaturaDoWebhook(Buffer.from(CORPO_WEBHOOK), SEGREDO_DO_APP);

    const resposta = await postarWebhook(app, CORPO_WEBHOOK, assinatura);

    assert.equal(resposta.statusCode, 200);
    const contagemDeJobs = await filaDeTeste.getJobCounts('waiting', 'active', 'completed');
    assert.deepEqual(contagemDeJobs, { waiting: 1, active: 0, completed: 0 });
  });
});
