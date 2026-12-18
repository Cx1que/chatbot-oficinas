import type { PoolDeConexoes } from '@oficinabot/banco';
import { ErroDeValidacao } from '../erros.ts';

// Isolamento por oficina: toda função tem a assinatura (pool, oficinaId, ...) e filtra pelo oficinaId no SQL.
// Os campos de conexão com o WhatsApp não saem daqui.

export const NICHOS_DE_OFICINA = ['mecanica', 'borracharia'] as const;
export type NichoOficina = (typeof NICHOS_DE_OFICINA)[number];

/** Quantos carros a oficina atende ao mesmo tempo (issue #30). O banco garante só o mínimo. */
export const CAPACIDADE_MINIMA_DE_ATENDIMENTOS = 1;
export const CAPACIDADE_MAXIMA_DE_ATENDIMENTOS = 20;

/**
 * Quantas respostas o bot dá numa conversa antes de parar (issue #18); a última avisa que alguém
 * da oficina vai continuar. Padrão 30, de 5 a 100 (o banco também garante).
 */
export const LIMITE_MINIMO_DE_RESPOSTAS_DO_BOT = 5;
export const LIMITE_MAXIMO_DE_RESPOSTAS_DO_BOT = 100;

/**
 * Fusos IANA do Brasil (issue #89). O horário de funcionamento (TIME) é lido no fuso da
 * oficina; as conversões entre data + "HH:MM" e instante ficam em agenda/fuso-horario.ts.
 */
export const FUSOS_HORARIOS_DO_BRASIL = [
  'America/Noronha',
  'America/Belem',
  'America/Fortaleza',
  'America/Recife',
  'America/Araguaina',
  'America/Maceio',
  'America/Bahia',
  'America/Sao_Paulo',
  'America/Campo_Grande',
  'America/Cuiaba',
  'America/Santarem',
  'America/Porto_Velho',
  'America/Boa_Vista',
  'America/Manaus',
  'America/Eirunepe',
  'America/Rio_Branco',
] as const;
export type FusoHorarioDoBrasil = (typeof FUSOS_HORARIOS_DO_BRASIL)[number];
export const FUSO_HORARIO_PADRAO: FusoHorarioDoBrasil = 'America/Sao_Paulo';

/**
 * Mensagens padrão personalizáveis (issue #34): até 1024 caracteres, o limite do WhatsApp
 * para o corpo de uma mensagem com botões ou lista (emoji conta como um).
 */
export const TAMANHO_MAXIMO_DA_MENSAGEM_PADRAO = 1024;

export interface DadosDaOficina {
  id: string;
  nome: string;
  /** Uma oficina pode atuar em mais de um nicho (pelo menos um). */
  nichos: NichoOficina[];
  endereco: string | null;
  formasPagamento: string | null;
  capacidadeAtendimentosSimultaneos: number;
  /** Fuso IANA, ex.: "America/Sao_Paulo". */
  fusoHorario: string;
  /** false: o bot da oficina inteira está pausado (alterado só por alterarBotAtivo). */
  botAtivo: boolean;
  /** Mensagens padrão personalizadas; null = o bot usa o texto padrão do fluxo. */
  mensagemBoasVindas: string | null;
  mensagemForaDoHorario: string | null;
  mensagemAtendimentoHumano: string | null;
  /** false: fora do horário o bot responde como no horário, sem o aviso de fechado (#17). */
  avisoForaDoHorarioAtivo: boolean;
  /** Respostas do bot por conversa antes de passar para alguém da oficina (#18). */
  limiteRespostasBotPorConversa: number;
}

/** Campos que o dono pode editar. Ausente = não muda; null ou texto vazio = apaga (exceto nome e nichos). */
export interface AlteracoesDaOficina {
  nome?: string;
  nichos?: string[];
  endereco?: string | null;
  formasPagamento?: string | null;
  /** Inteiro de 1 a 20; null não é aceito (a capacidade não pode ser apagada). */
  capacidadeAtendimentosSimultaneos?: number;
  /** Um dos FUSOS_HORARIOS_DO_BRASIL; null não é aceito. */
  fusoHorario?: string;
  /** Até 1024 caracteres; null ou vazio volta ao texto padrão do fluxo. */
  mensagemBoasVindas?: string | null;
  mensagemForaDoHorario?: string | null;
  mensagemAtendimentoHumano?: string | null;
  /** Liga (true) ou desliga (false) o aviso de fora do horário (#17); null não é aceito. */
  avisoForaDoHorarioAtivo?: boolean;
  /** Inteiro de 5 a 100 (#18); null não é aceito. */
  limiteRespostasBotPorConversa?: number;
}

