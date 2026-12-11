export const PERFIS_DE_USUARIO = ['super_admin', 'dono', 'mecanico'] as const;
export type PerfilUsuario = (typeof PERFIS_DE_USUARIO)[number];

/** O que vai dentro do token de acesso e identifica quem está logado. */
export interface IdentidadeDoUsuario {
  usuarioId: string;
  oficinaId: string | null; // nulo para super_admin
  perfil: PerfilUsuario;
}

/** Dados que podem ser mostrados ao próprio usuário (login e GET /auth/me). */
export interface DadosPublicosDoUsuario {
  id: string;
  nome: string;
  email: string;
  perfil: PerfilUsuario;
  oficina: { id: string; nome: string } | null;
}

/** Validade do token de acesso (JWT): curta, porque não dá para revogar. */
export const DURACAO_TOKEN_DE_ACESSO_EM_SEGUNDOS = 15 * 60;

/** Validade de cada token de renovação. Recomeça a cada renovação. */
export const DURACAO_SESSAO_EM_SEGUNDOS = 30 * 24 * 60 * 60;

export function normalizarEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function identidadeDoUsuario(dadosPublicos: DadosPublicosDoUsuario): IdentidadeDoUsuario {
  return {
    usuarioId: dadosPublicos.id,
    oficinaId: dadosPublicos.oficina?.id ?? null,
    perfil: dadosPublicos.perfil,
  };
}
