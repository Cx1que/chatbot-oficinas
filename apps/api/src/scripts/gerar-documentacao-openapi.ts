// pnpm docs:api: grava docs/openapi.json a partir das rotas da API.
// Rode depois de mexer em rotas e inclua o arquivo no commit (um teste confere se está atualizado).

import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ARQUIVO_OPENAPI, gerarDocumentoOpenApi } from '../documentacao/gerar-documento-openapi.ts';

const documento = await gerarDocumentoOpenApi();
writeFileSync(ARQUIVO_OPENAPI, documento, 'utf8');
console.log(`Documento OpenAPI gravado em ${fileURLToPath(ARQUIVO_OPENAPI)}`);
