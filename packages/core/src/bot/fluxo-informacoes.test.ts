import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { LIMITES_DO_WHATSAPP, montarCorpoDeBotoes, type ConteudoDaMensagem } from '@oficinabot/whatsapp';
import { instanteNoFusoDaOficina } from '../agenda/fuso-horario.ts';
import type { SemanaDeFuncionamento } from '../agenda/horarios-funcionamento.ts';
import {
  agruparHorarioDaSemana,
  descreverSituacaoDeHoje,
  ETAPA_INFORMACOES,
  montarInformacoesDaOficina,
  montarLinkDoMapa,
  TEXTO_SEM_INFORMACOES,
  type InformacoesDaOficina,
} from './fluxo-informacoes.ts';
import type { PeriodoBloqueado } from '../agenda/faixas-efetivas.ts';
import {
  ETAPA_MENU,
  IDS_DO_MENU,
  responderMensagemDoBot,
  type MensagemParaOBot,
  type OficinaParaOBot,
  type RespostaDoBot,
} from './responder-mensagem-do-bot.ts';

const SAO_PAULO = 'America/Sao_Paulo';
const MANAUS = 'America/Manaus';
// 2026-12-13 é domingo, 2026-12-14 é segunda e 2026-12-15 é terça.
const DOMINGO = '2026-12-13';
const SEGUNDA = '2026-12-14';
const TERCA = '2026-12-15';
const IDS = { agendar: 'menu:agendar', atendente: 'menu:atendente', menu: 'menu:inicio' };
const BOTOES = [
  { id: 'menu:agendar', titulo: 'Agendar' },
  { id: 'menu:atendente', titulo: 'Falar com atendente' },
  { id: 'menu:inicio', titulo: 'Menu' },
];

type FaixasPorDia = Partial<Record<number, [string, string][]>>;

/** Semana com os 7 dias; dia ausente = fechado. */
function semana(faixasPorDia: FaixasPorDia): SemanaDeFuncionamento {
  return {
    dias: [0, 1, 2, 3, 4, 5, 6].map((diaSemana) => ({
      diaSemana,
      faixas: (faixasPorDia[diaSemana] ?? []).map(([abertura, fechamento]) => ({ abertura, fechamento })),
    })),
  };
}

const MANHA_E_TARDE: [string, string][] = [
  ['08:00', '12:00'],
  ['13:00', '18:00'],
];
/** Segunda a sexta 08–12 e 13–18, sábado 08–12, domingo fechado. */
const SEMANA_COMUM = semana({ 1: MANHA_E_TARDE, 2: MANHA_E_TARDE, 3: MANHA_E_TARDE, 4: MANHA_E_TARDE, 5: MANHA_E_TARDE, 6: [['08:00', '12:00']] });

function em(data: string, horario: string, fusoHorario = SAO_PAULO): Date {
  return instanteNoFusoDaOficina(data, horario, fusoHorario);
}

function bloqueio(inicio: Date, fim: Date): PeriodoBloqueado {
  return { inicio, fim };
}

function hoje(agora: Date, bloqueiosDeHoje: PeriodoBloqueado[] = [], semanaDaOficina = SEMANA_COMUM, fusoHorario = SAO_PAULO): string | null {
  return descreverSituacaoDeHoje(agora, fusoHorario, semanaDaOficina, bloqueiosDeHoje);
}

function informacoes(alteracoes: Partial<InformacoesDaOficina> = {}): InformacoesDaOficina {
  return {
    endereco: 'Rua das Flores, 120 - Centro',
    formasPagamento: 'Dinheiro, Pix e cartão',
    fusoHorario: SAO_PAULO,
    semana: SEMANA_COMUM,
    bloqueiosDosProximosDias: [],
    ...alteracoes,
  };
}

function corpo(conteudo: ConteudoDaMensagem | null): string {
  assert.ok(conteudo !== null, 'esperava uma mensagem');
  return conteudo.tipo === 'texto' ? conteudo.texto : conteudo.corpo;
}

