import { executarEmTransacao, type ConexaoDoBanco, type PoolDeConexoes } from '@oficinabot/banco';
import { ErroDeConflito, ErroDeValidacao } from '../erros.ts';
import { ehUuid } from '../identificadores.ts';
import { listarBloqueiosNoPeriodo, somarDias } from './bloqueios.ts';
import { dataEHorarioNoFusoDaOficina, instanteNoFusoDaOficina } from './fuso-horario.ts';
import {
  calcularHorariosDisponiveis,
  DIAS_MAXIMOS_A_FRENTE,
  DURACAO_PADRAO_EM_MINUTOS,
  motivoDaIndisponibilidade,
  STATUS_QUE_OCUPAM_VAGA,
  type AgendaDaOficina,
  type DiaComHorariosDisponiveis,
  type MotivoDaIndisponibilidade,
  type OpcoesDaRegraDaAgenda,
  type PeriodoOcupado,
  type StatusDoAgendamento,
} from './horarios-disponiveis.ts';
import { buscarHorariosDeFuncionamento } from './horarios-funcionamento.ts';

// Horários disponíveis e criação de agendamento (issues #31 e #13), com banco.
// Isolamento por oficina: assinatura (pool, oficinaId, ...) e oficina_id no WHERE de cada consulta.
// As regras ficam em horarios-disponiveis.ts (puras); aqui só se carrega a agenda e se grava.

/** No máximo 14 dias por consulta de horários. */
export const DIAS_MAXIMOS_POR_CONSULTA = 14;

export const ORIGENS_DE_AGENDAMENTO = ['bot', 'painel'] as const;
export type OrigemDoAgendamento = (typeof ORIGENS_DE_AGENDAMENTO)[number];

export const MENSAGEM_HORARIO_INDISPONIVEL = 'Esse horário não está mais disponível';

/**
 * O motivo da recusa, para quem agenda pelo painel (#31). Pelo bot, a mensagem é sempre
 * MENSAGEM_HORARIO_INDISPONIVEL: o cliente só recebe "acabou de ser preenchido" com outros horários.
 */
export const MENSAGENS_DA_INDISPONIBILIDADE: Record<MotivoDaIndisponibilidade, string> = {
  intervalo_invalido: 'Horário inválido',
  passado: 'Esse horário já passou',
  antecedencia: 'Esse horário está perto demais de agora',
  alem_do_limite: `Só dá para agendar até ${DIAS_MAXIMOS_A_FRENTE} dias à frente`,
  fora_do_funcionamento: 'Fora do horário de funcionamento ou num bloqueio da agenda: o serviço precisa caber inteiro num horário de atendimento',
  sem_vaga: 'Não há vaga nesse horário: a capacidade de atendimentos simultâneos está completa (marque como encaixe para agendar mesmo assim)',
};

export interface ConsultaDeHorariosDisponiveis {
  servicoId: string;
  /** "AAAA-MM-DD", no fuso da oficina. */
  dataInicio: string;
  /** "AAAA-MM-DD", inclusive; ausente = dataInicio. */
  dataFim?: string;
  /** Para testes; padrão: o instante atual. */
  agora?: Date;
}

export interface HorariosDisponiveisDoServico {
  servicoId: string;
  /** servico.duracao_estimada_minutos, ou DURACAO_PADRAO_EM_MINUTOS se não tiver. */
  duracaoMinutos: number;
  dias: DiaComHorariosDisponiveis[];
}

export interface DadosDoNovoAgendamento extends OpcoesDaRegraDaAgenda {
  clienteId: string;
  servicoId: string;
  inicio: Date;
  origem: OrigemDoAgendamento;
  /** Texto livre do cliente; vazio vira null. */
  descricaoProblema?: string | null;
  veiculoId?: string | null;
  /**
   * Agendamento pelo bot (#13): a mensagem do clique em "Confirmar" (mensagem.id da oficina),
   * gravada em agendamento.mensagem_confirmacao_id (UNIQUE): a mesma mensagem nunca cria dois.
   */
  mensagemConfirmacaoId?: string | null;
  /** Para testes; padrão: o instante atual. */
  agora?: Date;
}

