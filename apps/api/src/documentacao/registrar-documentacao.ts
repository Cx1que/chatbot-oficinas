import { readFileSync } from 'node:fs';
import fastifySwagger from '@fastify/swagger';
import fastifySwaggerUi from '@fastify/swagger-ui';
import type { FastifyInstance } from 'fastify';
import { NOME_DA_SEGURANCA_POR_COOKIE } from '../esquemas/comuns.ts';

// Documentação da API gerada das próprias rotas (OpenAPI 3, issue #83).
// O documento é sempre montado (app.swagger(), usado pelo pnpm docs:api e pelos testes);
// a página interativa /docs só existe com API_DOCUMENTACAO=1 (desligada em produção).

const versaoDaApi: string = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version;

const DESCRICAO_DA_API = `API do painel do OficinaBot (dono e mecânico da oficina) e webhook do WhatsApp.

- **Login por cookie:** POST /auth/login define os cookies httpOnly token_acesso e token_renovacao. As rotas com cadeado exigem o cookie token_acesso; o cabeçalho Authorization não é aceito.
- **Multi-tenant:** o oficina_id vem sempre do login, nunca da URL, da query string ou do corpo.
- **Erros:** 401 sem login válido; 403 quando o perfil não pode usar a rota; 404 para recurso inexistente, de outra oficina ou com id que não é UUID (a mesma resposta nos três casos); 409 para conflito (ex.: nome repetido); 400 para dados inválidos.
- **Formato do erro:** { "mensagem": "..." }. Nos erros de validação do esquema, o Fastify responde { "statusCode", "code", "error", "message" }.
- **Dinheiro em centavos** (inteiro): 5000 = R$ 50,00.`;

const TAGS = [
  { name: 'Autenticação', description: 'Login, renovação da sessão, logout e dados do usuário logado.' },
  { name: 'Oficina', description: 'Dados da oficina do usuário logado.' },
  { name: 'Clientes', description: 'Clientes da oficina (motoristas que falaram com o bot) e veículos.' },
  { name: 'Serviços', description: 'Catálogo padrão por nicho e serviços da oficina, com preço e duração.' },
  { name: 'Pneus', description: 'Estoque de pneus por medida (largura/perfil aro), com preço por unidade e quantidade.' },
  { name: 'Agenda', description: 'Horário de funcionamento da oficina, com os intervalos de cada dia, e bloqueios (feriados, folgas e horários sem atendimento).' },
  { name: 'Webhook do WhatsApp', description: 'Chamado pela Meta (ou pelo simulador local): verificação e recebimento de mensagens e status.' },
];

export const CAMINHO_DA_DOCUMENTACAO = '/docs';

export interface OpcoesDaDocumentacao {
  /** API_DOCUMENTACAO=1: registra a página interativa em /docs. */
  paginaHabilitada: boolean;
}

/** Registra antes das rotas: só as rotas registradas depois entram no documento. */
export function registrarDocumentacao(app: FastifyInstance, opcoes: OpcoesDaDocumentacao): void {
  app.register(fastifySwagger, {
    openapi: {
      openapi: '3.0.3',
      info: { title: 'OficinaBot API', version: versaoDaApi, description: DESCRICAO_DA_API },
      // Sem "servers": o documento não depende da máquina (URL, porta) e fica igual em qualquer computador.
      tags: TAGS,
      components: {
        securitySchemes: {
          [NOME_DA_SEGURANCA_POR_COOKIE]: {
            type: 'apiKey',
            in: 'cookie',
            name: 'token_acesso',
            description: 'JWT de acesso (15 minutos), definido pelo POST /auth/login.',
          },
        },
      },
    },
  });

  if (opcoes.paginaHabilitada) {
    app.register(fastifySwaggerUi, { routePrefix: CAMINHO_DA_DOCUMENTACAO });
  }
}
