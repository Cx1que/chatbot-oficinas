import { executarEmTransacao, type ConexaoDoBanco, type PoolDeConexoes } from '@oficinabot/banco';
import { ErroDeConflito, ErroDeValidacao } from '../erros.ts';
import { ehUuid } from '../identificadores.ts';
import {
  buscarDuracaoDoServicoAtivo,
  buscarFusoECapacidade,
  carregarAgenda,
  criarAgendamentoNaTransacao,
  MENSAGENS_DA_INDISPONIBILIDADE,
  travarAgendaDaOficina,
  veiculoEhDaOficina,
  type OrigemDoAgendamento,
} from './agendamentos.ts';
import { somarDias } from './bloqueios.ts';
import { dataEHorarioNoFusoDaOficina, instanteNoFusoDaOficina } from './fuso-horario.ts';
import {
  DURACAO_PADRAO_EM_MINUTOS,
  motivoDaIndisponibilidade,
  STATUS_DE_AGENDAMENTO,
  statusOcupaVaga,
  type StatusDoAgendamento,
} from './horarios-disponiveis.ts';

// Agenda do painel (issue #31, parte 3 do agendamento): listar, ver, criar, remarcar e mudar o status.
// Isolamento por oficina: assinatura (pool, oficinaId, ...) e oficina_id no WHERE de cada consulta.
// A regra de "cabe na agenda" continua uma só (motivoDaIndisponibilidade); o painel só muda as opções:
// sem a antecedência mínima do bot (mas nunca no passado) e, no encaixe, sem contar as vagas.

/** No máximo 31 dias por listagem. */
export const DIAS_MAXIMOS_NA_LISTA_DE_AGENDAMENTOS = 31;
/** Telefone do cliente novo como o WhatsApp manda: só dígitos, com o DDI (ex.: 5511988887777). */
export const PADRAO_DE_TELEFONE_WHATSAPP = '^\\d{10,15}$';
export const TAMANHO_MAXIMO_DO_NOME_DO_CLIENTE = 80;
export const TAMANHO_MAXIMO_DA_DESCRICAO_DO_PROBLEMA = 1000;

/**
 * Para onde cada status pode ir. concluido, cancelado e nao_compareceu são finais.
 * Voltar a um status que ocupa vaga (aguardando_aprovacao → em_andamento) não revalida a
 * capacidade: o carro já está na oficina.
 */
export const TRANSICOES_DE_STATUS: Readonly<Record<StatusDoAgendamento, readonly StatusDoAgendamento[]>> = {
  agendado: ['confirmado', 'em_andamento', 'cancelado', 'nao_compareceu'],
  confirmado: ['em_andamento', 'cancelado', 'nao_compareceu'],
  em_andamento: ['aguardando_aprovacao', 'concluido'],
  aguardando_aprovacao: ['em_andamento', 'concluido', 'cancelado'],
  concluido: [],
  cancelado: [],
  nao_compareceu: [],
};

/** O status como o dono lê, nas mensagens de erro. */
export const NOMES_DOS_STATUS: Readonly<Record<StatusDoAgendamento, string>> = {
  agendado: 'agendado',
  confirmado: 'confirmado',
  em_andamento: 'em andamento',
  aguardando_aprovacao: 'aguardando aprovação',
  concluido: 'concluído',
  cancelado: 'cancelado',
  nao_compareceu: 'não compareceu',
};

const EXPRESSAO_DE_TELEFONE_WHATSAPP = new RegExp(PADRAO_DE_TELEFONE_WHATSAPP);
const UM_MINUTO_EM_MILISSEGUNDOS = 60 * 1000;

/** O agendamento como o painel mostra: o card da agenda. */
export interface AgendamentoDaAgenda {
  id: string;
  inicio: Date;
  /** Exclusivo. */
  fim: Date;
  /** "AAAA-MM-DD" do início, no fuso da oficina. */
  data: string;
  /** "HH:MM" do início, no fuso da oficina. */
  horario: string;
  status: StatusDoAgendamento;
  origem: OrigemDoAgendamento;
  descricaoProblema: string | null;
  cliente: { id: string; nome: string | null; telefoneWhatsapp: string };
  /** null se o agendamento não tem serviço. */
  servico: { id: string; nome: string } | null;
  veiculoId: string | null;
  criadoEm: Date;
  atualizadoEm: Date;
}

