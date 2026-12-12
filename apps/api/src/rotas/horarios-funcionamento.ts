import type { FastifyInstance } from 'fastify';
import type { PoolDeConexoes } from '@oficinabot/banco';
import { buscarHorariosDeFuncionamento, substituirHorariosDeFuncionamento, type SemanaDeFuncionamento } from '@oficinabot/core';
import { obterOficinaIdDaRequisicao } from '../autenticacao/acesso-da-oficina.ts';
import {
  ESQUEMA_ROTA_BUSCAR_HORARIOS_DE_FUNCIONAMENTO,
  ESQUEMA_ROTA_SUBSTITUIR_HORARIOS_DE_FUNCIONAMENTO,
} from '../esquemas/horarios-funcionamento.ts';
import { responderErroDeNegocio } from './responder-erro-de-negocio.ts';

// Horário de funcionamento e intervalos (issue #29). Dono e mecânico consultam; só o dono
// substitui a semana. Os esquemas ficam em esquemas/horarios-funcionamento.ts; as regras, no core.

export interface OpcoesRotasHorariosFuncionamento {
  pool: PoolDeConexoes;
}

export async function rotasHorariosFuncionamento(app: FastifyInstance, opcoes: OpcoesRotasHorariosFuncionamento): Promise<void> {
  const { pool } = opcoes;
  const podeConsultar = app.exigirAcessoDaOficina(['dono', 'mecanico']);
  const podeAlterar = app.exigirAcessoDaOficina(['dono']);

  app.get(
    '/oficina/horarios-funcionamento',
    { preHandler: podeConsultar, schema: ESQUEMA_ROTA_BUSCAR_HORARIOS_DE_FUNCIONAMENTO },
    async (requisicao) => buscarHorariosDeFuncionamento(pool, obterOficinaIdDaRequisicao(requisicao)),
  );

  app.put<{ Body: SemanaDeFuncionamento }>(
    '/oficina/horarios-funcionamento',
    { preHandler: podeAlterar, schema: ESQUEMA_ROTA_SUBSTITUIR_HORARIOS_DE_FUNCIONAMENTO },
    async (requisicao, resposta) => {
      try {
        return await substituirHorariosDeFuncionamento(pool, obterOficinaIdDaRequisicao(requisicao), requisicao.body);
      } catch (erro) {
        return responderErroDeNegocio(erro, resposta);
      }
    },
  );
}