describe('bot: informações da oficina (#15)', () => {
  describe('horário da semana agrupado', () => {
    it('segunda a sexta iguais, sábado e domingo fechado', () => {
      assert.deepEqual(agruparHorarioDaSemana(SEMANA_COMUM), [
        'Segunda a sexta: 08:00–12:00 e 13:00–18:00',
        'Sábado: 08:00–12:00',
        'Domingo: fechado',
      ]);
    });

    it('todos os dias iguais: "Segunda a domingo"', () => {
      const todosOsDias = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((dia) => [dia, [['08:00', '18:00']]])) as FaixasPorDia;
      assert.deepEqual(agruparHorarioDaSemana(semana(todosOsDias)), ['Segunda a domingo: 08:00–18:00']);
    });

    it('dias iguais não seguidos não se juntam', () => {
      assert.deepEqual(agruparHorarioDaSemana(semana({ 1: [['08:00', '12:00']], 2: [['09:00', '17:00']], 3: [['08:00', '12:00']] })), [
        'Segunda: 08:00–12:00',
        'Terça: 09:00–17:00',
        'Quarta: 08:00–12:00',
        'Quinta a domingo: fechado',
      ]);
    });

    it('3 faixas: vírgula e "e"', () => {
      const tresFaixas: [string, string][] = [
        ['08:00', '10:00'],
        ['11:00', '12:00'],
        ['13:00', '18:00'],
      ];
      assert.deepEqual(agruparHorarioDaSemana(semana({ 1: tresFaixas }))[0], 'Segunda: 08:00–10:00, 11:00–12:00 e 13:00–18:00');
    });

    it('só um dia aberto', () => {
      assert.deepEqual(agruparHorarioDaSemana(semana({ 6: [['08:00', '12:00']] })), ['Segunda a sexta: fechado', 'Sábado: 08:00–12:00', 'Domingo: fechado']);
    });

    it('semana vazia: nenhuma linha', () => {
      assert.deepEqual(agruparHorarioDaSemana(semana({})), []);
      assert.deepEqual(agruparHorarioDaSemana({ dias: [] }), []);
    });
  });

  describe('situação de hoje', () => {
    it('antes de abrir, na manhã, no almoço, na tarde e depois de fechar', () => {
      assert.equal(hoje(em(SEGUNDA, '07:00')), '🕐 *Hoje (segunda)*: fechado agora, abre às 08:00');
      assert.equal(hoje(em(SEGUNDA, '09:00')), '🕐 *Hoje (segunda)*: aberto agora, até 12:00');
      assert.equal(hoje(em(SEGUNDA, '12:30')), '🕐 *Hoje (segunda)*: fechado agora, abre às 13:00');
      assert.equal(hoje(em(SEGUNDA, '15:00')), '🕐 *Hoje (segunda)*: aberto agora, até 18:00');
      assert.equal(hoje(em(SEGUNDA, '19:00')), '🕐 *Hoje (segunda)*: já fechamos por hoje');
    });

    it('nos limites: abertura conta como aberto, fechamento como fechado', () => {
      assert.equal(hoje(em(SEGUNDA, '08:00')), '🕐 *Hoje (segunda)*: aberto agora, até 12:00');
      assert.equal(hoje(em(SEGUNDA, '18:00')), '🕐 *Hoje (segunda)*: já fechamos por hoje');
    });

    it('dia fechado: "fechado hoje"', () => {
      assert.equal(hoje(em(DOMINGO, '10:00')), '🕐 *Hoje (domingo)*: fechado hoje');
    });

    it('bloqueio do dia inteiro: "fechado hoje"', () => {
      assert.equal(hoje(em(SEGUNDA, '10:00'), [bloqueio(em(SEGUNDA, '00:00'), em(TERCA, '00:00'))]), '🕐 *Hoje (segunda)*: fechado hoje');
    });

    it('bloqueio a partir das 15:00: aberto até 15:00 e, depois, já fechamos', () => {
      const aPartirDas15 = [bloqueio(em(SEGUNDA, '15:00'), em(TERCA, '00:00'))];
      assert.equal(hoje(em(SEGUNDA, '14:00'), aPartirDas15), '🕐 *Hoje (segunda)*: aberto agora, até 15:00');
      assert.equal(hoje(em(SEGUNDA, '16:00'), aPartirDas15), '🕐 *Hoje (segunda)*: já fechamos por hoje');
      assert.equal(hoje(em(SEGUNDA, '12:30'), aPartirDas15), '🕐 *Hoje (segunda)*: fechado agora, abre às 13:00');
    });

    it('bloqueio no meio de uma faixa (09:00–11:00): às 09:30 abre às 11:00; às 08:30 aberto até 09:00', () => {
      const noMeio = [bloqueio(em(SEGUNDA, '09:00'), em(SEGUNDA, '11:00'))];
      assert.equal(hoje(em(SEGUNDA, '09:30'), noMeio), '🕐 *Hoje (segunda)*: fechado agora, abre às 11:00');
      assert.equal(hoje(em(SEGUNDA, '08:30'), noMeio), '🕐 *Hoje (segunda)*: aberto agora, até 09:00');
      assert.equal(hoje(em(SEGUNDA, '11:30'), noMeio), '🕐 *Hoje (segunda)*: aberto agora, até 12:00');
    });

    it('bloqueio que começa ontem e termina hoje às 10:00', () => {
      const desdeOntem = [bloqueio(em(DOMINGO, '10:00'), em(SEGUNDA, '10:00'))];
      assert.equal(hoje(em(SEGUNDA, '08:30'), desdeOntem), '🕐 *Hoje (segunda)*: fechado agora, abre às 10:00');
      assert.equal(hoje(em(SEGUNDA, '10:30'), desdeOntem), '🕐 *Hoje (segunda)*: aberto agora, até 12:00');
    });

    it('fuso America/Manaus: o "hoje" e os horários seguem o fuso da oficina, não UTC', () => {
      const agora = new Date('2026-12-14T12:30:00Z'); // 09:30 em São Paulo, 08:30 em Manaus
      const semanaDasNove = semana({ 1: [['09:00', '18:00']] });
      assert.equal(hoje(agora, [], semanaDasNove, MANAUS), '🕐 *Hoje (segunda)*: fechado agora, abre às 09:00');
      assert.equal(hoje(agora, [], semanaDasNove, SAO_PAULO), '🕐 *Hoje (segunda)*: aberto agora, até 18:00');
    });

    it('virada do dia: 23:30 de segunda (já terça em UTC) ainda é segunda', () => {
      const agora = em(SEGUNDA, '23:30');
      assert.equal(agora.toISOString(), '2026-12-15T02:30:00.000Z');
      assert.equal(hoje(agora, [], semana({ 1: [['08:00', '18:00']] })), '🕐 *Hoje (segunda)*: já fechamos por hoje');
    });

    it('semana sem nenhuma faixa: a linha de hoje não aparece', () => {
      assert.equal(hoje(em(SEGUNDA, '10:00'), [], semana({})), null);
    });
  });

  describe('mensagem', () => {
    it('completa: endereço com mapa, hoje, horário da semana e formas de pagamento, com os botões', () => {
      const conteudo = montarInformacoesDaOficina(informacoes(), em(SEGUNDA, '09:00'), IDS);
      assert.deepEqual(conteudo, {
        tipo: 'botoes',
        corpo: [
          '📍 *Endereço*',
          'Rua das Flores, 120 - Centro',
          'Ver no mapa: https://www.google.com/maps/search/?api=1&query=Rua%20das%20Flores%2C%20120%20-%20Centro',
          '',
          '🕐 *Hoje (segunda)*: aberto agora, até 12:00',
          '',
          '*Horário de funcionamento*',
          'Segunda a sexta: 08:00–12:00 e 13:00–18:00',
          'Sábado: 08:00–12:00',
          'Domingo: fechado',
          '',
          '💳 *Formas de pagamento*',
          'Dinheiro, Pix e cartão',
        ].join('\n'),
        botoes: BOTOES,
      });
      assert.doesNotThrow(() => montarCorpoDeBotoes('5511999998888', conteudo as Extract<ConteudoDaMensagem, { tipo: 'botoes' }>));
    });

    it('sem endereço, sem formas de pagamento ou sem horário: a seção some', () => {
      const semEndereco = corpo(montarInformacoesDaOficina(informacoes({ endereco: null }), em(SEGUNDA, '09:00'), IDS));
      assert.ok(semEndereco.startsWith('🕐 *Hoje (segunda)*'));
      assert.ok(!semEndereco.includes('Endereço') && !semEndereco.includes('mapa'));

      const semFormas = corpo(montarInformacoesDaOficina(informacoes({ formasPagamento: '   ' }), em(SEGUNDA, '09:00'), IDS));
      assert.ok(semFormas.endsWith('Domingo: fechado'));

      const semHorario = corpo(montarInformacoesDaOficina(informacoes({ semana: semana({}) }), em(SEGUNDA, '09:00'), IDS));
      assert.ok(!semHorario.includes('Hoje') && !semHorario.includes('Horário'));
      assert.equal(semHorario.split('\n\n').length, 2);
    });

    it('endereço e formas de pagamento com trim', () => {
      const texto = corpo(montarInformacoesDaOficina(informacoes({ endereco: '  Rua A, 1  ', formasPagamento: ' Pix \n', semana: semana({}) }), em(SEGUNDA, '09:00'), IDS));
      assert.equal(texto, '📍 *Endereço*\nRua A, 1\nVer no mapa: https://www.google.com/maps/search/?api=1&query=Rua%20A%2C%201\n\n💳 *Formas de pagamento*\nPix');
    });

    it('nada cadastrado: null', () => {
      assert.equal(montarInformacoesDaOficina(informacoes({ endereco: null, formasPagamento: null, semana: semana({}) }), em(SEGUNDA, '09:00'), IDS), null);
    });

    it('link do mapa codificado (acentos, vírgulas e "#")', () => {
      assert.equal(
        montarLinkDoMapa('Rua São João, 120 #3 - Centro'),
        'https://www.google.com/maps/search/?api=1&query=Rua%20S%C3%A3o%20Jo%C3%A3o%2C%20120%20%233%20-%20Centro',
      );
    });

    it('o motivo do bloqueio nunca aparece', () => {
      const bloqueioComMotivo = { ...bloqueio(em(SEGUNDA, '00:00'), em(TERCA, '00:00')), motivo: 'Enterro do sócio' } as PeriodoBloqueado;
      const texto = corpo(montarInformacoesDaOficina(informacoes({ bloqueiosDosProximosDias: [bloqueioComMotivo] }), em(SEGUNDA, '09:00'), IDS));
      assert.ok(texto.includes('🕐 *Hoje (segunda)*: fechado hoje'));
      assert.ok(!texto.includes('Enterro'));
    });

    it('corpo acima de 1024 caracteres vira mensagem de texto, sem botões', () => {
      const conteudo = montarInformacoesDaOficina(informacoes({ endereco: `Rua ${'Comprida'.repeat(80)}` }), em(SEGUNDA, '09:00'), IDS);
      assert.equal(conteudo?.tipo, 'texto');
      assert.ok([...corpo(conteudo)].length > LIMITES_DO_WHATSAPP.corpoComBotoes);
      assert.ok([...corpo(conteudo)].length <= LIMITES_DO_WHATSAPP.texto);
    });

    it('acima de 4096 caracteres: endereço e formas de pagamento cortados com "…" para caber', () => {
      const conteudo = montarInformacoesDaOficina(
        informacoes({ endereco: `Rua ${'Comprida '.repeat(300)}`, formasPagamento: `Pix ${'e cartão '.repeat(500)}` }),
        em(SEGUNDA, '09:00'),
        IDS,
      );
      const texto = corpo(conteudo);
      assert.equal(conteudo?.tipo, 'texto');
      assert.ok([...texto].length <= LIMITES_DO_WHATSAPP.texto, `${[...texto].length} caracteres`);
      assert.ok(texto.includes('…'));
      assert.ok(texto.includes('*Horário de funcionamento*') && texto.includes('🕐 *Hoje (segunda)*'), 'o horário não é cortado');
    });
  });

  describe('no bot', () => {
    const RECEBIDA_EM = em(SEGUNDA, '09:00');

    function oficinaComInformacoes(informacoesDaOficina: InformacoesDaOficina): OficinaParaOBot {
      return {
        nome: 'Oficina do Zé',
        mensagemBoasVindas: null,
        mensagemForaDoHorario: null,
        avisoForaDoHorarioAtivo: true,
        temPneusCadastrados: false,
        servicosAtivos: [],
        pneusDaMedidaPedida: null,
        agendamento: null,
        informacoes: informacoesDaOficina,
      };
    }

    function responder(mensagem: Omit<MensagemParaOBot, 'recebidaEm'>, informacoesDaOficina = informacoes(), etapaAtual: string | null = ETAPA_MENU): RespostaDoBot {
      return responderMensagemDoBot({
        mensagem: { ...mensagem, recebidaEm: RECEBIDA_EM },
        conversa: { etapaAtual, contextoEtapa: {}, mensagemAnteriorDoClienteEm: null, avisoForaDoHorarioEm: null },
        oficina: oficinaComInformacoes(informacoesDaOficina),
      });
    }

    it('menu:informacoes, palavras-chave e lista antiga em outra etapa abrem as informações', () => {
      const esperado = montarInformacoesDaOficina(informacoes(), RECEBIDA_EM, IDS);
      const mensagens = [
        { tipo: 'interactive', conteudoTexto: 'Endereço e horário', idDaOpcaoEscolhida: IDS_DO_MENU.informacoes },
        { tipo: 'text', conteudoTexto: 'qual o endereço?', idDaOpcaoEscolhida: null },
        { tipo: 'text', conteudoTexto: 'que horas fecha?', idDaOpcaoEscolhida: null },
        { tipo: 'text', conteudoTexto: 'aceita pix?', idDaOpcaoEscolhida: null },
      ];
      for (const mensagem of mensagens) {
        const resposta = responder(mensagem);
        assert.deepEqual(resposta.conteudo, esperado, mensagem.conteudoTexto);
        assert.equal(resposta.novaEtapa, ETAPA_INFORMACOES);
        assert.deepEqual(resposta.novoContexto, {});
      }
      const listaAntiga = responder(mensagens[0]!, informacoes(), 'aguardando_medida_do_pneu');
      assert.deepEqual(listaAntiga.conteudo, esperado);
    });

    it('nada cadastrado: aviso com o menu', () => {
      const resposta = responder(
        { tipo: 'interactive', conteudoTexto: 'Endereço e horário', idDaOpcaoEscolhida: IDS_DO_MENU.informacoes },
        informacoes({ endereco: null, formasPagamento: null, semana: semana({}) }),
      );
      assert.equal(resposta.conteudo.tipo, 'lista');
      assert.equal(corpo(resposta.conteudo), 'Ainda não temos essas informações por aqui. Fale com um atendente:');
      assert.equal(corpo(resposta.conteudo), TEXTO_SEM_INFORMACOES);
      assert.equal(resposta.novaEtapa, ETAPA_MENU);
    });
  });
});