export interface ConsultaDeAgendamentos {
  /** "AAAA-MM-DD", no fuso da oficina; ausente = hoje na oficina. */
  dataInicio?: string;
  /** "AAAA-MM-DD", inclusive; ausente = dataInicio. */
  dataFim?: string;
  /** Só esses status; ausente ou vazio = todos. */
  status?: string[];
  /** Para testes; padrão: o instante atual. */
  agora?: Date;
}

export interface ClienteNovoPeloPainel {
  /** Só dígitos, com o DDI. Se já existe na oficina, usa o cadastro existente (sem mudar o nome). */
  telefoneWhatsapp: string;
  nome: string;
}

export interface DadosDoAgendamentoPeloPainel {
  /** Exatamente um entre clienteId e cliente. */
  clienteId?: string;
  cliente?: ClienteNovoPeloPainel;
  servicoId: string;
  /** "AAAA-MM-DD" e "HH:MM", no fuso da oficina. */
  data: string;
  horario: string;
  descricaoProblema?: string | null;
  veiculoId?: string | null;
  /** true: marca mesmo sem vaga (ignora a capacidade). */
  encaixe?: boolean;
  /** Para testes; padrão: o instante atual. */
  agora?: Date;
}

export interface AlteracoesDoAgendamento {
  data?: string;
  horario?: string;
  servicoId?: string;
  descricaoProblema?: string | null;
  veiculoId?: string | null;
  /** true: remarca mesmo sem vaga (ignora a capacidade). */
  encaixe?: boolean;
  /** Para testes; padrão: o instante atual. */
  agora?: Date;
}

type ExecutorDoBanco = PoolDeConexoes | ConexaoDoBanco;

interface LinhaDaAgenda {
  id: string;
  inicio: Date;
  fim: Date;
  status: StatusDoAgendamento;
  origem: OrigemDoAgendamento;
  descricao_problema: string | null;
  veiculo_id: string | null;
  criado_em: Date;
  atualizado_em: Date;
  cliente_id: string;
  cliente_nome: string | null;
  cliente_telefone_whatsapp: string;
  servico_id: string | null;
  servico_nome: string | null;
}

const SELECT_DA_AGENDA = `
  SELECT agendamento.id, agendamento.inicio, agendamento.fim, agendamento.status, agendamento.origem,
         agendamento.descricao_problema, agendamento.veiculo_id, agendamento.criado_em, agendamento.atualizado_em,
         cliente.id AS cliente_id, cliente.nome AS cliente_nome, cliente.telefone_whatsapp AS cliente_telefone_whatsapp,
         servico.id AS servico_id, servico.nome AS servico_nome
    FROM agendamento
    JOIN cliente ON cliente.id = agendamento.cliente_id AND cliente.oficina_id = agendamento.oficina_id
    LEFT JOIN servico ON servico.id = agendamento.servico_id AND servico.oficina_id = agendamento.oficina_id`;

/**
 * Os agendamentos que começam de dataInicio a dataFim (dias no fuso da oficina, no máximo 31),
 * de qualquer status ou só dos pedidos, ordenados pelo início. Lança ErroDeValidacao para datas
 * inválidas, dataFim antes de dataInicio, mais de 31 dias ou status desconhecido.
 */
