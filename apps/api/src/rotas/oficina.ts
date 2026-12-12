import type { FastifyInstance } from 'fastify';
import type { PoolDeConexoes } from '@oficinabot/banco';
import { atualizarDadosDaOficina, buscarDadosDaOficina, ErroDeValidacao, type AlteracoesDaOficina } from '@oficinabot/core';
import { MENSAGEM_NAO_ENCONTRADO, obterOficinaIdDaRequisicao } from '../autenticacao/acesso-da-oficina.ts';

export interface OpcoesRotasOficina {
  pool: PoolDeConexoes;
}

// additionalProperties: false recusa (400) qualquer campo fora destes, como
// oficinaId, ativa ou whatsapp_phone_number_id. Ver ajv em app.ts.
const ESQUEMA_CORPO_ALTERACAO_DA_OFICINA = {
  type: 'object',
  additionalProperties: false,
  minProperties: 1,
  properties: {
    nome: { type: 'string', minLength: 1, maxLength: 200 },
    // 1 ou mais nichos válidos, sem repetição (o core confere de novo).
    nichos: { type: 'array', minItems: 1, uniqueItems: true, items: { type: 'string', enum: ['mecanica', 'borracharia'] } },
    endereco: { type: ['string', 'null'], maxLength: 500 },
    formasPagamento: { type: ['string', 'null'], maxLength: 500 },
  },
} as const;

export async function rotasOficina(app: FastifyInstance, opcoes: OpcoesRotasOficina): Promise<void> {
  const { pool } = opcoes;

  app.get('/oficina', { preHandler: app.exigirAcessoDaOficina(['dono', 'mecanico']) }, async (requisicao, resposta) => {
    const dadosDaOficina = await buscarDadosDaOficina(pool, obterOficinaIdDaRequisicao(requisicao));
    if (!dadosDaOficina) {
      return resposta.code(404).send({ mensagem: MENSAGEM_NAO_ENCONTRADO });
    }
    return dadosDaOficina;
  });

  app.patch<{ Body: AlteracoesDaOficina }>(
    '/oficina',
    { preHandler: app.exigirAcessoDaOficina(['dono']), schema: { body: ESQUEMA_CORPO_ALTERACAO_DA_OFICINA } },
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
