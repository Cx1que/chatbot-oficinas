import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { criarPoolDeConexoes, type PoolDeConexoes } from '@oficinabot/banco';
import { criarUsuario } from '@oficinabot/core';
import { construirApp } from '../app.ts';

const SEGREDO_JWT_DE_TESTE = 'segredo-jwt-de-teste-com-tamanho-razoavel';
const SENHA = 'senha-de-teste-123';
const MENSAGEM_LOGIN_INVALIDO = { mensagem: 'E-mail ou senha inválidos' };

type AppDeTeste = ReturnType<typeof construirApp>;
type RespostaDeTeste = Awaited<ReturnType<AppDeTeste['inject']>>;

function cookieDaResposta(resposta: RespostaDeTeste, nomeDoCookie: string) {
  return resposta.cookies.find((cookie) => cookie.name === nomeDoCookie);
}

/** JWT HS256 montado à mão, para testar token expirado e conferir que o formato bate. */
function montarJwt(conteudo: object, segredo: string): string {
  const codificar = (objeto: object) => Buffer.from(JSON.stringify(objeto)).toString('base64url');
  const cabecalhoEConteudo = `${codificar({ alg: 'HS256', typ: 'JWT' })}.${codificar(conteudo)}`;
  const assinatura = createHmac('sha256', segredo).update(cabecalhoEConteudo).digest('base64url');
  return `${cabecalhoEConteudo}.${assinatura}`;
}