export async function listarAgendamentos(pool: PoolDeConexoes, oficinaId: string, consulta: ConsultaDeAgendamentos = {}): Promise<AgendamentoDaAgenda[]> {
  const oficina = await buscarFusoECapacidade(pool, oficinaId);
  if (oficina === null) {
    return [];
  }
  const fuso = oficina.fusoHorario;
  const dataInicio = consulta.dataInicio ?? dataEHorarioNoFusoDaOficina(consulta.agora ?? new Date(), fuso).data;
  const dataFim = consulta.dataFim ?? dataInicio;
  // instanteNoFusoDaOficina confere o formato e se a data existe (ErroDeValidacao).
  const inicioDoPeriodo = instanteNoFusoDaOficina(dataInicio, '00:00', fuso);
  instanteNoFusoDaOficina(dataFim, '00:00', fuso);
  if (dataFim < dataInicio) {
    throw new ErroDeValidacao('A data final não pode ser antes da data inicial');
  }
  if (somarDias(dataInicio, DIAS_MAXIMOS_NA_LISTA_DE_AGENDAMENTOS - 1) < dataFim) {
    throw new ErroDeValidacao(`Consulte no máximo ${DIAS_MAXIMOS_NA_LISTA_DE_AGENDAMENTOS} dias por vez`);
  }
  const fimDoPeriodo = instanteNoFusoDaOficina(somarDias(dataFim, 1), '00:00', fuso);
  const status = consulta.status ?? [];
  for (const statusPedido of status) {
    exigirStatusConhecido(statusPedido);
  }
  const resultado = await pool.query<LinhaDaAgenda>(
    `${SELECT_DA_AGENDA}
      WHERE agendamento.oficina_id = $1
        AND agendamento.inicio >= $2
        AND agendamento.inicio < $3
        AND (cardinality($4::status_agendamento[]) = 0 OR agendamento.status = ANY($4::status_agendamento[]))
      ORDER BY agendamento.inicio, agendamento.criado_em, agendamento.id`,
    [oficinaId, inicioDoPeriodo, fimDoPeriodo, status],
  );
  return resultado.rows.map((linha) => paraAgendamentoDaAgenda(linha, fuso));
}

/** O agendamento da oficina; null se não existe, é de outra oficina ou o id não é UUID. */
export async function buscarAgendamento(pool: PoolDeConexoes, oficinaId: string, agendamentoId: string): Promise<AgendamentoDaAgenda | null> {
  return buscarAgendamentoNoExecutor(pool, oficinaId, agendamentoId);
}

/**
 * Cria o agendamento pelo painel (origem 'painel'), com a agenda travada e revalidada como no bot,
 * mas sem a antecedência mínima (só não pode estar no passado) e, com encaixe, sem contar as vagas.
 * Cliente: clienteId de um cadastrado ou cliente { telefoneWhatsapp, nome } novo (criado na mesma
 * transação; telefone que já existe na oficina usa o cadastro existente, sem mudar o nome).
 * Lança ErroDeValidacao (400) e ErroDeConflito (409: o horário não cabe, com o motivo).
 */
export async function criarAgendamentoPeloPainel(
  pool: PoolDeConexoes,
  oficinaId: string,
  dados: DadosDoAgendamentoPeloPainel,
): Promise<AgendamentoDaAgenda> {
  if ((dados.clienteId === undefined) === (dados.cliente === undefined)) {
    throw new ErroDeValidacao('Informe o cliente: clienteId de um cliente cadastrado ou cliente { telefoneWhatsapp, nome } para um novo (só um dos dois)');
  }
  const clienteNovo = dados.cliente === undefined ? null : validarClienteNovo(dados.cliente);
  const descricaoProblema = validarDescricaoDoProblema(dados.descricaoProblema);
  const oficina = await exigirOficina(pool, oficinaId);
  const inicio = instanteNoFusoDaOficina(dados.data, dados.horario, oficina.fusoHorario);

  return executarEmTransacao(pool, async (conexao) => {
    const clienteId = clienteNovo === null ? dados.clienteId! : await obterOuCriarCliente(conexao, oficinaId, clienteNovo);
    const criado = await criarAgendamentoNaTransacao(conexao, oficinaId, {
      clienteId,
      servicoId: dados.servicoId,
      inicio,
      origem: 'painel',
      descricaoProblema,
      veiculoId: dados.veiculoId ?? null,
      antecedenciaMinimaEmMinutos: 0,
      ignorarCapacidade: dados.encaixe === true,
      ...(dados.agora !== undefined ? { agora: dados.agora } : {}),
    });
    return (await buscarAgendamentoNoExecutor(conexao, oficinaId, criado.id))!;
  });
}

/**
 * Remarca ou corrige o agendamento: data, horário, serviço, descrição do problema e veículo (campo
 * ausente não muda). Só agendamento que ocupa vaga (agendado, confirmado, em andamento ou aguardando
 * aprovação). O fim é recalculado pela duração do serviço; mudando o início ou o fim, revalida com a
 * agenda travada SEM contar o próprio agendamento (regras do painel; encaixe ignora as vagas).
 * null se não existe, é de outra oficina ou o id não é UUID. Lança ErroDeValidacao e ErroDeConflito.
 */
