import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { criarPoolDeConexoes } from '@oficinabot/banco';
import { obterHashFicticio } from '@oficinabot/core';
import { NOME_FILA_WEBHOOK_WHATSAPP, type DadosJobWebhookWhatsapp } from '@oficinabot/whatsapp';
import { construirApp } from './app.ts';
import { lerConfiguracaoDaApi } from './configuracao.ts';

const configuracao = lerConfiguracaoDaApi();
const poolDoBanco = criarPoolDeConexoes(configuracao.urlBanco);

// Calcula já o hash usado nos logins com e-mail inexistente: assim nem o
// primeiro desses logins demora mais que um login com e-mail cadastrado.
await obterHashFicticio();

// Sem fila offline: com o Redis fora do ar, o enfileiramento falha na hora
// (500 para a Meta, que reenvia) em vez de segurar a resposta do webhook.
const conexaoRedis = new Redis(configuracao.urlRedis, { enableOfflineQueue: false });

const filaWebhookWhatsapp = new Queue<DadosJobWebhookWhatsapp>(NOME_FILA_WEBHOOK_WHATSAPP, {
  connection: conexaoRedis,
  defaultJobOptions: {
    attempts: 5,
    backoff: { type: 'exponential', delay: 5_000 },
    removeOnComplete: { count: 1_000 },
    removeOnFail: { age: 7 * 24 * 60 * 60 },
  },
});

const app = construirApp({
  webhookWhatsapp: {
    tokenDeVerificacao: configuracao.tokenDeVerificacaoWhatsapp,
    segredoDoApp: configuracao.segredoDoAppWhatsapp,
    enfileirarWebhook: async (dadosJob) => {
      await filaWebhookWhatsapp.add('webhook', dadosJob);
    },
  },
  documentacao: { paginaHabilitada: configuracao.documentacaoHabilitada },
  autenticacao: {
    pool: poolDoBanco,
    jwtSegredo: configuracao.jwtSegredo,
    cookieSeguro: configuracao.cookieSeguro,
  },
});

async function encerrar(): Promise<void> {
  await app.close();
  await filaWebhookWhatsapp.close();
  await conexaoRedis.quit();
  await poolDoBanco.end();
}

process.once('SIGINT', () => void encerrar());
process.once('SIGTERM', () => void encerrar());

await app.listen({ port: configuracao.porta, host: configuracao.host });