// Teste de integração: precisa do Postgres do docker-compose com as migrações aplicadas.
describe('rotas /auth', { skip: !process.env.DATABASE_URL && 'DATABASE_URL não definida' }, () => {
  const sufixoUnico = randomUUID();
  const emailDoDono = `dono-${sufixoUnico}@teste.oficinabot`;
  let pool: PoolDeConexoes;
  let app: AppDeTeste;
  let oficinaId: string;
  let usuarioId: string;

  async function fazerLogin(email = emailDoDono, senha = SENHA): Promise<RespostaDeTeste> {
    return app.inject({ method: 'POST', url: '/auth/login', payload: { email, senha } });
  }

  async function obterCookiesDeLogin(): Promise<{ tokenDeAcesso: string; tokenDeRenovacao: string }> {
    const resposta = await fazerLogin();
    assert.equal(resposta.statusCode, 200);
    return {
      tokenDeAcesso: cookieDaResposta(resposta, 'token_acesso')!.value,
      tokenDeRenovacao: cookieDaResposta(resposta, 'token_renovacao')!.value,
    };
  }

  function consultarMe(cookies: Record<string, string> = {}, cabecalhos: Record<string, string> = {}) {
    return app.inject({ method: 'GET', url: '/auth/me', cookies, headers: cabecalhos });
  }

  before(async () => {
    pool = criarPoolDeConexoes(process.env.DATABASE_URL!);
    const resultado = await pool.query<{ id: string }>(`INSERT INTO oficina (nome, nichos) VALUES ('Borracharia do Teste', '{borracharia}') RETURNING id`);
    oficinaId = resultado.rows[0]!.id;
    usuarioId = await criarUsuario(pool, { nome: 'Dono Teste', email: emailDoDono, perfil: 'dono', oficinaId, senha: SENHA });

    app = construirApp({
      logger: false,
      webhookWhatsapp: { tokenDeVerificacao: 'nao-usado', segredoDoApp: 'nao-usado', enfileirarWebhook: async () => {} },
      autenticacao: { pool, jwtSegredo: SEGREDO_JWT_DE_TESTE, cookieSeguro: false },
    });
    await app.ready();
  });

  after(async () => {
    await app.close();
    await pool.query('DELETE FROM sessao_usuario WHERE usuario_id = $1', [usuarioId]);
    await pool.query('DELETE FROM usuario WHERE id = $1', [usuarioId]);
    await pool.query('DELETE FROM oficina WHERE id = $1', [oficinaId]);
    await pool.end();
  });

  describe('POST /auth/login', () => {
    it('responde os dados públicos e define os dois cookies httpOnly, SameSite=Strict e com os caminhos certos', async () => {
      const resposta = await fazerLogin();

      assert.equal(resposta.statusCode, 200);
      assert.deepEqual(resposta.json(), {
        id: usuarioId,
        nome: 'Dono Teste',
        email: emailDoDono,
        perfil: 'dono',
        oficina: { id: oficinaId, nome: 'Borracharia do Teste' },
      });

      const cookieDeAcesso = cookieDaResposta(resposta, 'token_acesso');
      const cookieDeRenovacao = cookieDaResposta(resposta, 'token_renovacao');
      assert.ok(cookieDeAcesso && cookieDeRenovacao);
      assert.equal(cookieDeAcesso.httpOnly, true);
      assert.equal(cookieDeAcesso.sameSite, 'Strict');
      assert.equal(cookieDeAcesso.path, '/');
      assert.equal(cookieDeAcesso.maxAge, 15 * 60);
      assert.equal(cookieDeRenovacao.httpOnly, true);
      assert.equal(cookieDeRenovacao.sameSite, 'Strict');
      assert.equal(cookieDeRenovacao.path, '/auth');
      assert.equal(cookieDeRenovacao.maxAge, 30 * 24 * 60 * 60);
      assert.equal(cookieDeAcesso.secure, undefined); // COOKIE_SEGURO=0 no teste
    });

    it('responde 401 com a mesma mensagem genérica para senha errada e para e-mail inexistente', async () => {
      const respostaSenhaErrada = await fazerLogin(emailDoDono, 'senha-errada-123');
      const respostaEmailInexistente = await fazerLogin(`ninguem-${sufixoUnico}@teste.oficinabot`, SENHA);

      for (const resposta of [respostaSenhaErrada, respostaEmailInexistente]) {
        assert.equal(resposta.statusCode, 401);
        assert.deepEqual(resposta.json(), MENSAGEM_LOGIN_INVALIDO);
        assert.equal(resposta.cookies.length, 0);
      }
    });

    it('responde 400 quando faltam campos no corpo', async () => {
      const resposta = await app.inject({ method: 'POST', url: '/auth/login', payload: { email: emailDoDono } });
      assert.equal(resposta.statusCode, 400);
    });
  });

  describe('GET /auth/me', () => {
    it('com o cookie de acesso válido, responde os dados do usuário', async () => {
      const { tokenDeAcesso } = await obterCookiesDeLogin();
      const resposta = await consultarMe({ token_acesso: tokenDeAcesso });
      assert.equal(resposta.statusCode, 200);
      assert.equal(resposta.json().email, emailDoDono);
      assert.deepEqual(resposta.json().oficina, { id: oficinaId, nome: 'Borracharia do Teste' });
    });

    it('sem cookie responde 401', async () => {
      assert.equal((await consultarMe()).statusCode, 401);
    });

    it('não aceita o token no cabeçalho Authorization', async () => {
      const { tokenDeAcesso } = await obterCookiesDeLogin();
      assert.equal((await consultarMe({}, { authorization: `Bearer ${tokenDeAcesso}` })).statusCode, 401);
    });

    it('com token adulterado responde 401', async () => {
      const { tokenDeAcesso } = await obterCookiesDeLogin();
      const [cabecalho, conteudo, assinatura] = tokenDeAcesso.split('.') as [string, string, string];
      const conteudoAdulterado = Buffer.from(
        JSON.stringify({ ...JSON.parse(Buffer.from(conteudo, 'base64url').toString()), perfil: 'super_admin' }),
      ).toString('base64url');

      assert.equal((await consultarMe({ token_acesso: `${cabecalho}.${conteudoAdulterado}.${assinatura}` })).statusCode, 401);
    });

    it('com token assinado por outro segredo ou com alg "none" responde 401', async () => {
      const agoraEmSegundos = Math.floor(Date.now() / 1000);
      const conteudo = { sub: usuarioId, oficinaId, perfil: 'dono', iat: agoraEmSegundos, exp: agoraEmSegundos + 600 };
      const tokenDeOutroSegredo = montarJwt(conteudo, 'outro-segredo');
      const codificar = (objeto: object) => Buffer.from(JSON.stringify(objeto)).toString('base64url');
      const tokenSemAssinatura = `${codificar({ alg: 'none', typ: 'JWT' })}.${codificar(conteudo)}.`;

      assert.equal((await consultarMe({ token_acesso: tokenDeOutroSegredo })).statusCode, 401);
      assert.equal((await consultarMe({ token_acesso: tokenSemAssinatura })).statusCode, 401);
    });

    it('com token expirado responde 401 (e o mesmo token ainda válido responde 200)', async () => {
      const agoraEmSegundos = Math.floor(Date.now() / 1000);
      const conteudoBase = { sub: usuarioId, oficinaId, perfil: 'dono' };
      const tokenValido = montarJwt({ ...conteudoBase, iat: agoraEmSegundos, exp: agoraEmSegundos + 600 }, SEGREDO_JWT_DE_TESTE);
      const tokenExpirado = montarJwt({ ...conteudoBase, iat: agoraEmSegundos - 1200, exp: agoraEmSegundos - 300 }, SEGREDO_JWT_DE_TESTE);

      assert.equal((await consultarMe({ token_acesso: tokenValido })).statusCode, 200);
      assert.equal((await consultarMe({ token_acesso: tokenExpirado })).statusCode, 401);
    });

    it('responde 401 se a oficina foi desativada depois do login, mesmo com token válido', async () => {
      const { tokenDeAcesso } = await obterCookiesDeLogin();
      await pool.query('UPDATE oficina SET ativa = false WHERE id = $1', [oficinaId]);
      try {
        assert.equal((await consultarMe({ token_acesso: tokenDeAcesso })).statusCode, 401);
      } finally {
        await pool.query('UPDATE oficina SET ativa = true WHERE id = $1', [oficinaId]);
      }
    });
  });

  describe('POST /auth/refresh e POST /auth/logout', () => {
    it('refresh troca os dois cookies; o token de renovação antigo passa a dar 401 e limpa os cookies', async () => {
      const cookiesDoLogin = await obterCookiesDeLogin();

      const respostaRenovacao = await app.inject({ method: 'POST', url: '/auth/refresh', cookies: { token_renovacao: cookiesDoLogin.tokenDeRenovacao } });
      assert.equal(respostaRenovacao.statusCode, 200);
      const novoTokenDeRenovacao = cookieDaResposta(respostaRenovacao, 'token_renovacao')!.value;
      const novoTokenDeAcesso = cookieDaResposta(respostaRenovacao, 'token_acesso')!.value;
      assert.notEqual(novoTokenDeRenovacao, cookiesDoLogin.tokenDeRenovacao);
      assert.equal((await consultarMe({ token_acesso: novoTokenDeAcesso })).statusCode, 200);

      const respostaReuso = await app.inject({ method: 'POST', url: '/auth/refresh', cookies: { token_renovacao: cookiesDoLogin.tokenDeRenovacao } });
      assert.equal(respostaReuso.statusCode, 401);
      assert.equal(cookieDaResposta(respostaReuso, 'token_acesso')?.value, '');
      assert.equal(cookieDaResposta(respostaReuso, 'token_renovacao')?.value, '');
      assert.equal(cookieDaResposta(respostaReuso, 'token_renovacao')?.path, '/auth');
    });

    it('refresh sem cookie responde 401', async () => {
      assert.equal((await app.inject({ method: 'POST', url: '/auth/refresh' })).statusCode, 401);
    });

    it('logout revoga a sessão, limpa os cookies e responde 204; o refresh depois dá 401', async () => {
      const { tokenDeRenovacao } = await obterCookiesDeLogin();

      const respostaLogout = await app.inject({ method: 'POST', url: '/auth/logout', cookies: { token_renovacao: tokenDeRenovacao } });
      assert.equal(respostaLogout.statusCode, 204);
      assert.equal(cookieDaResposta(respostaLogout, 'token_acesso')?.value, '');
      assert.equal(cookieDaResposta(respostaLogout, 'token_renovacao')?.value, '');

      const respostaRenovacao = await app.inject({ method: 'POST', url: '/auth/refresh', cookies: { token_renovacao: tokenDeRenovacao } });
      assert.equal(respostaRenovacao.statusCode, 401);
    });

    it('logout sem cookie também responde 204', async () => {
      assert.equal((await app.inject({ method: 'POST', url: '/auth/logout' })).statusCode, 204);
    });
  });
});
