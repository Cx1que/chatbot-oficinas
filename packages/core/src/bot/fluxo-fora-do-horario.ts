import { LIMITES_DO_WHATSAPP, type ConteudoDaMensagem } from '@oficinabot/whatsapp';
import { somarDias } from '../agenda/bloqueios.ts';
import { dataEHorarioNoFusoDaOficina } from '../agenda/fuso-horario.ts';
import { faixasEfetivasDoDia, type PeriodoBloqueado } from '../agenda/faixas-efetivas.ts';
import type { SemanaDeFuncionamento } from '../agenda/horarios-funcionamento.ts';
import { estaAbertaAgora, nomeCurtoDoDia, semanaTemAlgumaFaixa, type InformacoesDaOficina } from './fluxo-informacoes.ts';

// Resposta fora do horário de funcionamento (issue #17): peças puras usadas por
// responder-mensagem-do-bot.ts. Reaproveita as faixas efetivas da #15 (horário menos bloqueios).

/** O aviso é dado no máximo uma vez a cada 12h por conversa (conversa.aviso_fora_do_horario_em). */
export const INTERVALO_PARA_REPETIR_O_AVISO_FORA_DO_HORARIO_EM_HORAS = 12;
const INTERVALO_PARA_REPETIR_O_AVISO_EM_MILISSEGUNDOS = INTERVALO_PARA_REPETIR_O_AVISO_FORA_DO_HORARIO_EM_HORAS * 60 * 60 * 1000;

/** A próxima abertura é procurada de hoje até 14 dias à frente. */
export const DIAS_PARA_PROCURAR_A_PROXIMA_ABERTURA = 14;

/** Texto do aviso quando a oficina não personalizou o seu (oficina.mensagem_fora_do_horario). */
export function textoPadraoForaDoHorario(temPneusCadastrados: boolean): string {
  const consultas = temPneusCadastrados ? 'preços e pneus' : 'preços';
  return `🌙 No momento estamos fechados. Você pode consultar ${consultas} por aqui, e respondemos o restante assim que abrirmos.`;
}

/**
 * Fechada = agora não está em nenhuma faixa efetiva de hoje (horário do dia menos os
 * bloqueios), no fuso da oficina; o intervalo de almoço conta como fechado. Oficina sem
 * nenhum horário cadastrado na semana nunca está fechada.
 */
export function estaFechadaAgora(agora: Date, fusoHorario: string, semana: SemanaDeFuncionamento, bloqueios: PeriodoBloqueado[]): boolean {
  return semanaTemAlgumaFaixa(semana) && !estaAbertaAgora(agora, fusoHorario, semana, bloqueios);
}

export interface ProximaAbertura {
  /** "AAAA-MM-DD" no fuso da oficina. */
  data: string;
  diaSemana: number;
  /** "HH:MM" no fuso da oficina. */
  horario: string;
  /** 0 = hoje, 1 = amanhã... */
  diasDepoisDeHoje: number;
}

/**
 * O primeiro início de faixa efetiva depois de agora, de hoje até 14 dias à frente, descontando
 * os bloqueios de cada dia (um bloqueio pode atravessar vários dias). null se não houver.
 */
export function encontrarProximaAbertura(
  agora: Date,
  fusoHorario: string,
  semana: SemanaDeFuncionamento,
  bloqueios: PeriodoBloqueado[],
): ProximaAbertura | null {
  const hoje = dataEHorarioNoFusoDaOficina(agora, fusoHorario).data;
  for (let diasDepoisDeHoje = 0; diasDepoisDeHoje <= DIAS_PARA_PROCURAR_A_PROXIMA_ABERTURA; diasDepoisDeHoje++) {
    const data = somarDias(hoje, diasDepoisDeHoje);
    const faixa = faixasEfetivasDoDia(data, fusoHorario, semana, bloqueios).find((faixaEfetiva) => faixaEfetiva.inicio > agora.getTime());
    if (faixa !== undefined) {
      const abertura = dataEHorarioNoFusoDaOficina(new Date(faixa.inicio), fusoHorario);
      return { data, diaSemana: abertura.diaSemana, horario: abertura.horario, diasDepoisDeHoje };
    }
  }
  return null;
}

