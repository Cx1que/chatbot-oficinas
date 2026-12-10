import { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { criarPoolDeConexoes } from '@oficinabot/banco';
import { NOME_FILA_WEBHOOK_WHATSAPP, type DadosJobWebhookWhatsapp } from '@oficinabot/whatsapp';
import { lerConfiguracaoDoWorker } from './configuracao.ts';
import { processarWebhookWhatsapp } from './processar-webhook-whatsapp.ts';

const configuracao = lerConfiguracaoDoWorker();

// O worker fica bloqueado esperando jobs: o BullMQ exige maxRetriesPerRequest nulo.
const conexaoRedis = new Redis(configuracao.urlRedis, { maxRetriesPerRequest: null });
const poolDoBanco = criarPoolDeConexoes(configuracao.urlBanco);

const workerWebhookWhatsapp = new Worker<DadosJobWebhookWhatsapp>(
  NOME_FILA_WEBHOOK_WHATSAPP,
  async (job) => processarWebhookWhatsapp(poolDoBanco, job.data.payload),
  { connection: conexaoRedis, concurrency: configuracao.jobsSimultaneos },
);

workerWebhookWhatsapp.on('completed', (job, resumo) => {
  console.info(`Job ${job.id} concluído`, resumo);
});

workerWebhookWhatsapp.on('failed', (job, erro) => {
  console.error(`Job ${job?.id} falhou (tentativa ${job?.attemptsMade}):`, erro);
});

async function encerrar(): Promise<void> {
  await workerWebhookWhatsapp.close();
  await poolDoBanco.end();
  await conexaoRedis.quit();
}

process.once('SIGINT', () => void encerrar());
process.once('SIGTERM', () => void encerrar());

console.info(`Worker ouvindo a fila "${NOME_FILA_WEBHOOK_WHATSAPP}"`);
