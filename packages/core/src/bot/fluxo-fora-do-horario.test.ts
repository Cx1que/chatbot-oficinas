import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { LIMITES_DO_WHATSAPP, type ConteudoDaMensagem } from '@oficinabot/whatsapp';
import { instanteNoFusoDaOficina } from '../agenda/fuso-horario.ts';
import type { SemanaDeFuncionamento } from '../agenda/horarios-funcionamento.ts';
import {
  colocarAvisoNoComeco,
  descreverProximaAbertura,
  encontrarProximaAbertura,
  estaFechadaAgora,
  INTERVALO_PARA_REPETIR_O_AVISO_FORA_DO_HORARIO_EM_HORAS,
  montarAvisoForaDoHorario,
  textoPadraoForaDoHorario,
} from './fluxo-fora-do-horario.ts';
import type { PeriodoBloqueado } from '../agenda/faixas-efetivas.ts';
import { ETAPA_INFORMACOES, montarInformacoesDaOficina, type InformacoesDaOficina } from './fluxo-informacoes.ts';
import { TEXTO_DA_LISTA_DE_SERVICOS, type ServicoParaOBot } from './fluxo-precos.ts';
import {
  ETAPA_MENU,
  IDS_DO_MENU,
  mensagemDeBoasVindasPadrao,
  responderMensagemDoBot,
  TEXTO_NAO_ENTENDI,
  type ConversaParaOBot,
  type MensagemParaOBot,
  type OficinaParaOBot,
  type RespostaDoBot,
} from './responder-mensagem-do-bot.ts';

const SAO_PAULO = 'America/Sao_Paulo';
const MANAUS = 'America/Manaus';
// 2026-12-13 é domingo e 2026-12-14 é segunda; 2026-12-19 é sábado.
const DOMINGO = '2026-12-13';
const SEGUNDA = '2026-12-14';
const TERCA = '2026-12-15';
const SABADO = '2026-12-19';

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
const SEMANA_SEM_HORARIO = semana({});

function em(data: string, horario: string, fusoHorario = SAO_PAULO): Date {
  return instanteNoFusoDaOficina(data, horario, fusoHorario);
}

function bloqueio(inicio: Date, fim: Date): PeriodoBloqueado {
  return { inicio, fim };
}

function fechada(agora: Date, bloqueios: PeriodoBloqueado[] = [], semanaDaOficina = SEMANA_COMUM, fusoHorario = SAO_PAULO): boolean {
  return estaFechadaAgora(agora, fusoHorario, semanaDaOficina, bloqueios);
}

/** A linha "⏰ ..." da próxima abertura, ou null se não houver abertura em 14 dias. */
function proximaAbertura(agora: Date, bloqueios: PeriodoBloqueado[] = [], semanaDaOficina = SEMANA_COMUM): string | null {
  const abertura = encontrarProximaAbertura(agora, SAO_PAULO, semanaDaOficina, bloqueios);
  return abertura === null ? null : descreverProximaAbertura(abertura);
}

function informacoes(alteracoes: Partial<InformacoesDaOficina> = {}): InformacoesDaOficina {
  return {
    endereco: 'Rua das Flores, 120',
    formasPagamento: 'Pix',
    fusoHorario: SAO_PAULO,
    semana: SEMANA_COMUM,
    bloqueiosDosProximosDias: [],
    ...alteracoes,
  };
}

function corpo(conteudo: ConteudoDaMensagem): string {
  return conteudo.tipo === 'texto' ? conteudo.texto : conteudo.corpo;
}

