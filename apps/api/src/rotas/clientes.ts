import type { FastifyInstance } from 'fastify';
import type { PoolDeConexoes } from '@oficinabot/banco';
import { buscarClienteComVeiculos } from '@oficinabot/core';
import { MENSAGEM_NAO_ENCONTRADO, obterOficinaIdDaRequisicao } from '../autenticacao/acesso-da-oficina.ts';
import { ESQUEMA_ROTA_LER_CLIENTE } from '../esquemas/clientes.ts';

export interface OpcoesRotasClientes {
  pool: PoolDeConexoes;
}

export async function rotasClientes(app: FastifyInstance, opcoes: OpcoesRotasClientes): Promise<void> {
  const { pool } = opcoes;

  app.get<{ Params: { id: string } }>(
    '/clientes/:id',
    { preHandler: app.exigirAcessoDaOficina(['dono', 'mecanico']), schema: ESQUEMA_ROTA_LER_CLIENTE },
    async (requisicao, resposta) => {
      // Id que não é UUID, inexistente ou de outra oficina: a mesma resposta 404,
      // para não revelar que um id de outra oficina existe.
      const cliente = await buscarClienteComVeiculos(pool, obterOficinaIdDaRequisicao(requisicao), requisicao.params.id);
      if (!cliente) {
        return resposta.code(404).send({ mensagem: MENSAGEM_NAO_ENCONTRADO });
      }
      return cliente;
    },
  );
}
