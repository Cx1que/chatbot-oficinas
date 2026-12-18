import type { FastifyInstance } from 'fastify';
import type { PoolDeConexoes } from '@oficinabot/banco';
import { buscarHorariosDisponiveis } from '@oficinabot/core';
import { MENSAGEM_NAO_ENCONTRADO, obterOficinaIdDaRequisicao } from '../autenticacao/acesso-da-oficina.ts';
import { ESQUEMA_ROTA_HORARIOS_DISPONIVEIS } from '../esquemas/agenda.ts';
import { responderErroDeNegocio } from './responder-erro-de-negocio.ts';

// Agenda (issues #31 e #13, parte 1): horários disponíveis para agendar. As regras ficam no
// core (agenda/horarios-disponiveis.ts); os esquemas, em esquemas/agenda.ts.

export interface OpcoesRotasAgenda {
  pool: PoolDeConexoes;
}

export async function rotasAgenda(app: FastifyInstance, opcoes: OpcoesRotasAgenda): Promise<void> {
  const { pool } = opcoes;
  const podeConsultar = app.exigirAcessoDaOficina(['dono', 'mecanico']);

  app.get<{ Querystring: { servicoId: string; data: string; dataFim?: string } }>(
    '/agenda/horarios-disponiveis',
    { preHandler: podeConsultar, schema: ESQUEMA_ROTA_HORARIOS_DISPONIVEIS },
    async (requisicao, resposta) => {
      const { servicoId, data, dataFim } = requisicao.query;
      try {
        const horarios = await buscarHorariosDisponiveis(pool, obterOficinaIdDaRequisicao(requisicao), {
          servicoId,
          dataInicio: data,
          ...(dataFim !== undefined ? { dataFim } : {}),
        });
        // Serviço de outra oficina, inativo, inexistente ou id que não é UUID: o mesmo 404.
        if (horarios === null) {
          return resposta.code(404).send({ mensagem: MENSAGEM_NAO_ENCONTRADO });
        }
        return horarios;
      } catch (erro) {
        return responderErroDeNegocio(erro, resposta);
      }
    },
  );
}