describe('fora do horário (#17)', () => {
  describe('fechada agora', () => {
    it('antes de abrir, no almoço e depois de fechar: fechada; dentro das faixas: aberta', () => {
      assert.equal(fechada(em(SEGUNDA, '07:59')), true);
      assert.equal(fechada(em(SEGUNDA, '08:00')), false);
      assert.equal(fechada(em(SEGUNDA, '09:30')), false);
      assert.equal(fechada(em(SEGUNDA, '12:00')), true, 'o fechamento é exclusivo');
      assert.equal(fechada(em(SEGUNDA, '12:30')), true, 'o almoço conta como fechado');
      assert.equal(fechada(em(SEGUNDA, '15:00')), false);
      assert.equal(fechada(em(SEGUNDA, '18:30')), true);
    });

    it('dia sem horário e dia bloqueado inteiro: fechada', () => {
      assert.equal(fechada(em(DOMINGO, '10:00')), true);
      assert.equal(fechada(em(SEGUNDA, '10:00'), [bloqueio(em(SEGUNDA, '00:00'), em(TERCA, '00:00'))]), true);
    });

    it('bloqueio a partir das 15:00: aberta antes, fechada depois', () => {
      const aPartirDasQuinze = [bloqueio(em(SEGUNDA, '15:00'), em(TERCA, '00:00'))];
      assert.equal(fechada(em(SEGUNDA, '14:59'), aPartirDasQuinze), false);
      assert.equal(fechada(em(SEGUNDA, '15:00'), aPartirDasQuinze), true);
      assert.equal(fechada(em(SEGUNDA, '16:30'), aPartirDasQuinze), true);
    });

    it('oficina sem nenhum horário cadastrado nunca está fechada', () => {
      for (const agora of [em(SEGUNDA, '03:00'), em(SEGUNDA, '12:30'), em(DOMINGO, '10:00')]) {
        assert.equal(fechada(agora, [], SEMANA_SEM_HORARIO), false);
      }
      assert.equal(fechada(em(SEGUNDA, '10:00'), [bloqueio(em(SEGUNDA, '00:00'), em(TERCA, '00:00'))], SEMANA_SEM_HORARIO), false);
    });

    it('segue o fuso da oficina (America/Manaus), não o de São Paulo nem UTC', () => {
      // 11:30Z = 07:30 em Manaus (antes de abrir) e 08:30 em São Paulo (aberta).
      const agora = new Date('2026-12-14T11:30:00Z');
      assert.equal(fechada(agora, [], SEMANA_COMUM, MANAUS), true);
      assert.equal(fechada(agora, [], SEMANA_COMUM, SAO_PAULO), false);
      // 16:30Z = 12:30 em Manaus (almoço) e 13:30 em São Paulo; 22:30Z = 18:30 em Manaus (fechada).
      assert.equal(fechada(new Date('2026-12-14T16:30:00Z'), [], SEMANA_COMUM, MANAUS), true);
      assert.equal(fechada(new Date('2026-12-14T16:30:00Z'), [], SEMANA_COMUM, SAO_PAULO), false);
      assert.equal(fechada(new Date('2026-12-14T22:30:00Z'), [], SEMANA_COMUM, MANAUS), true);
    });
  });

  describe('próxima abertura', () => {
    it('hoje mais tarde', () => {
      assert.equal(proximaAbertura(em(SEGUNDA, '12:30')), '⏰ Abrimos hoje às 13:00.');
      assert.equal(proximaAbertura(em(SEGUNDA, '06:00')), '⏰ Abrimos hoje às 08:00.');
    });

    it('amanhã, com o dia da semana', () => {
      assert.equal(proximaAbertura(em(SEGUNDA, '18:30')), '⏰ Abrimos amanhã (terça) às 08:00.');
      assert.equal(proximaAbertura(em(SEGUNDA, '23:30')), '⏰ Abrimos amanhã (terça) às 08:00.', '23:30 ainda é segunda');
    });

    it('pulando o domingo: com a data', () => {
      assert.equal(proximaAbertura(em(SABADO, '13:00')), '⏰ Abrimos na segunda (21/12) às 08:00.');
    });

    it('pulando um feriado bloqueado', () => {
      const feriadoNaTerca = [bloqueio(em(TERCA, '00:00'), em('2026-12-16', '00:00'))];
      assert.equal(proximaAbertura(em(SEGUNDA, '18:30'), feriadoNaTerca), '⏰ Abrimos na quarta (16/12) às 08:00.');
    });

    it('férias de 10 dias: um bloqueio que atravessa vários dias', () => {
      const ferias = [bloqueio(em(TERCA, '00:00'), em('2026-12-25', '00:00'))];
      assert.equal(proximaAbertura(em(SEGUNDA, '18:30'), ferias), '⏰ Abrimos na sexta (25/12) às 08:00.');
    });

    it('sábado e domingo levam "no"', () => {
      const tercaASexta = [bloqueio(em(TERCA, '00:00'), em(SABADO, '00:00'))];
      assert.equal(proximaAbertura(em(SEGUNDA, '18:30'), tercaASexta), '⏰ Abrimos no sábado (19/12) às 08:00.');
      const soDomingo = semana({ 0: [['09:00', '12:00']] });
      assert.equal(proximaAbertura(em(SEGUNDA, '10:00'), [], soDomingo), '⏰ Abrimos no domingo (20/12) às 09:00.');
    });

    it('bloqueio que termina no meio da faixa: abre quando ele termina', () => {
      const ateAsDez = [bloqueio(em(SEGUNDA, '00:00'), em(SEGUNDA, '10:00'))];
      assert.equal(proximaAbertura(em(SEGUNDA, '07:00'), ateAsDez), '⏰ Abrimos hoje às 10:00.');
      assert.equal(proximaAbertura(em(SEGUNDA, '09:00'), ateAsDez), '⏰ Abrimos hoje às 10:00.');
    });

    it('procura até 14 dias à frente; nenhuma abertura nesse período: sem a linha', () => {
      // Aberta só às segundas e a de 21/12 bloqueada: da segunda 14/12 depois de fechar, a próxima é 28/12 (14 dias).
      const soSegunda = semana({ 1: [['08:00', '12:00']] });
      const segunda21 = [bloqueio(em('2026-12-21', '00:00'), em('2026-12-22', '00:00'))];
      assert.equal(proximaAbertura(em(SEGUNDA, '18:30'), segunda21, soSegunda), '⏰ Abrimos na segunda (28/12) às 08:00.');
      const ateDia28 = [bloqueio(em(TERCA, '00:00'), em('2026-12-29', '00:00'))];
      assert.equal(proximaAbertura(em(SEGUNDA, '18:30'), ateDia28, soSegunda), null);

      const fechadoUmMes = [bloqueio(em(SEGUNDA, '00:00'), em('2027-01-14', '00:00'))];
      const aviso = montarAvisoForaDoHorario(em(SEGUNDA, '10:00'), informacoes({ bloqueiosDosProximosDias: fechadoUmMes }), null, false);
      assert.equal(aviso, textoPadraoForaDoHorario(false));
      assert.ok(!aviso!.includes('⏰'));
    });
  });

  describe('aviso', () => {
    it('texto padrão, com e sem pneus', () => {
      assert.equal(
        textoPadraoForaDoHorario(false),
        '🌙 No momento estamos fechados. Você pode consultar preços por aqui, e respondemos o restante assim que abrirmos.',
      );
      assert.equal(
        textoPadraoForaDoHorario(true),
        '🌙 No momento estamos fechados. Você pode consultar preços e pneus por aqui, e respondemos o restante assim que abrirmos.',
      );
    });

    it('aviso completo: texto e, na linha de baixo, a próxima abertura; personalizado substitui o texto padrão', () => {
      assert.equal(
        montarAvisoForaDoHorario(em(SEGUNDA, '12:30'), informacoes(), null, true),
        `${textoPadraoForaDoHorario(true)}\n⏰ Abrimos hoje às 13:00.`,
      );
      assert.equal(
        montarAvisoForaDoHorario(em(SEGUNDA, '12:30'), informacoes(), 'Saímos para almoçar!', true),
        'Saímos para almoçar!\n⏰ Abrimos hoje às 13:00.',
      );
    });

    it('aberta ou sem horário cadastrado: sem aviso', () => {
      assert.equal(montarAvisoForaDoHorario(em(SEGUNDA, '09:00'), informacoes(), null, false), null);
      assert.equal(montarAvisoForaDoHorario(em(SEGUNDA, '22:00'), informacoes({ semana: SEMANA_SEM_HORARIO }), null, false), null);
    });

    it('no começo do corpo, separado por uma linha em branco; null se passar do limite do tipo', () => {
      const aviso = 'Fechados.';
      assert.deepEqual(colocarAvisoNoComeco({ tipo: 'texto', texto: 'Olá' }, aviso), { tipo: 'texto', texto: 'Fechados.\n\nOlá' });
      const botoes: ConteudoDaMensagem = { tipo: 'botoes', corpo: 'Olá', botoes: [{ id: 'menu:inicio', titulo: 'Menu' }] };
      assert.deepEqual(colocarAvisoNoComeco(botoes, aviso), { ...botoes, corpo: 'Fechados.\n\nOlá' });

      const avisoQueCabeJusto = 'a'.repeat(LIMITES_DO_WHATSAPP.corpoComBotoes - '\n\nOlá'.length);
      assert.equal(corpo(colocarAvisoNoComeco(botoes, avisoQueCabeJusto)!).length, LIMITES_DO_WHATSAPP.corpoComBotoes);
      assert.equal(colocarAvisoNoComeco(botoes, `${avisoQueCabeJusto}a`), null);
      const textoQuaseNoLimite = 'b'.repeat(LIMITES_DO_WHATSAPP.texto - 5);
      assert.equal(colocarAvisoNoComeco({ tipo: 'texto', texto: textoQuaseNoLimite }, aviso), null);
      const lista: ConteudoDaMensagem = { tipo: 'lista', corpo: textoQuaseNoLimite, textoDoBotao: 'Ver', secoes: [] };
      assert.equal(colocarAvisoNoComeco(lista, aviso), null);
    });
  });

  describe('no bot', () => {
    const FECHADA_EM = em(SEGUNDA, '18:30');
    const ABERTA_EM = em(SEGUNDA, '09:00');
    const AVISO_SEM_PNEUS = `${textoPadraoForaDoHorario(false)}\n⏰ Abrimos amanhã (terça) às 08:00.`;
    const AVISO_COM_PNEUS = `${textoPadraoForaDoHorario(true)}\n⏰ Abrimos amanhã (terça) às 08:00.`;
    const SERVICO: ServicoParaOBot = { id: 'servico-1', nome: 'Alinhamento', descricao: null, tipoPreco: 'fixo', precoCentavos: 8000, duracaoEstimadaMinutos: 30 };

    function oficina(alteracoes: Partial<OficinaParaOBot> = {}): OficinaParaOBot {
      return {
        nome: 'Oficina do Zé',
        mensagemBoasVindas: null,
        mensagemForaDoHorario: null,
        avisoForaDoHorarioAtivo: true,
        temPneusCadastrados: false,
        servicosAtivos: [SERVICO],
        pneusDaMedidaPedida: null,
        agendamento: null,
        informacoes: informacoes(),
        ...alteracoes,
      };
    }

    function conversa(alteracoes: Partial<ConversaParaOBot> = {}): ConversaParaOBot {
      return { etapaAtual: ETAPA_MENU, contextoEtapa: {}, mensagemAnteriorDoClienteEm: null, avisoForaDoHorarioEm: null, ...alteracoes };
    }

    function texto(conteudoTexto: string, recebidaEm = FECHADA_EM): MensagemParaOBot {
      return { tipo: 'text', conteudoTexto, idDaOpcaoEscolhida: null, recebidaEm };
    }

    function clique(idDaOpcaoEscolhida: string, recebidaEm = FECHADA_EM): MensagemParaOBot {
      return { tipo: 'interactive', conteudoTexto: 'opção', idDaOpcaoEscolhida, recebidaEm };
    }

    function responder(mensagem: MensagemParaOBot, oficinaDoTeste = oficina(), conversaDoTeste = conversa()): RespostaDoBot {
      return responderMensagemDoBot({ mensagem, conversa: conversaDoTeste, oficina: oficinaDoTeste });
    }

    /** A mesma resposta com a oficina sem horário cadastrado (nunca fechada): a resposta sem aviso. */
    function respostaSemAviso(mensagem: MensagemParaOBot, oficinaDoTeste = oficina(), conversaDoTeste = conversa()): RespostaDoBot {
      const semHorario = { ...oficinaDoTeste, informacoes: { ...oficinaDoTeste.informacoes, semana: SEMANA_SEM_HORARIO } };
      return responderMensagemDoBot({ mensagem, conversa: conversaDoTeste, oficina: semHorario });
    }

    it('fechada: o aviso entra no começo do menu (primeira mensagem), e a etapa continua a do fluxo', () => {
      const resposta = responder(texto('oi'), oficina(), conversa({ etapaAtual: null }));
      assert.equal(resposta.conteudo.tipo, 'lista');
      assert.equal(corpo(resposta.conteudo), `${AVISO_SEM_PNEUS}\n\n${mensagemDeBoasVindasPadrao('Oficina do Zé')}`);
      assert.equal(resposta.avisoForaDoHorarioDado, true);
      assert.equal(resposta.novaEtapa, ETAPA_MENU);
      // Fora o corpo, a mesma mensagem do fluxo.
      const semAviso = respostaSemAviso(texto('oi'), oficina(), conversa({ etapaAtual: null }));
      assert.deepEqual({ ...resposta.conteudo, corpo: '' }, { ...semAviso.conteudo, corpo: '' });
    });

    it('fechada: no começo da lista de preços, do resultado de pneus e do "não entendi"', () => {
      const listaDePrecos = responder(clique(IDS_DO_MENU.precos));
      assert.equal(listaDePrecos.conteudo.tipo, 'lista');
      assert.equal(corpo(listaDePrecos.conteudo), `${AVISO_SEM_PNEUS}\n\n${TEXTO_DA_LISTA_DE_SERVICOS}`);
      assert.equal(listaDePrecos.avisoForaDoHorarioDado, true);

      const comPneus = oficina({
        temPneusCadastrados: true,
        pneusDaMedidaPedida: { medida: { largura: 175, perfil: 65, aro: 14 }, pneus: [{ marca: 'Pirelli', precoCentavos: 35000, quantidade: 4 }] },
      });
      const resultadoDoPneu = responder(texto('175/65 R14'), comPneus);
      assert.equal(resultadoDoPneu.conteudo.tipo, 'botoes');
      assert.equal(corpo(resultadoDoPneu.conteudo), `${AVISO_COM_PNEUS}\n\n${corpo(respostaSemAviso(texto('175/65 R14'), comPneus).conteudo)}`);
      assert.equal(resultadoDoPneu.avisoForaDoHorarioDado, true);

      const naoEntendi = responder(texto('blablabla'));
      assert.equal(corpo(naoEntendi.conteudo), `${AVISO_SEM_PNEUS}\n\n${TEXTO_NAO_ENTENDI}`);
      assert.equal(naoEntendi.avisoForaDoHorarioDado, true);
    });

    it('aviso desligado pela oficina: fechada, a resposta é a mesma do horário e o aviso não é marcado', () => {
      const avisoDesligado = oficina({ avisoForaDoHorarioAtivo: false });
      for (const mensagem of [texto('oi'), texto('blablabla'), clique(IDS_DO_MENU.precos), clique(IDS_DO_MENU.inicio)]) {
        const resposta = responder(mensagem, avisoDesligado);
        assert.deepEqual(resposta, respostaSemAviso(mensagem, avisoDesligado), mensagem.conteudoTexto ?? '');
        assert.equal(resposta.avisoForaDoHorarioDado, false);
      }
      // Ligada de novo, a mesma mensagem leva o aviso.
      assert.equal(responder(texto('blablabla'), oficina({ avisoForaDoHorarioAtivo: true })).avisoForaDoHorarioDado, true);
    });

    it('mensagem personalizada de fora do horário', () => {
      const resposta = responder(texto('blablabla'), oficina({ mensagemForaDoHorario: 'Estamos fechados agora 🌙' }));
      assert.equal(corpo(resposta.conteudo), `Estamos fechados agora 🌙\n⏰ Abrimos amanhã (terça) às 08:00.\n\n${TEXTO_NAO_ENTENDI}`);
    });

    it('não entra nas informações, que já mostram a situação de hoje', () => {
      for (const mensagem of [clique(IDS_DO_MENU.informacoes), texto('qual o endereço?')]) {
        const resposta = responder(mensagem);
        assert.equal(resposta.novaEtapa, ETAPA_INFORMACOES);
        assert.deepEqual(resposta.conteudo, montarInformacoesDaOficina(informacoes(), FECHADA_EM, { agendar: 'menu:agendar', atendente: 'menu:atendente', menu: 'menu:inicio' }));
        assert.equal(resposta.avisoForaDoHorarioDado, false);
      }
    });

    it('aberta: nenhuma resposta muda (#10, #11, #12, #15, #97)', () => {
      const comPneus = oficina({
        temPneusCadastrados: true,
        pneusDaMedidaPedida: { medida: { largura: 175, perfil: 65, aro: 14 }, pneus: [] },
      });
      const mensagens = [
        texto('oi', ABERTA_EM),
        texto('bom dia, tudo bem?', ABERTA_EM),
        texto('blablabla', ABERTA_EM),
        texto('quanto custa?', ABERTA_EM),
        texto('175/65 R14', ABERTA_EM),
        clique(IDS_DO_MENU.precos, ABERTA_EM),
        clique(`servico:${SERVICO.id}`, ABERTA_EM),
        clique(IDS_DO_MENU.pneus, ABERTA_EM),
        clique(IDS_DO_MENU.agendar, ABERTA_EM),
        clique(IDS_DO_MENU.inicio, ABERTA_EM),
      ];
      for (const mensagem of mensagens) {
        const resposta = responder(mensagem, comPneus);
        assert.deepEqual(resposta, respostaSemAviso(mensagem, comPneus), mensagem.conteudoTexto ?? '');
        assert.equal(resposta.avisoForaDoHorarioDado, false);
      }
      // As informações com a oficina aberta mostram o horário normalmente.
      const informacoesAbertas = responder(clique(IDS_DO_MENU.informacoes, ABERTA_EM));
      assert.ok(corpo(informacoesAbertas.conteudo).includes('🕐 *Hoje (segunda)*: aberto agora, até 12:00'));
    });

    it(`uma vez a cada ${INTERVALO_PARA_REPETIR_O_AVISO_FORA_DO_HORARIO_EM_HORAS}h: com aviso há 1h não repete; há 12h também não; há 13h repete`, () => {
      const umaHora = 60 * 60 * 1000;
      const avisoHaUmaHora = responder(texto('blablabla'), oficina(), conversa({ avisoForaDoHorarioEm: new Date(FECHADA_EM.getTime() - umaHora) }));
      assert.equal(corpo(avisoHaUmaHora.conteudo), TEXTO_NAO_ENTENDI);
      assert.equal(avisoHaUmaHora.avisoForaDoHorarioDado, false);

      const avisoHaDozeHoras = responder(texto('blablabla'), oficina(), conversa({ avisoForaDoHorarioEm: new Date(FECHADA_EM.getTime() - 12 * umaHora) }));
      assert.equal(avisoHaDozeHoras.avisoForaDoHorarioDado, false);

      const avisoHaTrezeHoras = responder(texto('blablabla'), oficina(), conversa({ avisoForaDoHorarioEm: new Date(FECHADA_EM.getTime() - 13 * umaHora) }));
      assert.equal(corpo(avisoHaTrezeHoras.conteudo), `${AVISO_SEM_PNEUS}\n\n${TEXTO_NAO_ENTENDI}`);
      assert.equal(avisoHaTrezeHoras.avisoForaDoHorarioDado, true);
    });

    it('acima do limite do WhatsApp: a resposta vai sem o aviso e ele não é marcado; vai na próxima', () => {
      // Pedido da medida (botões, até 1024) com um aviso personalizado grande: não cabe.
      const avisoGrande = 'Fechados. '.repeat(100).trim();
      const comPneusEAvisoGrande = oficina({ temPneusCadastrados: true, mensagemForaDoHorario: avisoGrande });
      const pedidoDaMedida = responder(clique(IDS_DO_MENU.pneus), comPneusEAvisoGrande);
      assert.deepEqual(pedidoDaMedida.conteudo, respostaSemAviso(clique(IDS_DO_MENU.pneus), comPneusEAvisoGrande).conteudo);
      assert.equal(pedidoDaMedida.avisoForaDoHorarioDado, false);

      // A próxima (o menu, lista até 4096) cabe: o aviso vai nela.
      const menu = responder(clique(IDS_DO_MENU.inicio), comPneusEAvisoGrande);
      assert.ok(corpo(menu.conteudo).startsWith(avisoGrande));
      assert.equal(menu.avisoForaDoHorarioDado, true);
      assert.ok([...corpo(menu.conteudo)].length <= LIMITES_DO_WHATSAPP.corpoDaLista);
    });
  });
});
