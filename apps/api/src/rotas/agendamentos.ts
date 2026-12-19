import type { FastifyInstance } from 'fastify';
import type { PoolDeConexoes } from '@oficinabot/banco';
import {
  alterarStatusDoAgendamento,
  buscarAgendamento,
  criarAgendamentoPeloPainel,
  listarAgendamentos,
  remarcarAgendamento,
  type AlteracoesDoAgendamento,
  type DadosDoAgendamentoPeloPainel,
} from '@oficinabot/core';
import { MENSAGEM_NAO_ENCONTRADO, obterOficinaIdDaRequisicao } from '../autenticacao/acesso-da-oficina.ts';
import {
  ESQUEMA_ROTA_ALTERAR_STATUS_DO_AGENDAMENTO,
  ESQUEMA_ROTA_BUSCAR_AGENDAMENTO,
  ESQUEMA_ROTA_CRIAR_AGENDAMENTO,
  ESQUEMA_ROTA_LISTAR_AGENDAMENTOS,
  ESQUEMA_ROTA_REMARCAR_AGENDAMENTO,
} from '../esquemas/agendamentos.ts';
import { responderErroDeNegocio } from './responder-erro-de-negocio.ts';

// Agendamentos do painel (issue #31, parte 3 do agendamento). Dono e mecânico consultam; só o
// dono cria, remarca e muda o status. As regras ficam no core (agenda/agendamentos-do-painel.ts);
// os esquemas, em esquemas/agendamentos.ts.

export interface OpcoesRotasAgendamentos {
  pool: PoolDeConexoes;
}

export async function rotasAgendamentos(app: FastifyInstance, opcoes: OpcoesRotasAgendamentos): Promise<void> {
  const { pool } = opcoes;
  const podeConsultar = app.exigirAcessoDaOficina(['dono', 'mecanico']);
  const podeAlterar = app.exigirAcessoDaOficina(['dono']);

  app.get<{ Querystring: { data?: string; dataFim?: string; status?: string[] } }>(
    '/agendamentos',
    { preHandler: podeConsultar, schema: ESQUEMA_ROTA_LISTAR_AGENDAMENTOS },
    async (requisicao, resposta) => {
      const { data, dataFim, status } = requisicao.query;
      // ?status=a&status=b ou ?status=a,b
      const statusPedidos = (status ?? []).flatMap((valor) => valor.split(',')).map((valor) => valor.trim()).filter((valor) => valor !== '');
      try {
        return await listarAgendamentos(pool, obterOficinaIdDaRequisicao(requisicao), {
          ...(data !== undefined ? { dataInicio: data } : {}),
          ...(dataFim !== undefined ? { dataFim } : {}),
          status: statusPedidos,
        });
      } catch (erro) {
        return responderErroDeNegocio(erro, resposta);
      }
    },
  );

  app.get<{ Params: { id: string } }>(
    '/agendamentos/:id',
    { preHandler: podeConsultar, schema: ESQUEMA_ROTA_BUSCAR_AGENDAMENTO },
    async (requisicao, resposta) => {
      // Outra oficina, inexistente ou id que não é UUID: o mesmo 404.
      const agendamento = await buscarAgendamento(pool, obterOficinaIdDaRequisicao(requisicao), requisicao.params.id);
      if (agendamento === null) {
        return resposta.code(404).send({ mensagem: MENSAGEM_NAO_ENCONTRADO });
      }
      return agendamento;
    },
  );

  app.post<{ Body: Omit<DadosDoAgendamentoPeloPainel, 'agora'> }>(
    '/agendamentos',
    { preHandler: podeAlterar, schema: ESQUEMA_ROTA_CRIAR_AGENDAMENTO },
    async (requisicao, resposta) => {
      try {
        const criado = await criarAgendamentoPeloPainel(pool, obterOficinaIdDaRequisicao(requisicao), requisicao.body);
        return resposta.code(201).send(criado);
      } catch (erro) {
        return responderErroDeNegocio(erro, resposta);
      }
    },
  );

  app.patch<{ Params: { id: string }; Body: Omit<AlteracoesDoAgendamento, 'agora'> }>(
    '/agendamentos/:id',
    { preHandler: podeAlterar, schema: ESQUEMA_ROTA_REMARCAR_AGENDAMENTO },
    async (requisicao, resposta) => {
      try {
        const remarcado = await remarcarAgendamento(pool, obterOficinaIdDaRequisicao(requisicao), requisicao.params.id, requisicao.body);
        if (remarcado === null) {
          return resposta.code(404).send({ mensagem: MENSAGEM_NAO_ENCONTRADO });
        }
        return remarcado;
      } catch (erro) {
        return responderErroDeNegocio(erro, resposta);
      }
    },
  );

  app.patch<{ Params: { id: string }; Body: { status: string } }>(
    '/agendamentos/:id/status',
    { preHandler: podeAlterar, schema: ESQUEMA_ROTA_ALTERAR_STATUS_DO_AGENDAMENTO },
    async (requisicao, resposta) => {
      try {
        const alterado = await alterarStatusDoAgendamento(pool, obterOficinaIdDaRequisicao(requisicao), requisicao.params.id, requisicao.body.status);
        if (alterado === null) {
          return resposta.code(404).send({ mensagem: MENSAGEM_NAO_ENCONTRADO });
        }
        return alterado;
      } catch (erro) {
        return responderErroDeNegocio(erro, resposta);
      }
    },
  );
}