export async function remarcarAgendamento(
  pool: PoolDeConexoes,
  oficinaId: string,
  agendamentoId: string,
  alteracoes: AlteracoesDoAgendamento,
): Promise<AgendamentoDaAgenda | null> {
  const camposAlterados = (['data', 'horario', 'servicoId', 'descricaoProblema', 'veiculoId'] as const).filter((campo) => alteracoes[campo] !== undefined);
  if (camposAlterados.length === 0) {
    throw new ErroDeValidacao('Informe o que mudar: data, horario, servicoId, descricaoProblema ou veiculoId');
  }
  if (typeof agendamentoId !== 'string' || !ehUuid(agendamentoId)) {
    return null;
  }
  const descricaoProblema = alteracoes.descricaoProblema === undefined ? undefined : validarDescricaoDoProblema(alteracoes.descricaoProblema);
  const agora = alteracoes.agora ?? new Date();

  return executarEmTransacao(pool, async (conexao) => {
    await travarAgendaDaOficina(conexao, oficinaId);
    const atual = await conexao.query<{ inicio: Date; fim: Date; status: StatusDoAgendamento; servico_id: string | null }>(
      'SELECT inicio, fim, status, servico_id FROM agendamento WHERE oficina_id = $1 AND id = $2 FOR UPDATE',
      [oficinaId, agendamentoId],
    );
    const agendamento = atual.rows[0];
    if (!agendamento) {
      return null;
    }
    if (!statusOcupaVaga(agendamento.status)) {
      throw new ErroDeConflito(`Não dá para alterar um agendamento com status "${NOMES_DOS_STATUS[agendamento.status]}"`);
    }
    const oficina = await exigirOficina(conexao, oficinaId);

    const servicoId = alteracoes.servicoId ?? agendamento.servico_id;
    let duracaoMinutos: number;
    if (alteracoes.servicoId !== undefined) {
      const duracaoDoNovoServico = await buscarDuracaoDoServicoAtivo(conexao, oficinaId, alteracoes.servicoId);
      if (duracaoDoNovoServico === null) {
        throw new ErroDeValidacao('Serviço não encontrado ou inativo');
      }
      duracaoMinutos = duracaoDoNovoServico;
    } else {
      duracaoMinutos = await duracaoDoServicoAtual(conexao, oficinaId, agendamento);
    }

    let inicio = agendamento.inicio;
    if (alteracoes.data !== undefined || alteracoes.horario !== undefined) {
      const atualNoFuso = dataEHorarioNoFusoDaOficina(agendamento.inicio, oficina.fusoHorario);
      inicio = instanteNoFusoDaOficina(alteracoes.data ?? atualNoFuso.data, alteracoes.horario ?? atualNoFuso.horario, oficina.fusoHorario);
    }
    const fim = new Date(inicio.getTime() + duracaoMinutos * UM_MINUTO_EM_MILISSEGUNDOS);

    // Só a descrição ou o veículo: o horário não muda, então não se revalida (um agendamento em
    // andamento, já no passado, continua editável).
    if (inicio.getTime() !== agendamento.inicio.getTime() || fim.getTime() !== agendamento.fim.getTime()) {
      const agenda = await carregarAgenda(conexao, oficinaId, oficina, agora, inicio, fim, agendamentoId);
      const motivo = motivoDaIndisponibilidade({ ...agenda, inicio, fim, antecedenciaMinimaEmMinutos: 0, ignorarCapacidade: alteracoes.encaixe === true });
      if (motivo !== null) {
        throw new ErroDeConflito(MENSAGENS_DA_INDISPONIBILIDADE[motivo]);
      }
    }
    if (alteracoes.veiculoId !== undefined && alteracoes.veiculoId !== null && !(await veiculoEhDaOficina(conexao, oficinaId, alteracoes.veiculoId))) {
      throw new ErroDeValidacao('Veículo não encontrado');
    }

    await conexao.query(
      `UPDATE agendamento
          SET inicio = $3,
              fim = $4,
              servico_id = $5,
              descricao_problema = CASE WHEN $6 THEN $7 ELSE descricao_problema END,
              veiculo_id = CASE WHEN $8 THEN $9::uuid ELSE veiculo_id END,
              atualizado_em = now()
        WHERE oficina_id = $1 AND id = $2`,
      [
        oficinaId,
        agendamentoId,
        inicio,
        fim,
        servicoId,
        descricaoProblema !== undefined,
        descricaoProblema ?? null,
        alteracoes.veiculoId !== undefined,
        alteracoes.veiculoId ?? null,
      ],
    );
    return buscarAgendamentoNoExecutor(conexao, oficinaId, agendamentoId);
  });
}

