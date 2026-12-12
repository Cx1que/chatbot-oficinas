import type { FastifyInstance } from 'fastify';
import type { PoolDeConexoes } from '@oficinabot/banco';
import { atualizarDadosDaOficina, buscarDadosDaOficina, ErroDeValidacao, type AlteracoesDaOficina } from '@oficinabot/core';
import { MENSAGEM_NAO_ENCONTRADO, obterOficinaIdDaRequisicao } from '../autenticacao/acesso-da-oficina.ts';
import { ESQUEMA_ROTA_ALTERAR_OFICINA, ESQUEMA_ROTA_LER_OFICINA } from '../esquemas/oficina.ts';

export interface OpcoesRotasOficina {
  pool: PoolDeConexoes;
}

export async function rotasOficina(app: FastifyInstance, opcoes: OpcoesRotasOficina): Promise<void> {
  const { pool } = opcoes;

  app.get('/oficina', { preHandler: app.exigirAcessoDaOficina(['dono', 'mecanico']), schema: ESQUEMA_ROTA_LER_OFICINA }, async (requisicao, resposta) => {
    const dadosDaOficina = await buscarDadosDaOficina(pool, obterOficinaIdDaRequisicao(requisicao));
    if (!dadosDaOficina) {
      return resposta.code(404).send({ mensagem: MENSAGEM_NAO_ENCONTRADO });
    }
    return dadosDaOficina;
  });

  app.patch<{ Body: AlteracoesDaOficina }>(
    '/oficina',
    { preHandler: app.exigirAcessoDaOficina(['dono']), schema: ESQUEMA_ROTA_ALTERAR_OFICINA },
    async (requisicao, resposta) => {
      try {
        const dadosAtualizados = await atualizarDadosDaOficina(pool, obterOficinaIdDaRequisicao(requisicao), requisicao.body);
        if (!dadosAtualizados) {
          return resposta.code(404).send({ mensagem: MENSAGEM_NAO_ENCONTRADO });
        }
        return dadosAtualizados;
      } catch (erro) {
        if (erro instanceof ErroDeValidacao) {
          return resposta.code(400).send({ mensagem: erro.message });
        }
        throw erro;
      }
    },
  );
}
