import type { FastifyInstance, FastifyReply } from 'fastify';
import type { PoolDeConexoes } from '@oficinabot/banco';
import {
  atualizarServico,
  criarServico,
  DURACAO_MAXIMA_EM_MINUTOS,
  DURACAO_MINIMA_EM_MINUTOS,
  ErroDeConflito,
  ErroDeValidacao,
  listarCatalogoPadrao,
  listarServicos,
  TIPOS_DE_PRECO,
  type AlteracoesDoServico,
  type DadosDoNovoServico,
} from '@oficinabot/core';
import { MENSAGEM_NAO_ENCONTRADO, obterOficinaIdDaRequisicao } from '../autenticacao/acesso-da-oficina.ts';

// Catálogo de serviços (issues #24 a #27). Dono e mecânico consultam; só o dono cria e altera.

export interface OpcoesRotasServicos {
  pool: PoolDeConexoes;
}

// Os esquemas só conferem formato. Nome com até 24 caracteres (contando emoji como um),
// descrição até 72 e as regras de tipo de preço ficam no core.
const PROPRIEDADES_DO_SERVICO = {
  nome: { type: 'string', maxLength: 200 },
  descricao: { type: ['string', 'null'], maxLength: 500 },
  tipoPreco: { type: 'string', enum: TIPOS_DE_PRECO },
  precoCentavos: { type: ['integer', 'null'], minimum: 0, maximum: 2_147_483_647 },
  duracaoEstimadaMinutos: { type: ['integer', 'null'], minimum: DURACAO_MINIMA_EM_MINUTOS, maximum: DURACAO_MAXIMA_EM_MINUTOS },
} as const;

// additionalProperties: false recusa (400) oficinaId, ativo e qualquer outro campo.
const ESQUEMA_CORPO_NOVO_SERVICO = {
  type: 'object',
  additionalProperties: false,
  properties: { servicoPadraoId: { type: 'string' }, ...PROPRIEDADES_DO_SERVICO },
} as const;

const ESQUEMA_CORPO_ALTERACAO_DO_SERVICO = {
  type: 'object',
  additionalProperties: false,
  minProperties: 1,
  properties: { ...PROPRIEDADES_DO_SERVICO, ativo: { type: 'boolean' } },
} as const;

/** ErroDeValidacao → 400, ErroDeConflito → 409; o resto sobe (500). */
function responderErroDeNegocio(erro: unknown, resposta: FastifyReply) {
  if (erro instanceof ErroDeValidacao) {
    return resposta.code(400).send({ mensagem: erro.message });
  }
  if (erro instanceof ErroDeConflito) {
    return resposta.code(409).send({ mensagem: erro.message });
  }
  throw erro;
}

export async function rotasServicos(app: FastifyInstance, opcoes: OpcoesRotasServicos): Promise<void> {
  const { pool } = opcoes;
  const podeConsultar = app.exigirAcessoDaOficina(['dono', 'mecanico']);
  const podeAlterar = app.exigirAcessoDaOficina(['dono']);

  app.get<{ Querystring: { todos?: boolean } }>(
    '/servicos-padrao',
    { preHandler: podeConsultar, schema: { querystring: { type: 'object', properties: { todos: { type: 'boolean' } } } } },
    async (requisicao) => listarCatalogoPadrao(pool, obterOficinaIdDaRequisicao(requisicao), { todos: requisicao.query.todos }),
  );

  app.get<{ Querystring: { ativo?: boolean } }>(
    '/servicos',
    { preHandler: podeConsultar, schema: { querystring: { type: 'object', properties: { ativo: { type: 'boolean' } } } } },
    async (requisicao) => listarServicos(pool, obterOficinaIdDaRequisicao(requisicao), { ativo: requisicao.query.ativo }),
  );

  app.post<{ Body: DadosDoNovoServico }>(
    '/servicos',
    { preHandler: podeAlterar, schema: { body: ESQUEMA_CORPO_NOVO_SERVICO } },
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
    { preHandler: podeAlterar, schema: { body: ESQUEMA_CORPO_ALTERACAO_DO_SERVICO } },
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
