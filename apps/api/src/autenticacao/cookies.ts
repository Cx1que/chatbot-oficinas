import type { CookieSerializeOptions } from '@fastify/cookie';
import type { FastifyReply } from 'fastify';
import { DURACAO_SESSAO_EM_SEGUNDOS, DURACAO_TOKEN_DE_ACESSO_EM_SEGUNDOS } from '@oficinabot/core';

export const NOME_COOKIE_TOKEN_DE_ACESSO = 'token_acesso';
export const NOME_COOKIE_TOKEN_DE_RENOVACAO = 'token_renovacao';

// O token de renovação só viaja para /auth (refresh e logout): as outras rotas nunca o recebem.
const CAMINHO_COOKIE_TOKEN_DE_ACESSO = '/';
const CAMINHO_COOKIE_TOKEN_DE_RENOVACAO = '/auth';

function opcoesBase(cookieSeguro: boolean, caminho: string): CookieSerializeOptions {
  return { httpOnly: true, sameSite: 'strict', secure: cookieSeguro, path: caminho };
}

export function definirCookiesDeSessao(
  resposta: FastifyReply,
  tokenDeAcesso: string,
  tokenDeRenovacao: string,
  cookieSeguro: boolean,
): void {
  resposta.setCookie(NOME_COOKIE_TOKEN_DE_ACESSO, tokenDeAcesso, {
    ...opcoesBase(cookieSeguro, CAMINHO_COOKIE_TOKEN_DE_ACESSO),
    maxAge: DURACAO_TOKEN_DE_ACESSO_EM_SEGUNDOS,
  });
  resposta.setCookie(NOME_COOKIE_TOKEN_DE_RENOVACAO, tokenDeRenovacao, {
    ...opcoesBase(cookieSeguro, CAMINHO_COOKIE_TOKEN_DE_RENOVACAO),
    maxAge: DURACAO_SESSAO_EM_SEGUNDOS,
  });
}

/** Apaga os dois cookies. O caminho precisa ser o mesmo da criação, senão o navegador não apaga. */
export function limparCookiesDeSessao(resposta: FastifyReply, cookieSeguro: boolean): void {
  resposta.clearCookie(NOME_COOKIE_TOKEN_DE_ACESSO, opcoesBase(cookieSeguro, CAMINHO_COOKIE_TOKEN_DE_ACESSO));
  resposta.clearCookie(NOME_COOKIE_TOKEN_DE_RENOVACAO, opcoesBase(cookieSeguro, CAMINHO_COOKIE_TOKEN_DE_RENOVACAO));
}
