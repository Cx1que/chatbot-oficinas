import fastifyCookie from '@fastify/cookie';
import fastifyJwt from '@fastify/jwt';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  DURACAO_TOKEN_DE_ACESSO_EM_SEGUNDOS,
  PERFIS_DE_USUARIO,
  type IdentidadeDoUsuario,
  type PerfilUsuario,
} from '@oficinabot/core';
import { NOME_COOKIE_TOKEN_DE_ACESSO } from './cookies.ts';

/** Conteúdo do JWT de acesso. sub = id do usuário. */
export interface ConteudoDoTokenDeAcesso {
  sub: string;
  oficinaId: string | null;
  perfil: PerfilUsuario;
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: ConteudoDoTokenDeAcesso;
  }
}

declare module 'fastify' {
  interface FastifyInstance {
    /**
     * preHandler para rotas que exigem login: valida o token de acesso do cookie
     * e preenche requisicao.usuarioAutenticado. Sem token válido, responde 401.
     *
     * Uso: app.get('/rota', { preHandler: app.exigirUsuarioAutenticado }, ...)
     */
    exigirUsuarioAutenticado: (requisicao: FastifyRequest, resposta: FastifyReply) => Promise<void>;
    assinarTokenDeAcesso: (identidade: IdentidadeDoUsuario) => string;
  }
  interface FastifyRequest {
    /** Preenchido por exigirUsuarioAutenticado; null nas rotas que não o usam. */
    usuarioAutenticado: IdentidadeDoUsuario | null;
  }
}

export interface OpcoesDeAutenticacao {
  jwtSegredo: string;
}

/**
 * Registra cookies, JWT e o preHandler exigirUsuarioAutenticado na instância raiz,
 * para ficarem disponíveis em todos os plugins de rotas.
 */
export function registrarAutenticacao(app: FastifyInstance, opcoes: OpcoesDeAutenticacao): void {
  app.register(fastifyCookie);
  app.register(fastifyJwt, {
    secret: opcoes.jwtSegredo,
    sign: { algorithm: 'HS256', expiresIn: `${DURACAO_TOKEN_DE_ACESSO_EM_SEGUNDOS}s` },
    // Só HS256: impede tokens com "alg" trocado (ex.: "none").
    verify: { algorithms: ['HS256'] },
  });

  app.decorateRequest('usuarioAutenticado', null);

  app.decorate('assinarTokenDeAcesso', (identidade: IdentidadeDoUsuario): string =>
    app.jwt.sign({ sub: identidade.usuarioId, oficinaId: identidade.oficinaId, perfil: identidade.perfil }),
  );

  app.decorate('exigirUsuarioAutenticado', async (requisicao: FastifyRequest, resposta: FastifyReply) => {
    // O token vem só do cookie; o cabeçalho Authorization não é aceito.
    const tokenDeAcesso = requisicao.cookies[NOME_COOKIE_TOKEN_DE_ACESSO];
    const identidade = tokenDeAcesso ? lerIdentidadeDoToken(app, tokenDeAcesso) : null;
    if (!identidade) {
      return resposta.code(401).send({ mensagem: 'Não autenticado' });
    }
    requisicao.usuarioAutenticado = identidade;
  });
}

/** Devolve a identidade se o token for válido (assinatura, validade e formato), senão null. */
function lerIdentidadeDoToken(app: FastifyInstance, tokenDeAcesso: string): IdentidadeDoUsuario | null {
  let conteudo: ConteudoDoTokenDeAcesso;
  try {
    conteudo = app.jwt.verify<ConteudoDoTokenDeAcesso>(tokenDeAcesso);
  } catch {
    return null; // assinatura inválida, expirado ou malformado
  }

  const perfilEhValido = (PERFIS_DE_USUARIO as readonly string[]).includes(conteudo.perfil);
  const oficinaEhValida = conteudo.oficinaId === null || typeof conteudo.oficinaId === 'string';
  if (typeof conteudo.sub !== 'string' || !perfilEhValido || !oficinaEhValida) {
    return null;
  }
  return { usuarioId: conteudo.sub, oficinaId: conteudo.oficinaId, perfil: conteudo.perfil };
}
