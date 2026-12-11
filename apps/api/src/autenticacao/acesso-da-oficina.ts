import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { PerfilUsuario } from '@oficinabot/core';

// Isolamento por oficina no painel (issue #3). Toda rota de negócio usa:
//
//   app.get('/rota', { preHandler: app.exigirAcessoDaOficina(['dono', 'mecanico']) }, async (requisicao) => {
//     const oficinaId = obterOficinaIdDaRequisicao(requisicao);
//     ...chamar o core com esse oficinaId...
//   });
//
// O oficinaId vem só do token de login. Nunca da URL, da query string ou do corpo.

export const MENSAGEM_SEM_PERMISSAO = 'Sem permissão';
export const MENSAGEM_NAO_ENCONTRADO = 'Não encontrado';

type PreHandlerDeAcesso = (requisicao: FastifyRequest, resposta: FastifyReply) => Promise<void>;

declare module 'fastify' {
  interface FastifyInstance {
    /**
     * preHandler para rotas de oficina. 401 sem login válido; 403 se o perfil não
     * está em perfisPermitidos ou se o usuário não tem oficina (ex.: super_admin).
     * Depois dele, obterOficinaIdDaRequisicao devolve a oficina do usuário.
     */
    exigirAcessoDaOficina: (perfisPermitidos: readonly PerfilUsuario[]) => PreHandlerDeAcesso;
  }
  interface FastifyRequest {
    /** Preenchido só por exigirAcessoDaOficina. Leia com obterOficinaIdDaRequisicao. */
    oficinaIdVerificada: string | null;
  }
}

export function registrarAcessoDaOficina(app: FastifyInstance): void {
  app.decorateRequest('oficinaIdVerificada', null);

  app.decorate('exigirAcessoDaOficina', (perfisPermitidos: readonly PerfilUsuario[]): PreHandlerDeAcesso => {
    return async (requisicao, resposta) => {
      // Reaproveita a validação do token: se ela já respondeu 401, para aqui.
      await app.exigirUsuarioAutenticado(requisicao, resposta);
      if (resposta.sent) {
        return;
      }

      const usuario = requisicao.usuarioAutenticado!;
      // Sem oficina = super_admin: o acesso dele a uma oficina específica virá com o painel admin.
      if (!perfisPermitidos.includes(usuario.perfil) || !usuario.oficinaId) {
        return resposta.code(403).send({ mensagem: MENSAGEM_SEM_PERMISSAO });
      }
      requisicao.oficinaIdVerificada = usuario.oficinaId;
    };
  });
}

/**
 * A oficina do usuário logado, já conferida por exigirAcessoDaOficina.
 * Lança erro (vira 500) se a rota esqueceu o preHandler: falha fechada, nunca
 * consulta sem oficina.
 */
export function obterOficinaIdDaRequisicao(requisicao: FastifyRequest): string {
  if (!requisicao.oficinaIdVerificada) {
    throw new Error(`Rota ${requisicao.routeOptions.url} usa a oficina sem o preHandler exigirAcessoDaOficina`);
  }
  return requisicao.oficinaIdVerificada;
}
