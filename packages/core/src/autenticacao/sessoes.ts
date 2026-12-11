import { executarEmTransacao, type ConexaoDoBanco, type PoolDeConexoes } from '@oficinabot/banco';
import { obterHashFicticio, senhaConfere } from './senha.ts';
import { calcularHashDoTokenDeRenovacao, gerarTokenDeRenovacao } from './token-de-renovacao.ts';
import {
  DURACAO_SESSAO_EM_SEGUNDOS,
  normalizarEmail,
  type DadosPublicosDoUsuario,
  type PerfilUsuario,
} from './tipos.ts';

type ExecutorDeConsultas = PoolDeConexoes | ConexaoDoBanco;

export type ResultadoDoLogin =
  | { sucesso: true; usuario: DadosPublicosDoUsuario; tokenDeRenovacao: string }
  | { sucesso: false };

export type ResultadoDaRenovacao =
  | { sucesso: true; usuario: DadosPublicosDoUsuario; tokenDeRenovacao: string }
  | { sucesso: false; motivo: 'sessao_inexistente' | 'sessao_expirada' | 'reuso_detectado' | 'acesso_bloqueado' };

interface LinhaUsuarioComOficina {
  id: string;
  nome: string;
  email: string;
  perfil: PerfilUsuario;
  ativo: boolean;
  senha_hash: string;
  oficina_id: string | null;
  oficina_nome: string | null;
  oficina_ativa: boolean | null;
}

const CONSULTA_USUARIO_COM_OFICINA = `
  SELECT usuario.id, usuario.nome, usuario.email, usuario.perfil, usuario.ativo, usuario.senha_hash,
         oficina.id AS oficina_id, oficina.nome AS oficina_nome, oficina.ativa AS oficina_ativa
  FROM usuario
  LEFT JOIN oficina ON oficina.id = usuario.oficina_id`;

/**
 * Login com e-mail e senha. Em qualquer falha devolve só { sucesso: false }:
 * quem chama não deve (nem consegue) dizer ao cliente qual foi o motivo.
 */
export async function autenticarComSenha(pool: PoolDeConexoes, email: string, senha: string): Promise<ResultadoDoLogin> {
  const resultado = await pool.query<LinhaUsuarioComOficina>(`${CONSULTA_USUARIO_COM_OFICINA} WHERE usuario.email = $1`, [
    normalizarEmail(email),
  ]);
  const usuarioEncontrado = resultado.rows[0];

  // A senha é sempre conferida, mesmo sem usuário (contra um hash fictício) e mesmo
  // com usuário inativo: o tempo de resposta é o mesmo em todos os casos de falha.
  const senhaEstaCorreta = await senhaConfere(senha, usuarioEncontrado?.senha_hash ?? (await obterHashFicticio()));

  if (!usuarioEncontrado || !senhaEstaCorreta || !usuarioPodeAcessar(usuarioEncontrado)) {
    return { sucesso: false };
  }

  const tokenDeRenovacao = await criarSessao(pool, usuarioEncontrado.id);
  return { sucesso: true, usuario: paraDadosPublicos(usuarioEncontrado), tokenDeRenovacao };
}

/**
 * Troca um token de renovação válido por um novo (rotação): o usado é revogado.
 *
 * Se chegar um token já revogado, alguém está reusando um token antigo (roubado
 * ou copiado): todas as sessões ativas do usuário são revogadas.
 */