export interface AgendamentoCriado {
  id: string;
  clienteId: string;
  veiculoId: string | null;
  servicoId: string | null;
  inicio: Date;
  /** Exclusivo: inicio + a duração do serviço. */
  fim: Date;
  status: StatusDoAgendamento;
  origem: OrigemDoAgendamento;
  descricaoProblema: string | null;
  criadoEm: Date;
}

type ExecutorDoBanco = PoolDeConexoes | ConexaoDoBanco;

interface LinhaAgendamento {
  id: string;
  cliente_id: string;
  veiculo_id: string | null;
  servico_id: string | null;
  inicio: Date;
  fim: Date;
  status: StatusDoAgendamento;
  origem: OrigemDoAgendamento;
  descricao_problema: string | null;
  criado_em: Date;
}

/**
 * Os horários livres do serviço em cada dia de dataInicio a dataFim. null se o serviço não
 * existe, é de outra oficina, está inativo ou o id não é UUID. Lança ErroDeValidacao para
 * datas inválidas, no passado, além de hoje + 30 dias, dataFim antes de dataInicio ou mais
 * de 14 dias.
 */
export async function buscarHorariosDisponiveis(
  pool: PoolDeConexoes,
  oficinaId: string,
  consulta: ConsultaDeHorariosDisponiveis,
): Promise<HorariosDisponiveisDoServico | null> {
  const duracaoMinutos = await buscarDuracaoDoServicoAtivo(pool, oficinaId, consulta.servicoId);
  const oficina = await buscarFusoECapacidade(pool, oficinaId);
  if (duracaoMinutos === null || oficina === null) {
    return null;
  }
  const agora = consulta.agora ?? new Date();
  const { dataInicio, dataFim } = validarPeriodoDaConsulta(consulta.dataInicio, consulta.dataFim ?? consulta.dataInicio, agora, oficina.fusoHorario);
  const inicioDoPeriodo = instanteNoFusoDaOficina(dataInicio, '00:00', oficina.fusoHorario);
  const fimDoPeriodo = instanteNoFusoDaOficina(somarDias(dataFim, 1), '00:00', oficina.fusoHorario);
  const agenda = await carregarAgenda(pool, oficinaId, oficina, agora, inicioDoPeriodo, fimDoPeriodo);
  return {
    servicoId: consulta.servicoId,
    duracaoMinutos,
    dias: calcularHorariosDisponiveis({ ...agenda, dataInicio, dataFim, duracaoMinutos }),
  };
}

/**
 * Confere o período pedido, no fuso da oficina: datas que existem, de hoje até hoje + 30 dias,
 * dataFim não antes de dataInicio, no máximo 14 dias. Lança ErroDeValidacao.
 */
export function validarPeriodoDaConsulta(
  dataInicio: string,
  dataFim: string,
  agora: Date,
  fusoHorario: string,
): { dataInicio: string; dataFim: string } {
  // instanteNoFusoDaOficina confere o formato e se a data existe (ErroDeValidacao).
  instanteNoFusoDaOficina(dataInicio, '00:00', fusoHorario);
  instanteNoFusoDaOficina(dataFim, '00:00', fusoHorario);
  const hoje = dataEHorarioNoFusoDaOficina(agora, fusoHorario).data;
  const ultimoDia = somarDias(hoje, DIAS_MAXIMOS_A_FRENTE);
  if (dataInicio < hoje) {
    throw new ErroDeValidacao(`A data não pode estar no passado (hoje é ${hoje} na oficina)`);
  }
  if (dataFim < dataInicio) {
    throw new ErroDeValidacao('A data final não pode ser antes da data inicial');
  }
  if (dataFim > ultimoDia) {
    throw new ErroDeValidacao(`Só dá para consultar até ${DIAS_MAXIMOS_A_FRENTE} dias à frente (até ${ultimoDia})`);
  }
  if (somarDias(dataInicio, DIAS_MAXIMOS_POR_CONSULTA - 1) < dataFim) {
    throw new ErroDeValidacao(`Consulte no máximo ${DIAS_MAXIMOS_POR_CONSULTA} dias por vez`);
  }
  return { dataInicio, dataFim };
}

/**
 * Serializa as criações de agendamento da oficina até o fim da transação: duas criações
 * nunca conferem a mesma vaga ao mesmo tempo. Chave por oficina, como a trava da #18 por conversa.
 */
export async function travarAgendaDaOficina(conexao: ConexaoDoBanco, oficinaId: string): Promise<void> {
  await conexao.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`agenda:${oficinaId}`]);
}

