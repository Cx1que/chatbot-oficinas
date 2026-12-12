import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { PoolDeConexoes } from '@oficinabot/banco';
import {
  atualizarDadosDaOficina,
  buscarDadosDaOficina,
  ErroDeValidacao,
  validarCapacidadeDeAtendimentos,
  type AlteracoesDaOficina,
} from '@oficinabot/core';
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
    {
      preValidation: recusarCapacidadeQueNaoEhNumero,
      preHandler: app.exigirAcessoDaOficina(['dono']),
      schema: ESQUEMA_ROTA_ALTERAR_OFICINA,
    },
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

/**
 * O Fastify converte os tipos antes de validar o esquema (coerceTypes), e a capacidade "2"
 * em texto viraria o número 2. Aqui o valor ainda é o do JSON enviado: o que não for um
 * inteiro de 1 a 20 de verdade responde 400 com a mensagem do core.
 */
async function recusarCapacidadeQueNaoEhNumero(requisicao: FastifyRequest, resposta: FastifyReply) {
  const corpo = requisicao.body;
  if (corpo === null || typeof corpo !== 'object' || !('capacidadeAtendimentosSimultaneos' in corpo)) {
    return;
  }
  try {
    validarCapacidadeDeAtendimentos(corpo.capacidadeAtendimentosSimultaneos);
  } catch (erro) {
    if (erro instanceof ErroDeValidacao) {
      return resposta.code(400).send({ mensagem: erro.message });
    }
    throw erro;
  }
}
