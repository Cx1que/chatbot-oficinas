import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { NOME_FILA_WEBHOOK_WHATSAPP, type DadosJobWebhookWhatsapp } from '@oficinabot/whatsapp';
import { construirApp } from './app.ts';
import { lerConfiguracaoDaApi } from './configuracao.ts';

const configuracao = lerConfiguracaoDaApi();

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
});

async function encerrar(): Promise<void> {
  await app.close();
  await filaWebhookWhatsapp.close();
  await conexaoRedis.quit();
}

process.once('SIGINT', () => void encerrar());
process.once('SIGTERM', () => void encerrar());

await app.listen({ port: configuracao.porta, host: configuracao.host });