export async function renovarSessao(pool: PoolDeConexoes, tokenDeRenovacao: string): Promise<ResultadoDaRenovacao> {
  return executarEmTransacao(pool, async (conexao) => {
    // FOR UPDATE: duas renovações simultâneas com o mesmo token são serializadas;
    // a segunda encontra o token já revogado.
    const resultadoSessao = await conexao.query<{ id: string; usuario_id: string; expirada: boolean; revogada: boolean }>(
      `SELECT id, usuario_id, expira_em <= now() AS expirada, revogado_em IS NOT NULL AS revogada
       FROM sessao_usuario
       WHERE token_renovacao_hash = $1
       FOR UPDATE`,
      [calcularHashDoTokenDeRenovacao(tokenDeRenovacao)],
    );
    const sessao = resultadoSessao.rows[0];

    if (!sessao) {
      return { sucesso: false, motivo: 'sessao_inexistente' };
    }
    if (sessao.revogada) {
      await revogarTodasAsSessoesDoUsuario(conexao, sessao.usuario_id);
      return { sucesso: false, motivo: 'reuso_detectado' };
    }
    if (sessao.expirada) {
      return { sucesso: false, motivo: 'sessao_expirada' };
    }

    const usuario = await buscarUsuarioComOficina(conexao, sessao.usuario_id);
    await revogarSessao(conexao, sessao.id);
    if (!usuario || !usuarioPodeAcessar(usuario)) {
      return { sucesso: false, motivo: 'acesso_bloqueado' };
    }

    const novoTokenDeRenovacao = await criarSessao(conexao, usuario.id);
    return { sucesso: true, usuario: paraDadosPublicos(usuario), tokenDeRenovacao: novoTokenDeRenovacao };
  });
}

/** Logout: revoga a sessão do token. Idempotente: token desconhecido ou já revogado não é erro. */
export async function encerrarSessao(pool: PoolDeConexoes, tokenDeRenovacao: string): Promise<void> {
  await pool.query('UPDATE sessao_usuario SET revogado_em = now() WHERE token_renovacao_hash = $1 AND revogado_em IS NULL', [
    calcularHashDoTokenDeRenovacao(tokenDeRenovacao),
  ]);
}

/**
 * Dados atuais do usuário, lidos do banco. Devolve null se o usuário ou a oficina
 * dele ficaram inativos depois do login (o token de acesso ainda pode ser válido).
 */
export async function buscarUsuarioComAcesso(pool: PoolDeConexoes, usuarioId: string): Promise<DadosPublicosDoUsuario | null> {
  const usuario = await buscarUsuarioComOficina(pool, usuarioId);
  return usuario && usuarioPodeAcessar(usuario) ? paraDadosPublicos(usuario) : null;
}

async function buscarUsuarioComOficina(executor: ExecutorDeConsultas, usuarioId: string): Promise<LinhaUsuarioComOficina | null> {
  const resultado = await executor.query<LinhaUsuarioComOficina>(`${CONSULTA_USUARIO_COM_OFICINA} WHERE usuario.id = $1`, [
    usuarioId,
  ]);
  return resultado.rows[0] ?? null;
}

/** Usuário ativo; dono e mecânico também precisam da oficina ativa. */
function usuarioPodeAcessar(usuario: LinhaUsuarioComOficina): boolean {
  if (!usuario.ativo) {
    return false;
  }
  return usuario.perfil === 'super_admin' || usuario.oficina_ativa === true;
}

function paraDadosPublicos(usuario: LinhaUsuarioComOficina): DadosPublicosDoUsuario {
  return {
    id: usuario.id,
    nome: usuario.nome,
    email: usuario.email,
    perfil: usuario.perfil,
    oficina: usuario.oficina_id && usuario.oficina_nome ? { id: usuario.oficina_id, nome: usuario.oficina_nome } : null,
  };
}

async function criarSessao(executor: ExecutorDeConsultas, usuarioId: string): Promise<string> {
  const tokenDeRenovacao = gerarTokenDeRenovacao();
  await executor.query(
    `INSERT INTO sessao_usuario (usuario_id, token_renovacao_hash, expira_em)
     VALUES ($1, $2, now() + make_interval(secs => $3))`,
    [usuarioId, calcularHashDoTokenDeRenovacao(tokenDeRenovacao), DURACAO_SESSAO_EM_SEGUNDOS],
  );
  return tokenDeRenovacao;
}

async function revogarSessao(conexao: ConexaoDoBanco, sessaoId: string): Promise<void> {
  await conexao.query('UPDATE sessao_usuario SET revogado_em = now() WHERE id = $1', [sessaoId]);
}

async function revogarTodasAsSessoesDoUsuario(conexao: ConexaoDoBanco, usuarioId: string): Promise<void> {
  await conexao.query('UPDATE sessao_usuario SET revogado_em = now() WHERE usuario_id = $1 AND revogado_em IS NULL', [
    usuarioId,
  ]);
}
