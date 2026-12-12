// Ambiente para testes de integração das rotas do painel: app montada com o
// Postgres real, oficinas e usuários com login feito, e limpeza no final.
//
//   const ambiente = await criarAmbienteDeTeste();
//   const oficinaId = await ambiente.criarOficina();
//   const dono = await ambiente.criarUsuarioLogado('dono', oficinaId);
//   await ambiente.app.inject({ method: 'GET', url: '/oficina', cookies: dono.cookies });
//   ...
//   await ambiente.encerrar(); // no after()
//
// Precisa de DATABASE_URL (Postgres do docker-compose com as migrações aplicadas).

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { criarPoolDeConexoes, type PoolDeConexoes } from '@oficinabot/banco';
import { criarUsuario, type NichoOficina, type PerfilUsuario } from '@oficinabot/core';
import { construirApp } from '../app.ts';

export const SENHA_DE_TESTE = 'senha-de-teste-123';
const SEGREDO_JWT_DE_TESTE = 'segredo-jwt-de-teste-com-tamanho-razoavel';

export interface UsuarioDeTeste {
  usuarioId: string;
  email: string;
  perfil: PerfilUsuario;
  oficinaId: string | null;
  /** Cookies do login, prontos para o inject: { cookies: usuario.cookies }. */
  cookies: Record<string, string>;
}

export interface AmbienteDeTeste {
  app: FastifyInstance;
  pool: PoolDeConexoes;
  /** Valor único desta execução: use em nomes e e-mails para não colidir com outros dados. */
  sufixoUnico: string;
  /** Padrão: nichos = ['mecanica'], ativa. */
  criarOficina(dados?: { nome?: string; nichos?: NichoOficina[]; ativa?: boolean }): Promise<string>;
  criarUsuarioLogado(perfil: PerfilUsuario, oficinaId: string | null): Promise<UsuarioDeTeste>;
  criarClienteComVeiculo(oficinaId: string): Promise<{ clienteId: string; veiculoId: string }>;
  encerrar(): Promise<void>;
}

// Tabelas com oficina_id, na ordem em que podem ser apagadas (filhas antes das mães).
const TABELAS_DA_OFICINA_NA_ORDEM_DE_EXCLUSAO = [
  'mensagem',
  'conversa',
  'anexo_agendamento',
  'agendamento',
  'veiculo',
  'cliente',
  'servico',
  'pneu_estoque',
  'bloqueio_agenda',
  'horario_funcionamento',
];

export async function criarAmbienteDeTeste(): Promise<AmbienteDeTeste> {
  const pool = criarPoolDeConexoes(process.env.DATABASE_URL!);
  const app = construirApp({
    logger: false,
    webhookWhatsapp: { tokenDeVerificacao: 'nao-usado', segredoDoApp: 'nao-usado', enfileirarWebhook: async () => {} },
    autenticacao: { pool, jwtSegredo: SEGREDO_JWT_DE_TESTE, cookieSeguro: false },
  });
  await app.ready();

  const sufixoUnico = randomUUID();
  const oficinasCriadas: string[] = [];
  const usuariosCriados: string[] = [];
  let contadorDeRegistros = 0;

  return {
    app,
    pool,
    sufixoUnico,

    async criarOficina(dados = {}) {
      contadorDeRegistros += 1;
      const resultado = await pool.query<{ id: string }>(
        `INSERT INTO oficina (nome, nichos, ativa) VALUES ($1, $2::nicho_oficina[], $3) RETURNING id`,
        [dados.nome ?? `Oficina ${contadorDeRegistros} ${sufixoUnico}`, dados.nichos ?? ['mecanica'], dados.ativa ?? true],
      );
      const oficinaId = resultado.rows[0]!.id;
      oficinasCriadas.push(oficinaId);
      return oficinaId;
    },

    async criarUsuarioLogado(perfil, oficinaId) {
      contadorDeRegistros += 1;
      const email = `${perfil}-${contadorDeRegistros}-${sufixoUnico}@teste.oficinabot`;
      const usuarioId = await criarUsuario(pool, { nome: `Usuário ${perfil} ${contadorDeRegistros}`, email, perfil, oficinaId, senha: SENHA_DE_TESTE });
      usuariosCriados.push(usuarioId);

      const respostaLogin = await app.inject({ method: 'POST', url: '/auth/login', payload: { email, senha: SENHA_DE_TESTE } });
      assert.equal(respostaLogin.statusCode, 200, `login de teste falhou para ${email}`);
      const cookies = Object.fromEntries(respostaLogin.cookies.map((cookie) => [cookie.name, cookie.value]));
      return { usuarioId, email, perfil, oficinaId, cookies };
    },

    async criarClienteComVeiculo(oficinaId) {
      contadorDeRegistros += 1;
      const resultadoCliente = await pool.query<{ id: string }>(
        `INSERT INTO cliente (oficina_id, telefone_whatsapp, nome) VALUES ($1, $2, $3) RETURNING id`,
        [oficinaId, `55119${String(contadorDeRegistros).padStart(8, '0')}`, `Cliente ${contadorDeRegistros}`],
      );
      const clienteId = resultadoCliente.rows[0]!.id;
      const resultadoVeiculo = await pool.query<{ id: string }>(
        `INSERT INTO veiculo (oficina_id, cliente_id, modelo, ano, placa) VALUES ($1, $2, 'Gol', 2015, 'ABC1D23') RETURNING id`,
        [oficinaId, clienteId],
      );
      return { clienteId, veiculoId: resultadoVeiculo.rows[0]!.id };
    },

    async encerrar() {
      await app.close();
      await pool.query('DELETE FROM sessao_usuario WHERE usuario_id = ANY($1)', [usuariosCriados]);
      for (const tabela of TABELAS_DA_OFICINA_NA_ORDEM_DE_EXCLUSAO) {
        await pool.query(`DELETE FROM ${tabela} WHERE oficina_id = ANY($1)`, [oficinasCriadas]);
      }
      await pool.query('DELETE FROM usuario WHERE id = ANY($1)', [usuariosCriados]);
      await pool.query('DELETE FROM oficina WHERE id = ANY($1)', [oficinasCriadas]);
      await pool.end();
    },
  };
}
