import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { criarPoolDeConexoes } from '@oficinabot/banco';
import {
  criarCanalHttpDaCloudApi,
  NOME_FILA_ENVIO_WHATSAPP,
  NOME_FILA_WEBHOOK_WHATSAPP,
  type DadosJobEnvioWhatsapp,
  type DadosJobWebhookWhatsapp,
} from '@oficinabot/whatsapp';
import { lerConfiguracaoDoWorker } from './configuracao.ts';
import { processarEnvioWhatsapp } from './processar-envio-whatsapp.ts';
import { processarWebhookWhatsapp } from './processar-webhook-whatsapp.ts';
import { criarResponderMensagem, OPCOES_PADRAO_DO_JOB_DE_ENVIO } from './responder-mensagem.ts';

const configuracao = lerConfiguracaoDoWorker();

// O worker fica bloqueado esperando jobs: o BullMQ exige maxRetriesPerRequest nulo.
const conexaoRedis = new Redis(configuracao.urlRedis, { maxRetriesPerRequest: null });
const poolDoBanco = criarPoolDeConexoes(configuracao.urlBanco);

const canalDeMensagens = criarCanalHttpDaCloudApi({
  urlBase: configuracao.urlApiWhatsapp,
  tokenDeAcesso: configuracao.tokenDeAcessoWhatsapp,
});

const filaEnvioWhatsapp = new Queue<DadosJobEnvioWhatsapp>(NOME_FILA_ENVIO_WHATSAPP, {
  connection: conexaoRedis,
  defaultJobOptions: OPCOES_PADRAO_DO_JOB_DE_ENVIO,
});

const responderMensagem = criarResponderMensagem({ respostaEco: configuracao.respostaEco, filaDeEnvio: filaEnvioWhatsapp });

const workerWebhookWhatsapp = new Worker<DadosJobWebhookWhatsapp>(
  NOME_FILA_WEBHOOK_WHATSAPP,
  async (job) => processarWebhookWhatsapp(poolDoBanco, job.data.payload, responderMensagem),
  { connection: conexaoRedis, concurrency: configuracao.jobsSimultaneos },
);

const workerEnvioWhatsapp = new Worker<DadosJobEnvioWhatsapp>(
  NOME_FILA_ENVIO_WHATSAPP,
  async (job) =>
    processarEnvioWhatsapp(poolDoBanco, canalDeMensagens, job.data, async (whatsappMessageId) => {
      await job.updateData({ ...job.data, whatsappMessageIdEnviado: whatsappMessageId });
    }),
  { connection: conexaoRedis, concurrency: configuracao.jobsSimultaneos },
);

for (const worker of [workerWebhookWhatsapp, workerEnvioWhatsapp]) {
  worker.on('completed', (job, resultado) => {
    console.info(`[${worker.name}] job ${job.id} concluído`, resultado);
  });
  worker.on('failed', (job, erro) => {
    console.error(`[${worker.name}] job ${job?.id} falhou (tentativa ${job?.attemptsMade}):`, erro.message);
  });
}

async function encerrar(): Promise<void> {
  await workerWebhookWhatsapp.close();
  await workerEnvioWhatsapp.close();
  await filaEnvioWhatsapp.close();
  await poolDoBanco.end();
  await conexaoRedis.quit();
}

process.once('SIGINT', () => void encerrar());
process.once('SIGTERM', () => void encerrar());

console.info(
  `Worker ouvindo as filas "${NOME_FILA_WEBHOOK_WHATSAPP}" e "${NOME_FILA_ENVIO_WHATSAPP}"` +
    (configuracao.respostaEco ? ' (resposta eco LIGADA: só para desenvolvimento)' : ''),
);
