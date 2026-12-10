import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { rotasWebhookWhatsapp, type OpcoesRotasWebhookWhatsapp } from './rotas/webhook-whatsapp.ts';

export interface DependenciasDaApp {
  webhookWhatsapp: OpcoesRotasWebhookWhatsapp;
  logger?: FastifyServerOptions['logger'];
}

/** Monta a aplicação sem abrir porta: o index.ts sobe o servidor e os testes usam inject. */
export function construirApp(dependencias: DependenciasDaApp): FastifyInstance {
  const app = Fastify({ logger: dependencias.logger ?? true });
  app.register(rotasWebhookWhatsapp, dependencias.webhookWhatsapp);
  return app;
}
