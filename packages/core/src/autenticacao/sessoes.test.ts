import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { criarPoolDeConexoes, type PoolDeConexoes } from '@oficinabot/banco';
import { criarUsuario } from './criar-usuario.ts';
import { autenticarComSenha, buscarUsuarioComAcesso, encerrarSessao, renovarSessao } from './sessoes.ts';
import { calcularHashDoTokenDeRenovacao } from './token-de-renovacao.ts';

// Teste de integração: precisa do Postgres do docker-compose com as migrações aplicadas.
describe('sessões de login', { skip: !process.env.DATABASE_URL && 'DATABASE_URL não definida' }, () => {
  const SENHA = 'senha-de-teste-123';
  const sufixoUnico = randomUUID();
  let pool: PoolDeConexoes;
  let oficinaAtivaId: string;
  let oficinaInativaId: string;
  const usuariosCriados: string[] = [];

  function emailDeTeste(apelido: string): string {
    return `${apelido}-${sufixoUnico}@teste.oficinabot`;
  }

  async function criarUsuarioDeTeste(apelido: string, perfil: string, oficinaId: string | null): Promise<string> {
    const usuarioId = await criarUsuario(pool, { nome: `Usuário ${apelido}`, email: emailDeTeste(apelido), perfil, oficinaId, senha: SENHA });
    usuariosCriados.push(usuarioId);
    return usuarioId;
  }

  async function fazerLogin(apelido: string): Promise<string> {
    const resultado = await autenticarComSenha(pool, emailDeTeste(apelido), SENHA);
    assert.ok(resultado.sucesso, `login de ${apelido} deveria funcionar`);
    return resultado.tokenDeRenovacao;
  }

  async function contarSessoesAtivas(usuarioId: string): Promise<number> {
    const resultado = await pool.query<{ total: number }>(
      'SELECT count(*)::int AS total FROM sessao_usuario WHERE usuario_id = $1 AND revogado_em IS NULL',
      [usuarioId],
    );
    return resultado.rows[0]!.total;
  }

  before(async () => {
    pool = criarPoolDeConexoes(process.env.DATABASE_URL!);
    const resultadoOficinas = await pool.query<{ id: string; ativa: boolean }>(
      `INSERT INTO oficina (nome, nichos, ativa) VALUES ('Oficina Ativa Teste', '{mecanica}', true), ('Oficina Inativa Teste', '{mecanica}', false)
       RETURNING id, ativa`,
    );
    oficinaAtivaId = resultadoOficinas.rows.find((oficina) => oficina.ativa)!.id;
    oficinaInativaId = resultadoOficinas.rows.find((oficina) => !oficina.ativa)!.id;

    await criarUsuarioDeTeste('dono', 'dono', oficinaAtivaId);
    await criarUsuarioDeTeste('admin', 'super_admin', null);
    await criarUsuarioDeTeste('dono-oficina-inativa', 'dono', oficinaInativaId);
    const usuarioInativoId = await criarUsuarioDeTeste('inativo', 'dono', oficinaAtivaId);
    await pool.query('UPDATE usuario SET ativo = false WHERE id = $1', [usuarioInativoId]);
  });

  after(async () => {
    await pool.query('DELETE FROM sessao_usuario WHERE usuario_id = ANY($1)', [usuariosCriados]);
    await pool.query('DELETE FROM usuario WHERE id = ANY($1)', [usuariosCriados]);
    await pool.query('DELETE FROM oficina WHERE id = ANY($1)', [[oficinaAtivaId, oficinaInativaId]]);
    await pool.end();
  });

  describe('login', () => {
    it('funciona com e-mail e senha corretos e grava só o hash do token de renovação', async () => {
      const resultado = await autenticarComSenha(pool, emailDeTeste('dono'), SENHA);

      assert.ok(resultado.sucesso);
      assert.equal(resultado.usuario.email, emailDeTeste('dono'));
      assert.equal(resultado.usuario.perfil, 'dono');
      assert.deepEqual(resultado.usuario.oficina, { id: oficinaAtivaId, nome: 'Oficina Ativa Teste' });

      const comTokenPuro = await pool.query('SELECT 1 FROM sessao_usuario WHERE token_renovacao_hash = $1', [resultado.tokenDeRenovacao]);
      const comHash = await pool.query('SELECT 1 FROM sessao_usuario WHERE token_renovacao_hash = $1', [
        calcularHashDoTokenDeRenovacao(resultado.tokenDeRenovacao),
      ]);
      assert.equal(comTokenPuro.rowCount, 0);
      assert.equal(comHash.rowCount, 1);
    });

    it('falha com senha errada', async () => {
      assert.deepEqual(await autenticarComSenha(pool, emailDeTeste('dono'), 'senha-errada-123'), { sucesso: false });
    });

    it('falha com e-mail inexistente', async () => {
      assert.deepEqual(await autenticarComSenha(pool, emailDeTeste('nao-existe'), SENHA), { sucesso: false });
    });

    it('falha com usuário inativo, mesmo com a senha certa', async () => {
      assert.deepEqual(await autenticarComSenha(pool, emailDeTeste('inativo'), SENHA), { sucesso: false });
    });

    it('falha para dono de oficina inativa, mesmo com a senha certa', async () => {
      assert.deepEqual(await autenticarComSenha(pool, emailDeTeste('dono-oficina-inativa'), SENHA), { sucesso: false });
    });

    it('funciona para super_admin, que não tem oficina', async () => {
      const resultado = await autenticarComSenha(pool, emailDeTeste('admin'), SENHA);
      assert.ok(resultado.sucesso);
      assert.equal(resultado.usuario.perfil, 'super_admin');
      assert.equal(resultado.usuario.oficina, null);
    });

    it('aceita o e-mail com maiúsculas e espaços em volta', async () => {
      const resultado = await autenticarComSenha(pool, `  ${emailDeTeste('dono').toUpperCase()}  `, SENHA);
      assert.ok(resultado.sucesso);
    });
  });

  describe('renovação', () => {
    it('rotação: devolve um token novo e o antigo deixa de servir', async () => {
      const primeiroToken = await fazerLogin('dono');

      const renovacao = await renovarSessao(pool, primeiroToken);
      assert.ok(renovacao.sucesso);
      assert.notEqual(renovacao.tokenDeRenovacao, primeiroToken);
      assert.equal(renovacao.usuario.email, emailDeTeste('dono'));

      const reusoDoAntigo = await renovarSessao(pool, primeiroToken);
      assert.equal(reusoDoAntigo.sucesso, false);
    });

    it('o token novo também pode ser renovado', async () => {
      const primeiroToken = await fazerLogin('dono');
      const segundaRenovacao = await renovarSessao(pool, primeiroToken);
      assert.ok(segundaRenovacao.sucesso);
      const terceiraRenovacao = await renovarSessao(pool, segundaRenovacao.tokenDeRenovacao);
      assert.ok(terceiraRenovacao.sucesso);
    });

    it('reuso de token revogado revoga todas as sessões ativas do usuário', async () => {
      const usuarioId = await criarUsuarioDeTeste('reuso', 'dono', oficinaAtivaId);
      const tokenDoCelular = await fazerLogin('reuso');
      const tokenDoComputador = await fazerLogin('reuso');
      const renovacaoDoCelular = await renovarSessao(pool, tokenDoCelular);
      assert.ok(renovacaoDoCelular.sucesso);
      assert.equal(await contarSessoesAtivas(usuarioId), 2);

      const reuso = await renovarSessao(pool, tokenDoCelular);

      assert.deepEqual(reuso, { sucesso: false, motivo: 'reuso_detectado' });
      assert.equal(await contarSessoesAtivas(usuarioId), 0);
      assert.equal((await renovarSessao(pool, tokenDoComputador)).sucesso, false);
      assert.equal((await renovarSessao(pool, renovacaoDoCelular.tokenDeRenovacao)).sucesso, false);
    });

    it('falha com token expirado', async () => {
      const tokenDeRenovacao = await fazerLogin('dono');
      await pool.query(`UPDATE sessao_usuario SET expira_em = now() - interval '1 minute' WHERE token_renovacao_hash = $1`, [
        calcularHashDoTokenDeRenovacao(tokenDeRenovacao),
      ]);

      assert.deepEqual(await renovarSessao(pool, tokenDeRenovacao), { sucesso: false, motivo: 'sessao_expirada' });
    });

    it('falha com token desconhecido', async () => {
      assert.deepEqual(await renovarSessao(pool, 'token-que-nunca-existiu'), { sucesso: false, motivo: 'sessao_inexistente' });
    });

    it('falha e revoga a sessão se o usuário foi desativado depois do login', async () => {
      const usuarioId = await criarUsuarioDeTeste('desativado-depois', 'dono', oficinaAtivaId);
      const tokenDeRenovacao = await fazerLogin('desativado-depois');
      await pool.query('UPDATE usuario SET ativo = false WHERE id = $1', [usuarioId]);

      assert.deepEqual(await renovarSessao(pool, tokenDeRenovacao), { sucesso: false, motivo: 'acesso_bloqueado' });
      assert.equal(await contarSessoesAtivas(usuarioId), 0);
    });
  });

  describe('logout', () => {
    it('revoga a sessão, e repetir não dá erro', async () => {
      const tokenDeRenovacao = await fazerLogin('dono');

      await encerrarSessao(pool, tokenDeRenovacao);
      await encerrarSessao(pool, tokenDeRenovacao);

      const sessao = await pool.query<{ revogado_em: Date | null }>('SELECT revogado_em FROM sessao_usuario WHERE token_renovacao_hash = $1', [
        calcularHashDoTokenDeRenovacao(tokenDeRenovacao),
      ]);
      assert.ok(sessao.rows[0]!.revogado_em);
      assert.equal((await renovarSessao(pool, tokenDeRenovacao)).sucesso, false);
    });
  });

  describe('buscarUsuarioComAcesso', () => {
    it('devolve os dados públicos do usuário ativo e null para quem perdeu o acesso', async () => {
      const usuarioAtivoId = usuariosCriados[0]!;
      const dados = await buscarUsuarioComAcesso(pool, usuarioAtivoId);
      assert.equal(dados?.email, emailDeTeste('dono'));
      assert.equal('senha_hash' in (dados ?? {}), false);

      const donoDeOficinaInativaId = usuariosCriados[2]!;
      assert.equal(await buscarUsuarioComAcesso(pool, donoDeOficinaInativaId), null);
    });
  });
});