/**
 * Muda o status pelas TRANSICOES_DE_STATUS. O mesmo status responde sem mudar nada (idempotente).
 * null se não existe, é de outra oficina ou o id não é UUID. Lança ErroDeValidacao (status
 * desconhecido) e ErroDeConflito (transição não permitida, ex.: "Não dá para passar de concluído para agendado").
 */
export async function alterarStatusDoAgendamento(
  pool: PoolDeConexoes,
  oficinaId: string,
  agendamentoId: string,
  novoStatus: string,
): Promise<AgendamentoDaAgenda | null> {
  const statusPedido = exigirStatusConhecido(novoStatus);
  if (typeof agendamentoId !== 'string' || !ehUuid(agendamentoId)) {
    return null;
  }
  return executarEmTransacao(pool, async (conexao) => {
    const atual = await conexao.query<{ status: StatusDoAgendamento }>(
      'SELECT status FROM agendamento WHERE oficina_id = $1 AND id = $2 FOR UPDATE',
      [oficinaId, agendamentoId],
    );
    const statusAtual = atual.rows[0]?.status;
    if (statusAtual === undefined) {
      return null;
    }
    if (statusAtual !== statusPedido) {
      if (!TRANSICOES_DE_STATUS[statusAtual].includes(statusPedido)) {
        throw new ErroDeConflito(`Não dá para passar de ${NOMES_DOS_STATUS[statusAtual]} para ${NOMES_DOS_STATUS[statusPedido]}`);
      }
      await conexao.query('UPDATE agendamento SET status = $3, atualizado_em = now() WHERE oficina_id = $1 AND id = $2', [
        oficinaId,
        agendamentoId,
        statusPedido,
      ]);
    }
    return buscarAgendamentoNoExecutor(conexao, oficinaId, agendamentoId);
  });
}

async function buscarAgendamentoNoExecutor(executor: ExecutorDoBanco, oficinaId: string, agendamentoId: string): Promise<AgendamentoDaAgenda | null> {
  if (typeof agendamentoId !== 'string' || !ehUuid(agendamentoId)) {
    return null;
  }
  const oficina = await buscarFusoECapacidade(executor, oficinaId);
  if (oficina === null) {
    return null;
  }
  const resultado = await executor.query<LinhaDaAgenda>(`${SELECT_DA_AGENDA} WHERE agendamento.oficina_id = $1 AND agendamento.id = $2`, [
    oficinaId,
    agendamentoId,
  ]);
  const linha = resultado.rows[0];
  return linha ? paraAgendamentoDaAgenda(linha, oficina.fusoHorario) : null;
}

async function exigirOficina(executor: ExecutorDoBanco, oficinaId: string): Promise<{ fusoHorario: string; capacidade: number }> {
  const oficina = await buscarFusoECapacidade(executor, oficinaId);
  if (oficina === null) {
    throw new ErroDeValidacao('Oficina não encontrada');
  }
  return oficina;
}

/** Duração do serviço do agendamento, ativo ou não; sem serviço, a duração que ele já tem. */
async function duracaoDoServicoAtual(
  conexao: ConexaoDoBanco,
  oficinaId: string,
  agendamento: { inicio: Date; fim: Date; servico_id: string | null },
): Promise<number> {
  const duracaoAtual = Math.round((agendamento.fim.getTime() - agendamento.inicio.getTime()) / UM_MINUTO_EM_MILISSEGUNDOS);
  if (agendamento.servico_id === null) {
    return duracaoAtual;
  }
  const resultado = await conexao.query<{ duracao_estimada_minutos: number | null }>(
    'SELECT duracao_estimada_minutos FROM servico WHERE oficina_id = $1 AND id = $2',
    [oficinaId, agendamento.servico_id],
  );
  const servico = resultado.rows[0];
  return servico ? (servico.duracao_estimada_minutos ?? DURACAO_PADRAO_EM_MINUTOS) : duracaoAtual;
}

