import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { registrarAcessoDaOficina } from './autenticacao/acesso-da-oficina.ts';
import { registrarAutenticacao, type OpcoesDeAutenticacao } from './autenticacao/registrar-autenticacao.ts';
import { registrarDocumentacao, type OpcoesDaDocumentacao } from './documentacao/registrar-documentacao.ts';
import { rotasAutenticacao, type OpcoesRotasAutenticacao } from './rotas/autenticacao.ts';
import { rotasClientes } from './rotas/clientes.ts';
import { rotasHorariosFuncionamento } from './rotas/horarios-funcionamento.ts';
import { rotasOficina } from './rotas/oficina.ts';
import { rotasPneus } from './rotas/pneus.ts';
import { rotasServicos } from './rotas/servicos.ts';
import { rotasWebhookWhatsapp, type OpcoesRotasWebhookWhatsapp } from './rotas/webhook-whatsapp.ts';

export interface DependenciasDaApp {
  webhookWhatsapp: OpcoesRotasWebhookWhatsapp;
  autenticacao: OpcoesDeAutenticacao & OpcoesRotasAutenticacao;
  /** Página /docs (API_DOCUMENTACAO). Ausente = desligada; o documento OpenAPI existe sempre. */
  documentacao?: OpcoesDaDocumentacao;
  logger?: FastifyServerOptions['logger'];
}

/** Monta a aplicação sem abrir porta: o index.ts sobe o servidor e os testes usam inject. */
export function construirApp(dependencias: DependenciasDaApp): FastifyInstance {
  const app = Fastify({
    logger: dependencias.logger ?? true,
    // O padrão do Fastify (removeAdditional: true) apaga em silêncio os campos fora do
    // esquema. Desligado, additionalProperties: false recusa a requisição com 400:
    // quem manda oficinaId no corpo fica sabendo que o campo não é aceito.
    ajv: { customOptions: { removeAdditional: false } },
  });
  // Antes das rotas: só o que for registrado depois entra no documento OpenAPI.
  registrarDocumentacao(app, dependencias.documentacao ?? { paginaHabilitada: false });
  registrarAutenticacao(app, dependencias.autenticacao);
  registrarAcessoDaOficina(app);

  // As rotas de negócio usam o mesmo pool do banco da autenticação.
  const opcoesRotasDeNegocio = { pool: dependencias.autenticacao.pool };

  app.register(rotasWebhookWhatsapp, dependencias.webhookWhatsapp);
  app.register(rotasAutenticacao, dependencias.autenticacao);
  app.register(rotasOficina, opcoesRotasDeNegocio);
  app.register(rotasClientes, opcoesRotasDeNegocio);
  app.register(rotasServicos, opcoesRotasDeNegocio);
  app.register(rotasPneus, opcoesRotasDeNegocio);
  app.register(rotasHorariosFuncionamento, opcoesRotasDeNegocio);
  return app;
}
