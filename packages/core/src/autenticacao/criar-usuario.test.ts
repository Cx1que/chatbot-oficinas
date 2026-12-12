import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { criarPoolDeConexoes, type PoolDeConexoes } from '@oficinabot/banco';
import { ErroDeValidacao } from '../erros.ts';
import { criarUsuario, type DadosDoNovoUsuario } from './criar-usuario.ts';
import { senhaConfere } from './senha.ts';

// Teste de integração: precisa do Postgres do docker-compose com as migrações aplicadas.
describe('criarUsuario', { skip: !process.env.DATABASE_URL && 'DATABASE_URL não definida' }, () => {
  const sufixoUnico = randomUUID();
  let pool: PoolDeConexoes;
  let oficinaId: string;

  function dadosValidos(alteracoes: Partial<DadosDoNovoUsuario> = {}): DadosDoNovoUsuario {
    return {
      nome: 'Maria Dona',
      email: `maria-${randomUUID()}@teste.oficinabot`,
      perfil: 'dono',
      oficinaId,
      senha: 'senha-de-teste-123',
      ...alteracoes,
    };
  }

  async function esperarErroDeValidacao(dados: DadosDoNovoUsuario, trechoDaMensagem: RegExp): Promise<void> {
    await assert.rejects(criarUsuario(pool, dados), (erro: unknown) => {
      assert.ok(erro instanceof ErroDeValidacao, `esperava ErroDeValidacao, veio ${String(erro)}`);
      assert.match(erro.message, trechoDaMensagem);
      return true;
    });
  }

  before(async () => {
    pool = criarPoolDeConexoes(process.env.DATABASE_URL!);
    const resultado = await pool.query<{ id: string }>(
      `INSERT INTO oficina (nome, nichos) VALUES ($1, '{borracharia}') RETURNING id`,
      [`Oficina Cadastro ${sufixoUnico}`],
    );
    oficinaId = resultado.rows[0]!.id;
  });

  after(async () => {
    await pool.query(`DELETE FROM usuario WHERE email LIKE '%@teste.oficinabot' AND (oficina_id = $1 OR email LIKE $2)`, [
      oficinaId,
      `%${sufixoUnico}%`,
    ]);
    await pool.query('DELETE FROM oficina WHERE id = $1', [oficinaId]);
    await pool.end();
  });

  it('grava o usuário com e-mail normalizado e senha em hash', async () => {
    const email = `  Joao-${sufixoUnico}@Teste.OficinaBot  `;
    const usuarioId = await criarUsuario(pool, dadosValidos({ email }));

    const resultado = await pool.query<{ email: string; senha_hash: string; oficina_id: string }>(
      'SELECT email, senha_hash, oficina_id FROM usuario WHERE id = $1',
      [usuarioId],
    );
    const usuarioGravado = resultado.rows[0]!;
    assert.equal(usuarioGravado.email, email.trim().toLowerCase());
    assert.equal(usuarioGravado.oficina_id, oficinaId);
    assert.notEqual(usuarioGravado.senha_hash, 'senha-de-teste-123');
    assert.equal(await senhaConfere('senha-de-teste-123', usuarioGravado.senha_hash), true);
  });

  it('cria super_admin sem oficina', async () => {
    const usuarioId = await criarUsuario(pool, dadosValidos({ perfil: 'super_admin', oficinaId: null, email: `admin-${sufixoUnico}@teste.oficinabot` }));
    assert.match(usuarioId, /^[0-9a-f-]{36}$/);
  });

  it('recusa perfil desconhecido', async () => {
    await esperarErroDeValidacao(dadosValidos({ perfil: 'gerente' }), /Perfil inválido/);
  });

  it('recusa super_admin com oficina', async () => {
    await esperarErroDeValidacao(dadosValidos({ perfil: 'super_admin' }), /super_admin não pertence a uma oficina/);
  });

  it('recusa dono e mecanico sem oficina', async () => {
    await esperarErroDeValidacao(dadosValidos({ perfil: 'dono', oficinaId: null }), /dono exige a oficina/);
    await esperarErroDeValidacao(dadosValidos({ perfil: 'mecanico', oficinaId: '  ' }), /mecanico exige a oficina/);
  });

  it('recusa oficina com id inválido ou inexistente', async () => {
    await esperarErroDeValidacao(dadosValidos({ oficinaId: 'nao-e-uuid' }), /Id de oficina inválido/);
    await esperarErroDeValidacao(dadosValidos({ oficinaId: randomUUID() }), /Oficina não encontrada/);
  });

  it('recusa nome vazio, e-mail inválido e senha curta', async () => {
    await esperarErroDeValidacao(dadosValidos({ nome: '   ' }), /Informe o nome/);
    await esperarErroDeValidacao(dadosValidos({ email: 'sem-arroba' }), /E-mail inválido/);
    await esperarErroDeValidacao(dadosValidos({ senha: '123456789' }), /pelo menos 10 caracteres/);
  });

  it('recusa e-mail duplicado, mesmo com outra caixa', async () => {
    const email = `duplicado-${sufixoUnico}@teste.oficinabot`;
    await criarUsuario(pool, dadosValidos({ email }));
    await esperarErroDeValidacao(dadosValidos({ email: email.toUpperCase() }), /Já existe um usuário com o e-mail/);
  });
});
