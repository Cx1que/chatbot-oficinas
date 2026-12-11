import type { FastifyInstance, FastifyReply } from 'fastify';
import type { PoolDeConexoes } from '@oficinabot/banco';
import {
  autenticarComSenha,
  buscarUsuarioComAcesso,
  encerrarSessao,
  identidadeDoUsuario,
  renovarSessao,
  type DadosPublicosDoUsuario,
} from '@oficinabot/core';
import { definirCookiesDeSessao, limparCookiesDeSessao, NOME_COOKIE_TOKEN_DE_RENOVACAO } from '../autenticacao/cookies.ts';

export interface OpcoesRotasAutenticacao {
  pool: PoolDeConexoes;
  /** Flag Secure dos cookies (COOKIE_SEGURO). Ligada em produção, com HTTPS. */
  cookieSeguro: boolean;
}

interface CorpoDoLogin {
  email: string;
  senha: string;
}

// Mesma mensagem para todo motivo de falha: não revela se o e-mail existe,
// se a senha está errada ou se o usuário ou a oficina estão inativos.
const MENSAGEM_LOGIN_INVALIDO = 'E-mail ou senha inválidos';
const MENSAGEM_SESSAO_INVALIDA = 'Sessão inválida ou expirada';
const MENSAGEM_NAO_AUTENTICADO = 'Não autenticado';

const ESQUEMA_CORPO_DO_LOGIN = {
  type: 'object',
  required: ['email', 'senha'],
  properties: {
    email: { type: 'string', maxLength: 320 },
    senha: { type: 'string', maxLength: 1024 },
  },
} as const;

export async function rotasAutenticacao(app: FastifyInstance, opcoes: OpcoesRotasAutenticacao): Promise<void> {
  const { pool, cookieSeguro } = opcoes;

  function iniciarSessaoNaResposta(usuario: DadosPublicosDoUsuario, tokenDeRenovacao: string, resposta: FastifyReply): void {
    const tokenDeAcesso = app.assinarTokenDeAcesso(identidadeDoUsuario(usuario));
    definirCookiesDeSessao(resposta, tokenDeAcesso, tokenDeRenovacao, cookieSeguro);
  }

  app.post<{ Body: CorpoDoLogin }>('/auth/login', { schema: { body: ESQUEMA_CORPO_DO_LOGIN } }, async (requisicao, resposta) => {
    const resultado = await autenticarComSenha(pool, requisicao.body.email, requisicao.body.senha);
    if (!resultado.sucesso) {
      return resposta.code(401).send({ mensagem: MENSAGEM_LOGIN_INVALIDO });
    }
    iniciarSessaoNaResposta(resultado.usuario, resultado.tokenDeRenovacao, resposta);
    return resposta.code(200).send(resultado.usuario);
  });

  app.post('/auth/refresh', async (requisicao, resposta) => {
    const tokenDeRenovacao = requisicao.cookies[NOME_COOKIE_TOKEN_DE_RENOVACAO];
    const resultado = tokenDeRenovacao ? await renovarSessao(pool, tokenDeRenovacao) : null;

    if (!resultado?.sucesso) {
      if (resultado?.motivo === 'reuso_detectado') {
        // Sem o token: só o fato, para investigar. Todas as sessões do usuário foram revogadas.
        requisicao.log.warn('Reuso de token de renovação revogado: sessões do usuário revogadas');
      }
      limparCookiesDeSessao(resposta, cookieSeguro);
      return resposta.code(401).send({ mensagem: MENSAGEM_SESSAO_INVALIDA });
    }

    iniciarSessaoNaResposta(resultado.usuario, resultado.tokenDeRenovacao, resposta);
    return resposta.code(200).send(resultado.usuario);
  });

  app.post('/auth/logout', async (requisicao, resposta) => {
    const tokenDeRenovacao = requisicao.cookies[NOME_COOKIE_TOKEN_DE_RENOVACAO];
    if (tokenDeRenovacao) {
      await encerrarSessao(pool, tokenDeRenovacao);
    }
    limparCookiesDeSessao(resposta, cookieSeguro);
    return resposta.code(204).send();
  });

  app.get('/auth/me', { preHandler: app.exigirUsuarioAutenticado }, async (requisicao, resposta) => {
    // Lê do banco, não só do token: o usuário ou a oficina podem ter sido desativados.
    const usuario = await buscarUsuarioComAcesso(pool, requisicao.usuarioAutenticado!.usuarioId);
    if (!usuario) {
      return resposta.code(401).send({ mensagem: MENSAGEM_NAO_AUTENTICADO });
    }
    return resposta.code(200).send(usuario);
  });
}
