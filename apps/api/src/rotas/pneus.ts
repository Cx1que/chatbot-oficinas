import type { FastifyInstance } from 'fastify';
import type { PoolDeConexoes } from '@oficinabot/banco';
import {
  alterarPneu,
  criarPneu,
  excluirPneu,
  listarPneus,
  type AlteracoesDoPneu,
  type DadosDoNovoPneu,
  type FiltroDePneus,
} from '@oficinabot/core';
import { MENSAGEM_NAO_ENCONTRADO, obterOficinaIdDaRequisicao } from '../autenticacao/acesso-da-oficina.ts';
import {
  ESQUEMA_ROTA_ALTERAR_PNEU,
  ESQUEMA_ROTA_CRIAR_PNEU,
  ESQUEMA_ROTA_EXCLUIR_PNEU,
  ESQUEMA_ROTA_LISTAR_PNEUS,
} from '../esquemas/pneus.ts';
import { responderErroDeNegocio } from './responder-erro-de-negocio.ts';

// Estoque de pneus por medida (issue #28). Dono e mecânico consultam; só o dono cadastra,
// altera e exclui. Os esquemas ficam em esquemas/pneus.ts; as regras, no core.

export interface OpcoesRotasPneus {
  pool: PoolDeConexoes;
}

export async function rotasPneus(app: FastifyInstance, opcoes: OpcoesRotasPneus): Promise<void> {
  const { pool } = opcoes;
  const podeConsultar = app.exigirAcessoDaOficina(['dono', 'mecanico']);
  const podeAlterar = app.exigirAcessoDaOficina(['dono']);

  app.get<{ Querystring: FiltroDePneus }>(
    '/pneus',
    { preHandler: podeConsultar, schema: ESQUEMA_ROTA_LISTAR_PNEUS },
    async (requisicao) => listarPneus(pool, obterOficinaIdDaRequisicao(requisicao), requisicao.query),
  );

  app.post<{ Body: DadosDoNovoPneu }>(
    '/pneus',
    { preHandler: podeAlterar, schema: ESQUEMA_ROTA_CRIAR_PNEU },
    async (requisicao, resposta) => {
      try {
        const pneuCriado = await criarPneu(pool, obterOficinaIdDaRequisicao(requisicao), requisicao.body);
        return resposta.code(201).send(pneuCriado);
      } catch (erro) {
        return responderErroDeNegocio(erro, resposta);
      }
    },
  );

  app.patch<{ Params: { id: string }; Body: AlteracoesDoPneu }>(
    '/pneus/:id',
    { preHandler: podeAlterar, schema: ESQUEMA_ROTA_ALTERAR_PNEU },
    async (requisicao, resposta) => {
      try {
        // Outra oficina, inexistente ou id que não é UUID: o mesmo 404.
        const pneuAlterado = await alterarPneu(pool, obterOficinaIdDaRequisicao(requisicao), requisicao.params.id, requisicao.body);
        if (!pneuAlterado) {
          return resposta.code(404).send({ mensagem: MENSAGEM_NAO_ENCONTRADO });
        }
        return pneuAlterado;
      } catch (erro) {
        return responderErroDeNegocio(erro, resposta);
      }
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/pneus/:id',
    { preHandler: podeAlterar, schema: ESQUEMA_ROTA_EXCLUIR_PNEU },
    async (requisicao, resposta) => {
      const excluiu = await excluirPneu(pool, obterOficinaIdDaRequisicao(requisicao), requisicao.params.id);
      if (!excluiu) {
        return resposta.code(404).send({ mensagem: MENSAGEM_NAO_ENCONTRADO });
      }
      return resposta.code(204).send();
    },
  );
}
