import type { FastifyInstance } from 'fastify';
import type { PoolDeConexoes } from '@oficinabot/banco';
import { criarBloqueio, excluirBloqueio, listarBloqueios, type DadosDoNovoBloqueio } from '@oficinabot/core';
import { MENSAGEM_NAO_ENCONTRADO, obterOficinaIdDaRequisicao } from '../autenticacao/acesso-da-oficina.ts';
import { ESQUEMA_ROTA_CRIAR_BLOQUEIO, ESQUEMA_ROTA_EXCLUIR_BLOQUEIO, ESQUEMA_ROTA_LISTAR_BLOQUEIOS } from '../esquemas/bloqueios.ts';
import { responderErroDeNegocio } from './responder-erro-de-negocio.ts';

// Bloqueios da agenda (issue #32). Dono e mecânico consultam; só o dono cria e exclui.
// Os esquemas ficam em esquemas/bloqueios.ts; as regras e a conversão de fuso, no core.

export interface OpcoesRotasBloqueios {
  pool: PoolDeConexoes;
}

export async function rotasBloqueios(app: FastifyInstance, opcoes: OpcoesRotasBloqueios): Promise<void> {
  const { pool } = opcoes;
  const podeConsultar = app.exigirAcessoDaOficina(['dono', 'mecanico']);
  const podeAlterar = app.exigirAcessoDaOficina(['dono']);

  app.get<{ Querystring: { todos?: boolean } }>(
    '/oficina/bloqueios',
    { preHandler: podeConsultar, schema: ESQUEMA_ROTA_LISTAR_BLOQUEIOS },
    async (requisicao) =>
      listarBloqueios(pool, obterOficinaIdDaRequisicao(requisicao), { incluirPassados: requisicao.query.todos === true }),
  );

  app.post<{ Body: DadosDoNovoBloqueio }>(
    '/oficina/bloqueios',
    { preHandler: podeAlterar, schema: ESQUEMA_ROTA_CRIAR_BLOQUEIO },
    async (requisicao, resposta) => {
      try {
        const bloqueioCriado = await criarBloqueio(pool, obterOficinaIdDaRequisicao(requisicao), requisicao.body);
        return resposta.code(201).send(bloqueioCriado);
      } catch (erro) {
        return responderErroDeNegocio(erro, resposta);
      }
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/oficina/bloqueios/:id',
    { preHandler: podeAlterar, schema: ESQUEMA_ROTA_EXCLUIR_BLOQUEIO },
    async (requisicao, resposta) => {
      // Outra oficina, inexistente ou id que não é UUID: o mesmo 404.
      const excluiu = await excluirBloqueio(pool, obterOficinaIdDaRequisicao(requisicao), requisicao.params.id);
      if (!excluiu) {
        return resposta.code(404).send({ mensagem: MENSAGEM_NAO_ENCONTRADO });
      }
      return resposta.code(204).send();
    },
  );
}