interface LinhaOficina {
  id: string;
  nome: string;
  nichos: NichoOficina[];
  endereco: string | null;
  formas_pagamento: string | null;
  capacidade_atendimentos_simultaneos: number;
  fuso_horario: string;
  bot_ativo: boolean;
  mensagem_boas_vindas: string | null;
  mensagem_fora_do_horario: string | null;
  mensagem_atendimento_humano: string | null;
  aviso_fora_do_horario_ativo: boolean;
  limite_respostas_bot_por_conversa: number;
}

// nichos::text[]: o driver pg não converte arrays de enum (viriam como o texto "{mecanica}").
const COLUNAS_PUBLICAS =
  'id, nome, nichos::text[] AS nichos, endereco, formas_pagamento, capacidade_atendimentos_simultaneos, fuso_horario, bot_ativo, ' +
  'mensagem_boas_vindas, mensagem_fora_do_horario, mensagem_atendimento_humano, aviso_fora_do_horario_ativo, ' +
  'limite_respostas_bot_por_conversa';

export async function buscarDadosDaOficina(pool: PoolDeConexoes, oficinaId: string): Promise<DadosDaOficina | null> {
  const resultado = await pool.query<LinhaOficina>(`SELECT ${COLUNAS_PUBLICAS} FROM oficina WHERE id = $1`, [oficinaId]);
  return resultado.rows[0] ? paraDadosDaOficina(resultado.rows[0]) : null;
}

/** Lista com 1 ou mais nichos válidos, sem repetição. Lança ErroDeValidacao. */
export function validarNichos(nichos: string[]): NichoOficina[] {
  if (nichos.length === 0) {
    throw new ErroDeValidacao('Informe pelo menos um nicho');
  }
  const nichoInvalido = nichos.find((nicho) => !(NICHOS_DE_OFICINA as readonly string[]).includes(nicho));
  if (nichoInvalido !== undefined) {
    throw new ErroDeValidacao(`Nicho inválido: "${nichoInvalido}". Use ${NICHOS_DE_OFICINA.join(' ou ')}`);
  }
  if (new Set(nichos).size !== nichos.length) {
    throw new ErroDeValidacao('Os nichos não podem se repetir');
  }
  return nichos as NichoOficina[];
}

/** Inteiro de 1 a 20 (null, texto e fração são recusados). Lança ErroDeValidacao. */
export function validarCapacidadeDeAtendimentos(capacidade: unknown): number {
  if (
    typeof capacidade !== 'number' ||
    !Number.isInteger(capacidade) ||
    capacidade < CAPACIDADE_MINIMA_DE_ATENDIMENTOS ||
    capacidade > CAPACIDADE_MAXIMA_DE_ATENDIMENTOS
  ) {
    throw new ErroDeValidacao(
      `A capacidade precisa ser um inteiro de ${CAPACIDADE_MINIMA_DE_ATENDIMENTOS} a ${CAPACIDADE_MAXIMA_DE_ATENDIMENTOS} (quantos carros a oficina atende ao mesmo tempo)`,
    );
  }
  return capacidade;
}

/** Inteiro de 5 a 100 (null, texto e fração são recusados). Lança ErroDeValidacao. */
export function validarLimiteDeRespostasDoBot(limite: unknown): number {
  if (
    typeof limite !== 'number' ||
    !Number.isInteger(limite) ||
    limite < LIMITE_MINIMO_DE_RESPOSTAS_DO_BOT ||
    limite > LIMITE_MAXIMO_DE_RESPOSTAS_DO_BOT
  ) {
    throw new ErroDeValidacao(
      `O limite de respostas do bot por conversa precisa ser um inteiro de ${LIMITE_MINIMO_DE_RESPOSTAS_DO_BOT} a ${LIMITE_MAXIMO_DE_RESPOSTAS_DO_BOT}`,
    );
  }
  return limite;
}