/**
 * Cria o agendamento com status 'agendado', numa transação com a agenda da oficina travada:
 * confere que cliente, serviço (ativo) e veículo (se houver) são da oficina, calcula o fim
 * (inicio + a duração do serviço) e revalida o horário com intervaloEstaDisponivel, com a
 * agenda relida dentro da transação. Lança ErroDeValidacao para dados inválidos ou de outra
 * oficina, e ErroDeConflito ("Esse horário não está mais disponível") se o horário não cabe.
 */
export async function criarAgendamento(
  pool: PoolDeConexoes,
  oficinaId: string,
  dados: DadosDoNovoAgendamento,
): Promise<AgendamentoCriado> {
  return executarEmTransacao(pool, (conexao) => criarAgendamentoNaTransacao(conexao, oficinaId, dados));
}

/**
 * criarAgendamento dentro de uma transação já aberta (o painel cria o cliente novo na mesma
 * transação, #31): trava a agenda até o fim dela. A trava é da transação, então pode ser pedida de novo.
 */
export async function criarAgendamentoNaTransacao(
  conexao: ConexaoDoBanco,
  oficinaId: string,
  dados: DadosDoNovoAgendamento,
): Promise<AgendamentoCriado> {
  if (!(dados.inicio instanceof Date) || Number.isNaN(dados.inicio.getTime())) {
    throw new ErroDeValidacao('Início do agendamento inválido');
  }
  if (!(ORIGENS_DE_AGENDAMENTO as readonly string[]).includes(dados.origem)) {
    throw new ErroDeValidacao(`Origem inválida: use ${ORIGENS_DE_AGENDAMENTO.join(' ou ')}`);
  }
  const descricaoProblema = dados.descricaoProblema?.trim() || null;
  const veiculoId = dados.veiculoId ?? null;
  const agora = dados.agora ?? new Date();

  await travarAgendaDaOficina(conexao, oficinaId);
  if (!(await clienteEhDaOficina(conexao, oficinaId, dados.clienteId))) {
    throw new ErroDeValidacao('Cliente não encontrado');
  }
  const duracaoMinutos = await buscarDuracaoDoServicoAtivo(conexao, oficinaId, dados.servicoId);
  if (duracaoMinutos === null) {
    throw new ErroDeValidacao('Serviço não encontrado ou inativo');
  }
  if (veiculoId !== null && !(await veiculoEhDaOficina(conexao, oficinaId, veiculoId))) {
    throw new ErroDeValidacao('Veículo não encontrado');
  }
  const oficina = await buscarFusoECapacidade(conexao, oficinaId);
  if (oficina === null) {
    throw new ErroDeValidacao('Oficina não encontrada');
  }
  const inicio = dados.inicio;
  const fim = new Date(inicio.getTime() + duracaoMinutos * 60 * 1000);
  // Bloqueios e agendamentos que se cruzam com [inicio, fim): os outros não mudam a resposta.
  const agenda = await carregarAgenda(conexao, oficinaId, oficina, agora, inicio, fim);
  const motivo = motivoDaIndisponibilidade({
    ...agenda,
    inicio,
    fim,
    antecedenciaMinimaEmMinutos: dados.antecedenciaMinimaEmMinutos,
    ignorarCapacidade: dados.ignorarCapacidade,
  });
  if (motivo !== null) {
    throw new ErroDeConflito(dados.origem === 'painel' ? MENSAGENS_DA_INDISPONIBILIDADE[motivo] : MENSAGEM_HORARIO_INDISPONIVEL);
  }
  const resultado = await conexao.query<LinhaAgendamento>(
    `INSERT INTO agendamento (oficina_id, cliente_id, veiculo_id, servico_id, inicio, fim, status, origem, descricao_problema, mensagem_confirmacao_id)
     VALUES ($1, $2, $3, $4, $5, $6, 'agendado', $7, $8, $9)
     RETURNING id, cliente_id, veiculo_id, servico_id, inicio, fim, status, origem, descricao_problema, criado_em`,
    [oficinaId, dados.clienteId, veiculoId, dados.servicoId, inicio, fim, dados.origem, descricaoProblema, dados.mensagemConfirmacaoId ?? null],
  );
  return paraAgendamentoCriado(resultado.rows[0]!);
}

