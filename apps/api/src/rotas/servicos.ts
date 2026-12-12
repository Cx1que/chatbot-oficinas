import type { FastifyInstance } from 'fastify';
import type { PoolDeConexoes } from '@oficinabot/banco';
import {
  atualizarServico,
  criarServico,
  listarCatalogoPadrao,
  listarServicos,
  type AlteracoesDoServico,
  type DadosDoNovoServico,
} from '@oficinabot/core';
import { MENSAGEM_NAO_ENCONTRADO, obterOficinaIdDaRequisicao } from '../autenticacao/acesso-da-oficina.ts';
import {
  ESQUEMA_ROTA_ALTERAR_SERVICO,
  ESQUEMA_ROTA_CATALOGO_PADRAO,
  ESQUEMA_ROTA_CRIAR_SERVICO,
  ESQUEMA_ROTA_LISTAR_SERVICOS,
} from '../esquemas/servicos.ts';
import { responderErroDeNegocio } from './responder-erro-de-negocio.ts';

// Catálogo de serviços (issues #24 a #27). Dono e mecânico consultam; só o dono cria e altera.
// Os esquemas (formato, documentação e respostas) ficam em esquemas/servicos.ts;
// as regras (nome até 24, descrição até 72, tipo de preço) ficam no core.

export interface OpcoesRotasServicos {
  pool: PoolDeConexoes;
}

export async function rotasServicos(app: FastifyInstance, opcoes: OpcoesRotasServicos): Promise<void> {
  const { pool } = opcoes;
  const podeConsultar = app.exigirAcessoDaOficina(['dono', 'mecanico']);
  const podeAlterar = app.exigirAcessoDaOficina(['dono']);

  app.get<{ Querystring: { todos?: boolean } }>(
    '/servicos-padrao',
    { preHandler: podeConsultar, schema: ESQUEMA_ROTA_CATALOGO_PADRAO },
    async (requisicao) => listarCatalogoPadrao(pool, obterOficinaIdDaRequisicao(requisicao), { todos: requisicao.query.todos }),
  );

  app.get<{ Querystring: { ativo?: boolean } }>(
    '/servicos',
    { preHandler: podeConsultar, schema: ESQUEMA_ROTA_LISTAR_SERVICOS },
    async (requisicao) => listarServicos(pool, obterOficinaIdDaRequisicao(requisicao), { ativo: requisicao.query.ativo }),
  );

  app.post<{ Body: DadosDoNovoServico }>(
    '/servicos',
    { preHandler: podeAlterar, schema: ESQUEMA_ROTA_CRIAR_SERVICO },
    async (requisicao, resposta) => {
      try {
        const servicoCriado = await criarServico(pool, obterOficinaIdDaRequisicao(requisicao), requisicao.body);
        return resposta.code(201).send(servicoCriado);
      } catch (erro) {
        return responderErroDeNegocio(erro, resposta);
      }
    },
  );

  app.patch<{ Params: { id: string }; Body: AlteracoesDoServico }>(
    '/servicos/:id',
    { preHandler: podeAlterar, schema: ESQUEMA_ROTA_ALTERAR_SERVICO },
    async (requisicao, resposta) => {
      try {
        // Outra oficina, inexistente ou id que não é UUID: o mesmo 404.
        const servicoAtualizado = await atualizarServico(pool, obterOficinaIdDaRequisicao(requisicao), requisicao.params.id, requisicao.body);
        if (!servicoAtualizado) {
          return resposta.code(404).send({ mensagem: MENSAGEM_NAO_ENCONTRADO });
        }
        return servicoAtualizado;
      } catch (erro) {
        return responderErroDeNegocio(erro, resposta);
      }
    },
  );
}
