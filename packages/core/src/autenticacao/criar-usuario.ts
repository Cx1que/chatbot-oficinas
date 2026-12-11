import type { PoolDeConexoes } from '@oficinabot/banco';
import { gerarHashDeSenha } from './senha.ts';
import { normalizarEmail, PERFIS_DE_USUARIO, type PerfilUsuario } from './tipos.ts';

export const TAMANHO_MINIMO_DA_SENHA = 10;

/** Erro de dado inválido: a mensagem pode ser mostrada como está para quem cadastrou. */
export class ErroDeValidacao extends Error {
  name = 'ErroDeValidacao';
}

export interface DadosDoNovoUsuario {
  nome: string;
  email: string;
  perfil: string;
  oficinaId: string | null;
  senha: string;
}

const FORMATO_DE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const FORMATO_DE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CODIGO_POSTGRES_VIOLACAO_DE_UNICIDADE = '23505';

interface DadosValidados {
  nome: string;
  email: string;
  perfil: PerfilUsuario;
  oficinaId: string | null;
}

/**
 * Confere nome, e-mail, perfil e a regra da oficina, sem consultar o banco e sem a senha.
 * Permite avisar do erro antes de pedir a senha (ex.: no script de terminal).
 * Lança ErroDeValidacao.
 */
export function validarDadosDoNovoUsuario(dadosDoUsuario: Omit<DadosDoNovoUsuario, 'senha'>): DadosValidados {
  const nome = dadosDoUsuario.nome.trim();
  const email = normalizarEmail(dadosDoUsuario.email);
  const oficinaId = dadosDoUsuario.oficinaId?.trim() || null;

  if (!nome) {
    throw new ErroDeValidacao('Informe o nome do usuário');
  }
  if (!FORMATO_DE_EMAIL.test(email)) {
    throw new ErroDeValidacao(`E-mail inválido: "${dadosDoUsuario.email}"`);
  }
  if (!perfilEhValido(dadosDoUsuario.perfil)) {
    throw new ErroDeValidacao(`Perfil inválido: "${dadosDoUsuario.perfil}". Use ${PERFIS_DE_USUARIO.join(', ')}`);
  }
  const perfil = dadosDoUsuario.perfil;

  if (perfil === 'super_admin' && oficinaId) {
    throw new ErroDeValidacao('O perfil super_admin não pertence a uma oficina: não informe a oficina');
  }
  if (perfil !== 'super_admin') {
    if (!oficinaId) {
      throw new ErroDeValidacao(`O perfil ${perfil} exige a oficina do usuário`);
    }
    if (!FORMATO_DE_UUID.test(oficinaId)) {
      throw new ErroDeValidacao(`Id de oficina inválido: "${oficinaId}"`);
    }
  }
  return { nome, email, perfil, oficinaId };
}

/**
 * Cadastra um usuário do painel com a senha em hash. Devolve o id criado.
 * Lança ErroDeValidacao para dados inválidos e para e-mail já cadastrado.
 */
export async function criarUsuario(pool: PoolDeConexoes, dadosDoUsuario: DadosDoNovoUsuario): Promise<string> {
  const { nome, email, perfil, oficinaId } = validarDadosDoNovoUsuario(dadosDoUsuario);

  if (oficinaId) {
    const resultadoOficina = await pool.query('SELECT 1 FROM oficina WHERE id = $1', [oficinaId]);
    if (resultadoOficina.rowCount === 0) {
      throw new ErroDeValidacao(`Oficina não encontrada: ${oficinaId}`);
    }
  }

  if ([...dadosDoUsuario.senha].length < TAMANHO_MINIMO_DA_SENHA) {
    throw new ErroDeValidacao(`A senha precisa ter pelo menos ${TAMANHO_MINIMO_DA_SENHA} caracteres`);
  }

  const senhaHash = await gerarHashDeSenha(dadosDoUsuario.senha);
  try {
    const resultado = await pool.query<{ id: string }>(
      `INSERT INTO usuario (oficina_id, nome, email, senha_hash, perfil)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id`,
      [oficinaId, nome, email, senhaHash, perfil],
    );
    return resultado.rows[0]!.id;
  } catch (erro) {
    if ((erro as { code?: string }).code === CODIGO_POSTGRES_VIOLACAO_DE_UNICIDADE) {
      throw new ErroDeValidacao(`Já existe um usuário com o e-mail ${email}`);
    }
    throw erro;
  }
}

function perfilEhValido(perfil: string): perfil is PerfilUsuario {
  return (PERFIS_DE_USUARIO as readonly string[]).includes(perfil);
}