/** "⏰ Abrimos hoje às 13:00.", "⏰ Abrimos amanhã (terça) às 08:00." ou "⏰ Abrimos na quinta (17/12) às 08:00.". */
export function descreverProximaAbertura(proximaAbertura: ProximaAbertura): string {
  const { data, diaSemana, horario, diasDepoisDeHoje } = proximaAbertura;
  const nomeDoDia = nomeCurtoDoDia(diaSemana).toLowerCase();
  if (diasDepoisDeHoje === 0) {
    return `⏰ Abrimos hoje às ${horario}.`;
  }
  if (diasDepoisDeHoje === 1) {
    return `⏰ Abrimos amanhã (${nomeDoDia}) às ${horario}.`;
  }
  const [, mes, dia] = data.split('-');
  // Sábado e domingo são masculinos ("no sábado"); os outros dias, femininos ("na quinta").
  const artigo = diaSemana === 0 || diaSemana === 6 ? 'no' : 'na';
  return `⏰ Abrimos ${artigo} ${nomeDoDia} (${dia}/${mes}) às ${horario}.`;
}

/**
 * O aviso completo se a oficina está fechada agora: o texto (personalizado ou padrão) e, na
 * linha de baixo, a próxima abertura (se houver em 14 dias). Aberta: null.
 */
export function montarAvisoForaDoHorario(
  agora: Date,
  informacoes: InformacoesDaOficina,
  mensagemForaDoHorario: string | null,
  temPneusCadastrados: boolean,
): string | null {
  const { fusoHorario, semana, bloqueiosDosProximosDias } = informacoes;
  if (!estaFechadaAgora(agora, fusoHorario, semana, bloqueiosDosProximosDias)) {
    return null;
  }
  const texto = mensagemForaDoHorario ?? textoPadraoForaDoHorario(temPneusCadastrados);
  const proximaAbertura = encontrarProximaAbertura(agora, fusoHorario, semana, bloqueiosDosProximosDias);
  return proximaAbertura === null ? texto : `${texto}\n${descreverProximaAbertura(proximaAbertura)}`;
}

/** O aviso pode ser dado: nunca foi dado nesta conversa ou foi há mais de 12h desta mensagem. */
export function podeDarOAvisoForaDoHorario(avisoForaDoHorarioEm: Date | null, agora: Date): boolean {
  return avisoForaDoHorarioEm === null || agora.getTime() - avisoForaDoHorarioEm.getTime() > INTERVALO_PARA_REPETIR_O_AVISO_EM_MILISSEGUNDOS;
}

function tamanho(texto: string): number {
  return [...texto].length;
}

/**
 * O aviso no começo do corpo (lista ou botões) ou do texto, separado por uma linha em branco.
 * null se assim a mensagem passar do limite do WhatsApp para o tipo dela.
 */
export function colocarAvisoNoComeco(conteudo: ConteudoDaMensagem, aviso: string): ConteudoDaMensagem | null {
  switch (conteudo.tipo) {
    case 'texto': {
      const texto = `${aviso}\n\n${conteudo.texto}`;
      return tamanho(texto) <= LIMITES_DO_WHATSAPP.texto ? { ...conteudo, texto } : null;
    }
    case 'botoes': {
      const corpo = `${aviso}\n\n${conteudo.corpo}`;
      return tamanho(corpo) <= LIMITES_DO_WHATSAPP.corpoComBotoes ? { ...conteudo, corpo } : null;
    }
    case 'lista': {
      const corpo = `${aviso}\n\n${conteudo.corpo}`;
      return tamanho(corpo) <= LIMITES_DO_WHATSAPP.corpoDaLista ? { ...conteudo, corpo } : null;
    }
  }
}