/** Um dos fusos IANA do Brasil, escrito exatamente como na lista. Lança ErroDeValidacao. */
export function validarFusoHorario(fusoHorario: unknown): FusoHorarioDoBrasil {
  if (typeof fusoHorario !== 'string' || !(FUSOS_HORARIOS_DO_BRASIL as readonly string[]).includes(fusoHorario)) {
    throw new ErroDeValidacao('Fuso horário inválido: use um fuso do Brasil, ex.: America/Sao_Paulo ou America/Manaus');
  }
  return fusoHorario as FusoHorarioDoBrasil;
}

/**
 * Mensagem padrão personalizada: texto com trim, até 1024 caracteres (emoji conta como um).
 * null ou vazio devolve null (volta ao texto padrão do fluxo). nomeDaMensagem entra no erro,
 * ex.: "A mensagem de boas-vindas pode ter no máximo 1024 caracteres".
 */
export function validarMensagemPadrao(nomeDaMensagem: string, mensagem: unknown): string | null {
  if (mensagem === null) {
    return null;
  }
  if (typeof mensagem !== 'string') {
    throw new ErroDeValidacao(`A ${nomeDaMensagem} precisa ser um texto (ou null para usar o texto padrão)`);
  }
  const mensagemSemEspacos = mensagem.trim();
  if ([...mensagemSemEspacos].length > TAMANHO_MAXIMO_DA_MENSAGEM_PADRAO) {
    throw new ErroDeValidacao(`A ${nomeDaMensagem} pode ter no máximo ${TAMANHO_MAXIMO_DA_MENSAGEM_PADRAO} caracteres`);
  }
  return mensagemSemEspacos || null;
}

/**
 * Altera nome, nichos, endereço, formas de pagamento, capacidade de atendimentos
 * simultâneos, fuso horário, mensagens padrão, o aviso de fora do horário e o limite de
 * respostas do bot por conversa. Devolve os dados atualizados, ou null se a oficina não existe.
 * Lança ErroDeValidacao se o nome ficar vazio, os nichos forem inválidos, a capacidade estiver
 * fora de 1 a 20, o fuso não for do Brasil, uma mensagem passar de 1024 caracteres, o aviso não
 * for true ou false ou o limite estiver fora de 5 a 100. O bot é pausado só por alterarBotAtivo.
 */
