import { criarPoolDeConexoes } from '@oficinabot/banco';
import { construirApp } from '../app.ts';

/** docs/openapi.json, versionado no repositório: a mudança na API aparece na revisão do PR. */
export const ARQUIVO_OPENAPI = new URL('../../../../docs/openapi.json', import.meta.url);

/**
 * Gera o documento OpenAPI das rotas, como JSON formatado (com quebra de linha no final).
 *
 * Monta a aplicação sem abrir porta e com dependências falsas: o pool nunca conecta
 * e nada vem do .env. Assim o documento é o mesmo em qualquer computador.
 */
export async function gerarDocumentoOpenApi(): Promise<string> {
  const poolNaoUsado = criarPoolDeConexoes('postgres://nao-usado:nao-usado@127.0.0.1:1/nao-usado');
  const app = construirApp({
    logger: false,
    webhookWhatsapp: { tokenDeVerificacao: 'nao-usado', segredoDoApp: 'nao-usado', enfileirarWebhook: async () => {} },
    autenticacao: { pool: poolNaoUsado, jwtSegredo: 'nao-usado-na-documentacao', cookieSeguro: false },
  });
  try {
    await app.ready();
    return `${JSON.stringify(app.swagger(), null, 2)}\n`;
  } finally {
    await app.close();
    await poolNaoUsado.end();
  }
}
