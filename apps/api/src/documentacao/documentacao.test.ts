import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { RouteOptions } from 'fastify';
import { criarPoolDeConexoes } from '@oficinabot/banco';
import { construirApp } from '../app.ts';
import { ARQUIVO_OPENAPI, gerarDocumentoOpenApi } from './gerar-documento-openapi.ts';
import { CAMINHO_DA_DOCUMENTACAO } from './registrar-documentacao.ts';

// Nada aqui conecta ao banco ou ao Redis: o pool nunca é usado.
function construirAppDeTeste(paginaHabilitada: boolean) {
  const poolNaoUsado = criarPoolDeConexoes('postgres://nao-usado:nao-usado@127.0.0.1:1/nao-usado');
  const app = construirApp({
    logger: false,
    webhookWhatsapp: { tokenDeVerificacao: 'nao-usado', segredoDoApp: 'nao-usado', enfileirarWebhook: async () => {} },
    autenticacao: { pool: poolNaoUsado, jwtSegredo: 'nao-usado', cookieSeguro: false },
    documentacao: { paginaHabilitada },
  });
  return { app, poolNaoUsado };
}

describe('documentação da API (OpenAPI, #83)', () => {
  it('toda rota tem summary, tags e pelo menos uma resposta declarada', async () => {
    const { app, poolNaoUsado } = construirAppDeTeste(true);
    const rotasRegistradas: RouteOptions[] = [];
    // As rotas entram nos plugins só no ready(): o hook pega todas.
    app.addHook('onRoute', (rota) => {
      rotasRegistradas.push(rota);
    });
    await app.ready();
    await app.close();
    await poolNaoUsado.end();

    const rotasDaApi = rotasRegistradas.filter(
      (rota) => rota.method !== 'HEAD' && !rota.url.startsWith(CAMINHO_DA_DOCUMENTACAO), // HEAD é automático; /docs é do swagger-ui
    );
    assert.ok(rotasDaApi.length >= 12, `esperava ao menos 12 rotas, achou ${rotasDaApi.length}`);

    const rotasIncompletas = rotasDaApi.flatMap((rota) => {
      const esquema = rota.schema as { summary?: string; tags?: string[]; response?: Record<string, unknown> } | undefined;
      const faltando = [
        !esquema?.summary && 'summary',
        !esquema?.tags?.length && 'tags',
        !Object.keys(esquema?.response ?? {}).length && 'response',
      ].filter(Boolean);
      return faltando.length ? [`${String(rota.method)} ${rota.url}: falta ${faltando.join(', ')}`] : [];
    });
    assert.deepEqual(rotasIncompletas, [], `Rotas sem documentação completa:\n${rotasIncompletas.join('\n')}`);
  });

  it('docs/openapi.json está atualizado', async () => {
    const documentoGerado = await gerarDocumentoOpenApi();
    // O Git pode trocar as quebras de linha no checkout (Windows); o conteúdo é o que importa.
    const documentoDoRepositorio = readFileSync(ARQUIVO_OPENAPI, 'utf8').replace(/\r\n/g, '\n');
    assert.ok(
      documentoGerado === documentoDoRepositorio,
      'docs/openapi.json está desatualizado: rode pnpm docs:api e inclua o arquivo no commit',
    );
  });

  it('com API_DOCUMENTACAO desligada, GET /docs responde 404; ligada, responde a página', async () => {
    const desligada = construirAppDeTeste(false);
    const respostaDesligada = await desligada.app.inject({ method: 'GET', url: CAMINHO_DA_DOCUMENTACAO });
    await desligada.app.close();
    await desligada.poolNaoUsado.end();
    assert.equal(respostaDesligada.statusCode, 404);

    const ligada = construirAppDeTeste(true);
    let resposta = await ligada.app.inject({ method: 'GET', url: CAMINHO_DA_DOCUMENTACAO });
    if (resposta.statusCode >= 300 && resposta.statusCode < 400) {
      resposta = await ligada.app.inject({ method: 'GET', url: new URL(String(resposta.headers.location), 'http://local').pathname });
    }
    const respostaDoDocumento = await ligada.app.inject({ method: 'GET', url: `${CAMINHO_DA_DOCUMENTACAO}/json` });
    await ligada.app.close();
    await ligada.poolNaoUsado.end();

    assert.equal(resposta.statusCode, 200);
    assert.match(String(resposta.headers['content-type']), /text\/html/);
    assert.match(resposta.body, /swagger/i);
    assert.equal(respostaDoDocumento.json().info.title, 'OficinaBot API');
  });
});
