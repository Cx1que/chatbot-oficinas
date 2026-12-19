import AjvCompiler from '@fastify/ajv-compiler';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { registrarAcessoDaOficina } from './autenticacao/acesso-da-oficina.ts';
import { registrarAutenticacao, type OpcoesDeAutenticacao } from './autenticacao/registrar-autenticacao.ts';
import { registrarDocumentacao, type OpcoesDaDocumentacao } from './documentacao/registrar-documentacao.ts';
import { rotasAgenda } from './rotas/agenda.ts';
import { rotasAgendamentos } from './rotas/agendamentos.ts';
import { rotasAutenticacao, type OpcoesRotasAutenticacao } from './rotas/autenticacao.ts';
import { rotasBloqueios } from './rotas/bloqueios.ts';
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

const construirValidadorDoFastify = AjvCompiler();

/**
 * Sem conversão de tipos no corpo; com conversão na query, nos params e nos headers (issue #91).
 *
 * O Fastify valida com o Ajv usando coerceTypes: "35000" (texto) passaria num campo integer e
 * null viraria false num campo boolean. No corpo, que é JSON e já traz os tipos, isso aceitaria
 * dados fora do contrato documentado e faria a API se comportar diferente do bot (que chama o
 * core direto). Na query e na URL tudo chega como texto, então a conversão continua (?aro=14).
 *
 * Usa o mesmo construtor do Fastify (@fastify/ajv-compiler) com as mesmas opções (ajv acima),
 * mudando só coerceTypes no corpo: formatos, useDefaults, allErrors etc. continuam os do Fastify.
 */
function construirValidadorSemConversaoNoCorpo(
  esquemasExternos: Parameters<typeof construirValidadorDoFastify>[0],
  opcoesDoAjv: Parameters<typeof construirValidadorDoFastify>[1],
) {
  const validarComConversao = construirValidadorDoFastify(esquemasExternos, opcoesDoAjv);
  const opcoesSemConversao = { ...opcoesDoAjv, customOptions: { ...opcoesDoAjv?.customOptions, coerceTypes: false } };
  const validarSemConversao = construirValidadorDoFastify(esquemasExternos, opcoesSemConversao as typeof opcoesDoAjv);

  return (definicaoDaRota: Parameters<typeof validarComConversao>[0]) =>
    definicaoDaRota.httpPart === 'body' ? validarSemConversao(definicaoDaRota) : validarComConversao(definicaoDaRota);
}

/** Monta a aplicação sem abrir porta: o index.ts sobe o servidor e os testes usam inject. */
export function construirApp(dependencias: DependenciasDaApp): FastifyInstance {
  const app = Fastify({
    logger: dependencias.logger ?? true,
    // O padrão do Fastify (removeAdditional: true) apaga em silêncio os campos fora do
    // esquema. Desligado, additionalProperties: false recusa a requisição com 400:
    // quem manda oficinaId no corpo fica sabendo que o campo não é aceito.
    ajv: { customOptions: { removeAdditional: false } },
    schemaController: { compilersFactory: { buildValidator: construirValidadorSemConversaoNoCorpo } },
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
  app.register(rotasBloqueios, opcoesRotasDeNegocio);
  app.register(rotasAgenda, opcoesRotasDeNegocio);
  app.register(rotasAgendamentos, opcoesRotasDeNegocio);
  return app;
}
