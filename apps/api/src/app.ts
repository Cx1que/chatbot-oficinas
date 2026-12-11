import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { registrarAutenticacao, type OpcoesDeAutenticacao } from './autenticacao/registrar-autenticacao.ts';
import { rotasAutenticacao, type OpcoesRotasAutenticacao } from './rotas/autenticacao.ts';
import { rotasWebhookWhatsapp, type OpcoesRotasWebhookWhatsapp } from './rotas/webhook-whatsapp.ts';

export interface DependenciasDaApp {
  webhookWhatsapp: OpcoesRotasWebhookWhatsapp;
  autenticacao: OpcoesDeAutenticacao & OpcoesRotasAutenticacao;
  logger?: FastifyServerOptions['logger'];
}

/** Monta a aplicação sem abrir porta: o index.ts sobe o servidor e os testes usam inject. */
export function construirApp(dependencias: DependenciasDaApp): FastifyInstance {
  const app = Fastify({ logger: dependencias.logger ?? true });
  registrarAutenticacao(app, dependencias.autenticacao);
  app.register(rotasWebhookWhatsapp, dependencias.webhookWhatsapp);
  app.register(rotasAutenticacao, dependencias.autenticacao);
  return app;
}