export async function atualizarDadosDaOficina(
  pool: PoolDeConexoes,
  oficinaId: string,
  alteracoes: AlteracoesDaOficina,
): Promise<DadosDaOficina | null> {
  const nome = alteracoes.nome?.trim();
  if (alteracoes.nome !== undefined && !nome) {
    throw new ErroDeValidacao('O nome da oficina não pode ficar vazio');
  }
  const nichos = alteracoes.nichos !== undefined ? validarNichos(alteracoes.nichos) : null;
  const capacidade =
    alteracoes.capacidadeAtendimentosSimultaneos !== undefined
      ? validarCapacidadeDeAtendimentos(alteracoes.capacidadeAtendimentosSimultaneos)
      : null;
  const fusoHorario = alteracoes.fusoHorario !== undefined ? validarFusoHorario(alteracoes.fusoHorario) : null;
  const mensagemBoasVindas =
    alteracoes.mensagemBoasVindas !== undefined ? validarMensagemPadrao('mensagem de boas-vindas', alteracoes.mensagemBoasVindas) : null;
  const mensagemForaDoHorario =
    alteracoes.mensagemForaDoHorario !== undefined
      ? validarMensagemPadrao('mensagem de fora do horário', alteracoes.mensagemForaDoHorario)
      : null;
  const mensagemAtendimentoHumano =
    alteracoes.mensagemAtendimentoHumano !== undefined
      ? validarMensagemPadrao('mensagem de atendimento humano', alteracoes.mensagemAtendimentoHumano)
      : null;
  if (alteracoes.avisoForaDoHorarioAtivo !== undefined && typeof alteracoes.avisoForaDoHorarioAtivo !== 'boolean') {
    throw new ErroDeValidacao('avisoForaDoHorarioAtivo precisa ser true ou false');
  }
  const limiteRespostasBot =
    alteracoes.limiteRespostasBotPorConversa !== undefined
      ? validarLimiteDeRespostasDoBot(alteracoes.limiteRespostasBotPorConversa)
      : null;

  // Cada coluna só muda se o campo veio: $n::boolean diz se veio, o valor vem em seguida.
  const resultado = await pool.query<LinhaOficina>(
    `UPDATE oficina
     SET nome             = CASE WHEN $2::boolean THEN $3 ELSE nome END,
         endereco         = CASE WHEN $4::boolean THEN $5 ELSE endereco END,
         formas_pagamento = CASE WHEN $6::boolean THEN $7 ELSE formas_pagamento END,
         nichos           = CASE WHEN $8::boolean THEN $9::nicho_oficina[] ELSE nichos END,
         capacidade_atendimentos_simultaneos =
                            CASE WHEN $10::boolean THEN $11::integer ELSE capacidade_atendimentos_simultaneos END,
         fuso_horario     = CASE WHEN $12::boolean THEN $13 ELSE fuso_horario END,
         mensagem_boas_vindas =
                            CASE WHEN $14::boolean THEN $15 ELSE mensagem_boas_vindas END,
         mensagem_fora_do_horario =
                            CASE WHEN $16::boolean THEN $17 ELSE mensagem_fora_do_horario END,
         mensagem_atendimento_humano =
                            CASE WHEN $18::boolean THEN $19 ELSE mensagem_atendimento_humano END,
         aviso_fora_do_horario_ativo =
                            CASE WHEN $20::boolean THEN $21::boolean ELSE aviso_fora_do_horario_ativo END,
         limite_respostas_bot_por_conversa =
                            CASE WHEN $22::boolean THEN $23::integer ELSE limite_respostas_bot_por_conversa END
     WHERE id = $1
     RETURNING ${COLUNAS_PUBLICAS}`,
    [
      oficinaId,
      alteracoes.nome !== undefined,
      nome ?? null,
      alteracoes.endereco !== undefined,
      textoOuNulo(alteracoes.endereco),
      alteracoes.formasPagamento !== undefined,
      textoOuNulo(alteracoes.formasPagamento),
      nichos !== null,
      nichos,
      capacidade !== null,
      capacidade,
      fusoHorario !== null,
      fusoHorario,
      alteracoes.mensagemBoasVindas !== undefined,
      mensagemBoasVindas,
      alteracoes.mensagemForaDoHorario !== undefined,
      mensagemForaDoHorario,
      alteracoes.mensagemAtendimentoHumano !== undefined,
      mensagemAtendimentoHumano,
      alteracoes.avisoForaDoHorarioAtivo !== undefined,
      alteracoes.avisoForaDoHorarioAtivo ?? null,
      limiteRespostasBot !== null,
      limiteRespostasBot,
    ],
  );
  return resultado.rows[0] ? paraDadosDaOficina(resultado.rows[0]) : null;
}

/**
 * Pausa (false) ou reativa (true) o bot da oficina inteira. Com o bot pausado, as mensagens
 * continuam gravadas, mas o worker não responde. Devolve os dados atualizados, ou null se a
 * oficina não existe.
 */
export async function alterarBotAtivo(pool: PoolDeConexoes, oficinaId: string, botAtivo: boolean): Promise<DadosDaOficina | null> {
  if (typeof botAtivo !== 'boolean') {
    throw new ErroDeValidacao('botAtivo precisa ser true ou false');
  }
  const resultado = await pool.query<LinhaOficina>(
    `UPDATE oficina SET bot_ativo = $2 WHERE id = $1 RETURNING ${COLUNAS_PUBLICAS}`,
    [oficinaId, botAtivo],
  );
  return resultado.rows[0] ? paraDadosDaOficina(resultado.rows[0]) : null;
}

function textoOuNulo(valor: string | null | undefined): string | null {
  return valor?.trim() || null;
}

function paraDadosDaOficina(linha: LinhaOficina): DadosDaOficina {
  return {
    id: linha.id,
    nome: linha.nome,
    nichos: linha.nichos,
    endereco: linha.endereco,
    formasPagamento: linha.formas_pagamento,
    capacidadeAtendimentosSimultaneos: linha.capacidade_atendimentos_simultaneos,
    fusoHorario: linha.fuso_horario,
    botAtivo: linha.bot_ativo,
    mensagemBoasVindas: linha.mensagem_boas_vindas,
    mensagemForaDoHorario: linha.mensagem_fora_do_horario,
    mensagemAtendimentoHumano: linha.mensagem_atendimento_humano,
    avisoForaDoHorarioAtivo: linha.aviso_fora_do_horario_ativo,
    limiteRespostasBotPorConversa: linha.limite_respostas_bot_por_conversa,
  };
}