/** Duração do serviço ativo da oficina (ou a padrão); null se não existe, é de outra oficina ou está inativo. */
export async function buscarDuracaoDoServicoAtivo(executor: ExecutorDoBanco, oficinaId: string, servicoId: string): Promise<number | null> {
  if (typeof servicoId !== 'string' || !ehUuid(servicoId)) {
    return null;
  }
  const resultado = await executor.query<{ duracao_estimada_minutos: number | null }>(
    'SELECT duracao_estimada_minutos FROM servico WHERE id = $2 AND oficina_id = $1 AND ativo',
    [oficinaId, servicoId],
  );
  const servico = resultado.rows[0];
  return servico ? (servico.duracao_estimada_minutos ?? DURACAO_PADRAO_EM_MINUTOS) : null;
}

export async function buscarFusoECapacidade(executor: ExecutorDoBanco, oficinaId: string): Promise<{ fusoHorario: string; capacidade: number } | null> {
  const resultado = await executor.query<{ fuso_horario: string; capacidade_atendimentos_simultaneos: number }>(
    'SELECT fuso_horario, capacidade_atendimentos_simultaneos FROM oficina WHERE id = $1',
    [oficinaId],
  );
  const oficina = resultado.rows[0];
  return oficina ? { fusoHorario: oficina.fuso_horario, capacidade: oficina.capacidade_atendimentos_simultaneos } : null;
}

/**
 * Semana, bloqueios e agendamentos que ocupam vaga e se cruzam com [inicioDoPeriodo, fimDoPeriodo).
 * agendamentoIgnoradoId: o agendamento que está sendo remarcado não conta contra si mesmo (#31).
 */
export async function carregarAgenda(
  executor: ExecutorDoBanco,
  oficinaId: string,
  oficina: { fusoHorario: string; capacidade: number },
  agora: Date,
  inicioDoPeriodo: Date,
  fimDoPeriodo: Date,
  agendamentoIgnoradoId: string | null = null,
): Promise<AgendaDaOficina> {
  const semana = await buscarHorariosDeFuncionamento(executor, oficinaId);
  const bloqueios = await listarBloqueiosNoPeriodo(executor, oficinaId, inicioDoPeriodo, fimDoPeriodo);
  const agendamentos = await executor.query<PeriodoOcupado>(
    `SELECT inicio, fim
       FROM agendamento
      WHERE oficina_id = $1
        AND status = ANY($2::status_agendamento[])
        AND inicio < $4
        AND fim > $3
        AND ($5::uuid IS NULL OR id <> $5)`,
    [oficinaId, STATUS_QUE_OCUPAM_VAGA, inicioDoPeriodo, fimDoPeriodo, agendamentoIgnoradoId],
  );
  return {
    agora,
    fusoHorario: oficina.fusoHorario,
    semana,
    bloqueios: bloqueios.map((bloqueio) => ({ inicio: bloqueio.inicio, fim: bloqueio.fim })),
    agendamentosQueOcupamVaga: agendamentos.rows,
    capacidade: oficina.capacidade,
  };
}

async function clienteEhDaOficina(executor: ExecutorDoBanco, oficinaId: string, clienteId: string): Promise<boolean> {
  if (typeof clienteId !== 'string' || !ehUuid(clienteId)) {
    return false;
  }
  const resultado = await executor.query('SELECT 1 FROM cliente WHERE id = $2 AND oficina_id = $1', [oficinaId, clienteId]);
  return resultado.rowCount === 1;
}

export async function veiculoEhDaOficina(executor: ExecutorDoBanco, oficinaId: string, veiculoId: string): Promise<boolean> {
  if (typeof veiculoId !== 'string' || !ehUuid(veiculoId)) {
    return false;
  }
  const resultado = await executor.query('SELECT 1 FROM veiculo WHERE id = $2 AND oficina_id = $1', [oficinaId, veiculoId]);
  return resultado.rowCount === 1;
}

function paraAgendamentoCriado(linha: LinhaAgendamento): AgendamentoCriado {
  return {
    id: linha.id,
    clienteId: linha.cliente_id,
    veiculoId: linha.veiculo_id,
    servicoId: linha.servico_id,
    inicio: linha.inicio,
    fim: linha.fim,
    status: linha.status,
    origem: linha.origem,
    descricaoProblema: linha.descricao_problema,
    criadoEm: linha.criado_em,
  };
}