function validarClienteNovo(cliente: ClienteNovoPeloPainel): ClienteNovoPeloPainel {
  if (typeof cliente !== 'object' || cliente === null) {
    throw new ErroDeValidacao('Cliente inválido');
  }
  const telefoneWhatsapp = typeof cliente.telefoneWhatsapp === 'string' ? cliente.telefoneWhatsapp.trim() : '';
  if (!EXPRESSAO_DE_TELEFONE_WHATSAPP.test(telefoneWhatsapp)) {
    throw new ErroDeValidacao('Telefone inválido: use só os dígitos do WhatsApp, com o DDI e o DDD, de 10 a 15 (ex.: 5511988887777)');
  }
  const nome = typeof cliente.nome === 'string' ? cliente.nome.trim() : '';
  if (nome === '') {
    throw new ErroDeValidacao('Informe o nome do cliente');
  }
  if ([...nome].length > TAMANHO_MAXIMO_DO_NOME_DO_CLIENTE) {
    throw new ErroDeValidacao(`O nome do cliente pode ter até ${TAMANHO_MAXIMO_DO_NOME_DO_CLIENTE} caracteres`);
  }
  return { telefoneWhatsapp, nome };
}

/** Vazio vira null. */
function validarDescricaoDoProblema(descricaoProblema: string | null | undefined): string | null {
  if (descricaoProblema === undefined || descricaoProblema === null) {
    return null;
  }
  if (typeof descricaoProblema !== 'string') {
    throw new ErroDeValidacao('Descrição do problema inválida');
  }
  const texto = descricaoProblema.trim();
  if ([...texto].length > TAMANHO_MAXIMO_DA_DESCRICAO_DO_PROBLEMA) {
    throw new ErroDeValidacao(`A descrição do problema pode ter até ${TAMANHO_MAXIMO_DA_DESCRICAO_DO_PROBLEMA} caracteres`);
  }
  return texto === '' ? null : texto;
}

/** O cliente com esse telefone na oficina, ou um novo. Um cadastro existente fica como está (o nome não muda). */
async function obterOuCriarCliente(conexao: ConexaoDoBanco, oficinaId: string, cliente: ClienteNovoPeloPainel): Promise<string> {
  const criado = await conexao.query<{ id: string }>(
    `INSERT INTO cliente (oficina_id, telefone_whatsapp, nome) VALUES ($1, $2, $3)
     ON CONFLICT (oficina_id, telefone_whatsapp) DO NOTHING
     RETURNING id`,
    [oficinaId, cliente.telefoneWhatsapp, cliente.nome],
  );
  if (criado.rows[0]) {
    return criado.rows[0].id;
  }
  const existente = await conexao.query<{ id: string }>('SELECT id FROM cliente WHERE oficina_id = $1 AND telefone_whatsapp = $2', [
    oficinaId,
    cliente.telefoneWhatsapp,
  ]);
  return existente.rows[0]!.id;
}

function exigirStatusConhecido(status: string): StatusDoAgendamento {
  if (!(STATUS_DE_AGENDAMENTO as readonly string[]).includes(status)) {
    throw new ErroDeValidacao(`Status inválido: "${String(status)}"; use ${STATUS_DE_AGENDAMENTO.join(', ')}`);
  }
  return status as StatusDoAgendamento;
}

function paraAgendamentoDaAgenda(linha: LinhaDaAgenda, fusoHorario: string): AgendamentoDaAgenda {
  const inicioNoFuso = dataEHorarioNoFusoDaOficina(linha.inicio, fusoHorario);
  return {
    id: linha.id,
    inicio: linha.inicio,
    fim: linha.fim,
    data: inicioNoFuso.data,
    horario: inicioNoFuso.horario,
    status: linha.status,
    origem: linha.origem,
    descricaoProblema: linha.descricao_problema,
    cliente: { id: linha.cliente_id, nome: linha.cliente_nome, telefoneWhatsapp: linha.cliente_telefone_whatsapp },
    servico: linha.servico_id === null ? null : { id: linha.servico_id, nome: linha.servico_nome! },
    veiculoId: linha.veiculo_id,
    criadoEm: linha.criado_em,
    atualizadoEm: linha.atualizado_em,
  };
}
