import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { montarCorpoDeBotoes, montarCorpoDeLista, type ConteudoDaMensagem } from '@oficinabot/whatsapp';
import type { ResultadoDaConfirmacaoDoAgendamento } from '../agenda/agendamento-pelo-bot.ts';
import { instanteNoFusoDaOficina } from '../agenda/fuso-horario.ts';
import type { DiaComHorariosDisponiveis } from '../agenda/horarios-disponiveis.ts';
import type { SemanaDeFuncionamento } from '../agenda/horarios-funcionamento.ts';
import {
  diaNaFrase,
  ETAPA_AGENDADO,
  ETAPA_AGENDANDO_CONFIRMACAO,
  ETAPA_AGENDANDO_DIA,
  ETAPA_AGENDANDO_HORARIO,
  ETAPA_AGENDANDO_SERVICO,
  interpretarIdDeAgendamento,
  rotuloDoDia,
  TEXTO_DIA_LOTOU,
  TEXTO_ESCOLHA_O_SERVICO_PARA_AGENDAR,
  TEXTO_HORARIO_PREENCHIDO,
  textoEscolhaODia,
  textoNenhumDiaLivre,
  type AgendamentoParaOBot,
} from './fluxo-agendamento.ts';
import { textoPadraoForaDoHorario } from './fluxo-fora-do-horario.ts';
import { TEXTO_SEM_SERVICOS, TEXTO_SERVICO_INDISPONIVEL, type ServicoParaOBot } from './fluxo-precos.ts';
import {
  ETAPA_MENU,
  IDS_DO_MENU,
  responderMensagemDoBot,
  TEXTO_NAO_ENTENDI,
  type ConversaParaOBot,
  type MensagemParaOBot,
  type OficinaParaOBot,
  type RespostaDoBot,
} from './responder-mensagem-do-bot.ts';

const SAO_PAULO = 'America/Sao_Paulo';
/** 2026-12-21 é uma segunda-feira. */
const HOJE = '2026-12-21';
const AMANHA = '2026-12-22';
const QUINTA = '2026-12-24';
const SABADO = '2026-12-26';
const RECEBIDA_EM = em(HOJE, '10:00');
const SERVICO_ID = '00000000-0000-4000-8000-000000000001';
const OUTRO_SERVICO_ID = '00000000-0000-4000-8000-000000000002';
const SERVICO: ServicoParaOBot = { id: SERVICO_ID, nome: 'Alinhamento', descricao: null, tipoPreco: 'fixo', precoCentavos: 8000, duracaoEstimadaMinutos: 40 };
const CONVERSA_NO_MENU: ConversaParaOBot = { etapaAtual: ETAPA_MENU, contextoEtapa: {}, mensagemAnteriorDoClienteEm: null, avisoForaDoHorarioEm: null };
/** Oficina sem horário cadastrado: nunca está fechada, então não há aviso de fora do horário. */
const SEMANA_SEM_HORARIO: SemanaDeFuncionamento = { dias: [] };

function em(data: string, horario: string): Date {
  return instanteNoFusoDaOficina(data, horario, SAO_PAULO);
}

function somarMinutos(instante: Date, minutos: number): Date {
  return new Date(instante.getTime() + minutos * 60 * 1000);
}

/** Os 14 dias de HOJE em diante, com os horários pedidos por data (40 min cada); os outros dias vazios. */
function diasCom(horariosPorData: Record<string, string[]> = {}): DiaComHorariosDisponiveis[] {
  return Array.from({ length: 14 }, (_valor, posicao) => {
    const data = new Date(Date.UTC(2026, 11, 21 + posicao)).toISOString().slice(0, 10);
    const horarios = (horariosPorData[data] ?? []).map((horario) => {
      const inicio = em(data, horario);
      return { horario, inicio, fim: somarMinutos(inicio, 40) };
    });
    return { data, diaSemana: new Date(`${data}T00:00:00Z`).getUTCDay(), horarios };
  });
}

/** "08:00", "08:30"... quantidade horários a partir das 08:00. */
function gradeDe(quantidade: number): string[] {
  return Array.from({ length: quantidade }, (_valor, posicao) => {
    const minutos = 8 * 60 + posicao * 30;
    return `${String(Math.floor(minutos / 60)).padStart(2, '0')}:${String(minutos % 60).padStart(2, '0')}`;
  });
}

interface Cenario {
  servicosAtivos?: ServicoParaOBot[];
  agendamento?: AgendamentoParaOBot | null;
  endereco?: string | null;
  semana?: SemanaDeFuncionamento;
  conversa?: ConversaParaOBot;
}

function oficina(cenario: Cenario = {}): OficinaParaOBot {
  return {
    nome: 'Oficina do Zé',
    mensagemBoasVindas: null,
    mensagemForaDoHorario: null,
    avisoForaDoHorarioAtivo: true,
    temPneusCadastrados: false,
    servicosAtivos: cenario.servicosAtivos ?? [SERVICO],
    pneusDaMedidaPedida: null,
    informacoes: {
      endereco: cenario.endereco ?? null,
      formasPagamento: null,
      fusoHorario: SAO_PAULO,
      semana: cenario.semana ?? SEMANA_SEM_HORARIO,
      bloqueiosDosProximosDias: [],
    },
    agendamento: cenario.agendamento ?? null,
  };
}

function agenda(dias: DiaComHorariosDisponiveis[] | null, confirmacao: ResultadoDaConfirmacaoDoAgendamento | null = null, servicoId = SERVICO_ID): AgendamentoParaOBot {
  return { servicoId, dias, confirmacao };
}

function mensagemDe(idDaOpcaoEscolhida: string | null, conteudoTexto = 'Opção', recebidaEm = RECEBIDA_EM): MensagemParaOBot {
  return { tipo: idDaOpcaoEscolhida === null ? 'text' : 'interactive', conteudoTexto, idDaOpcaoEscolhida, recebidaEm };
}

function clicar(idDaOpcao: string, cenario: Cenario = {}, recebidaEm = RECEBIDA_EM): RespostaDoBot {
  return responderMensagemDoBot({ mensagem: mensagemDe(idDaOpcao, 'Opção', recebidaEm), conversa: cenario.conversa ?? CONVERSA_NO_MENU, oficina: oficina(cenario) });
}

function exigirLista(conteudo: ConteudoDaMensagem) {
  assert.equal(conteudo.tipo, 'lista');
  if (conteudo.tipo !== 'lista') throw new Error('esperava lista');
  return conteudo;
}

function exigirBotoes(conteudo: ConteudoDaMensagem) {
  assert.equal(conteudo.tipo, 'botoes');
  if (conteudo.tipo !== 'botoes') throw new Error('esperava botões');
  return conteudo;
}

function linhas(resposta: RespostaDoBot) {
  return exigirLista(resposta.conteudo).secoes.flatMap((secao) => secao.linhas);
}

function idsDasLinhas(resposta: RespostaDoBot): string[] {
  return linhas(resposta).map((linha) => linha.id);
}

function servicosNumerados(quantidade: number): ServicoParaOBot[] {
  return Array.from({ length: quantidade }, (_valor, posicao) => ({
    ...SERVICO,
    id: `00000000-0000-4000-8000-${String(posicao + 1).padStart(12, '0')}`,
    nome: `Serviço ${String(posicao + 1).padStart(2, '0')}`,
  }));
}

/** Confere a mensagem com o mesmo validador do envio. */
function cabeNoWhatsapp(conteudo: ConteudoDaMensagem): void {
  if (conteudo.tipo === 'lista') {
    assert.doesNotThrow(() => montarCorpoDeLista('5511999998888', conteudo));
  } else if (conteudo.tipo === 'botoes') {
    assert.doesNotThrow(() => montarCorpoDeBotoes('5511999998888', conteudo));
  }
}

const ID_DO_DIA_DE_HOJE = `agendar:dia:${SERVICO_ID}:${HOJE}`;

describe('agendamento pelo bot (#13)', () => {
  describe('ids', () => {
    it('lê cada tipo de id; ids malformados são null', () => {
      const inicio = em(HOJE, '14:00');
      assert.deepEqual(interpretarIdDeAgendamento('agendar:servicos:pagina:2'), { tipo: 'pagina_de_servicos', pagina: 2 });
      assert.deepEqual(interpretarIdDeAgendamento(`agendar:servico:${SERVICO_ID}`), { tipo: 'servico', servicoId: SERVICO_ID });
      assert.deepEqual(interpretarIdDeAgendamento(ID_DO_DIA_DE_HOJE), { tipo: 'dia', servicoId: SERVICO_ID, data: HOJE, pagina: 1 });
      assert.deepEqual(interpretarIdDeAgendamento(`${ID_DO_DIA_DE_HOJE}:3`), { tipo: 'dia', servicoId: SERVICO_ID, data: HOJE, pagina: 3 });
      assert.deepEqual(interpretarIdDeAgendamento(`agendar:horario:${SERVICO_ID}:${inicio.toISOString()}`), { tipo: 'horario', servicoId: SERVICO_ID, inicio });
      assert.deepEqual(interpretarIdDeAgendamento(`agendar:confirmar:${SERVICO_ID}:${inicio.toISOString()}`), { tipo: 'confirmar', servicoId: SERVICO_ID, inicio });
      for (const idInvalido of [
        'agendar:servicos:pagina:0',
        'agendar:servico:nao-e-uuid',
        `agendar:dia:${SERVICO_ID}:21-12-2026`,
        `${ID_DO_DIA_DE_HOJE}:0`,
        `${ID_DO_DIA_DE_HOJE}:2:extra`,
        `agendar:horario:${SERVICO_ID}:2026-12-21`,
        `agendar:confirmar:${SERVICO_ID}:ontem`,
        'agendar:outra-coisa',
      ]) {
        assert.equal(interpretarIdDeAgendamento(idInvalido), null, idInvalido);
      }
    });

    it('id "agendar:*" malformado: "Não entendi" com o menu', () => {
      const resposta = clicar('agendar:servico:nao-e-uuid');
      assert.equal(exigirLista(resposta.conteudo).corpo, TEXTO_NAO_ENTENDI);
      assert.equal(resposta.novaEtapa, ETAPA_MENU);
    });

    it('o id mais longo cabe no limite do WhatsApp (botão 256, linha 200)', () => {
      const confirmacao = exigirBotoes(clicar(`agendar:horario:${SERVICO_ID}:${em(HOJE, '14:00').toISOString()}`, { agendamento: agenda(diasCom({ [HOJE]: ['14:00'] })) }).conteudo);
      assert.ok(confirmacao.botoes[0]!.id.length <= 200);
    });
  });

  describe('1. serviços para agendar', () => {
    it('menu:agendar: "Para qual serviço você quer agendar?" com os serviços ativos (preço · duração), etapa agendando_servico', () => {
      const resposta = clicar(IDS_DO_MENU.agendar);
      const lista = exigirLista(resposta.conteudo);
      assert.equal(lista.corpo, TEXTO_ESCOLHA_O_SERVICO_PARA_AGENDAR);
      assert.deepEqual(linhas(resposta), [{ id: `agendar:servico:${SERVICO_ID}`, titulo: 'Alinhamento', descricao: 'R$ 80,00 · cerca de 40 min' }]);
      assert.equal(resposta.novaEtapa, ETAPA_AGENDANDO_SERVICO);
      assert.deepEqual(resposta.novoContexto, {});
      cabeNoWhatsapp(resposta.conteudo);
    });

    it('palavra-chave "quero agendar": o mesmo que o clique', () => {
      const porTexto = responderMensagemDoBot({ mensagem: mensagemDe(null, 'quero agendar'), conversa: CONVERSA_NO_MENU, oficina: oficina() });
      assert.deepEqual(porTexto, clicar(IDS_DO_MENU.agendar));
    });

    it('sem serviços ativos: o mesmo aviso da #11 com o menu', () => {
      const resposta = clicar(IDS_DO_MENU.agendar, { servicosAtivos: [] });
      assert.equal(exigirLista(resposta.conteudo).corpo, TEXTO_SEM_SERVICOS);
      assert.equal(resposta.novaEtapa, ETAPA_MENU);
    });

    it('paginação: 12 serviços → 9 + "Ver mais serviços" (agendar:servicos:pagina:2); a página 2 traz os 3 restantes', () => {
      const servicosAtivos = servicosNumerados(12);
      const primeira = clicar(IDS_DO_MENU.agendar, { servicosAtivos });
      assert.equal(linhas(primeira).length, 10);
      assert.deepEqual(linhas(primeira).at(-1), { id: 'agendar:servicos:pagina:2', titulo: 'Ver mais serviços', descricao: 'Página 2 de 2' });
      const segunda = clicar('agendar:servicos:pagina:2', { servicosAtivos });
      assert.deepEqual(idsDasLinhas(segunda), servicosAtivos.slice(9).map((servico) => `agendar:servico:${servico.id}`));
      assert.equal(segunda.novaEtapa, ETAPA_AGENDANDO_SERVICO);
      cabeNoWhatsapp(primeira.conteudo);
    });
  });

  describe('2. dias', () => {
    it('só os dias com horário livre, em ordem; "Hoje" e "Amanhã" nos títulos; 1 horário / N horários', () => {
      const resposta = clicar(`agendar:servico:${SERVICO_ID}`, { agendamento: agenda(diasCom({ [HOJE]: ['14:00'], [AMANHA]: ['08:00', '08:30'], [QUINTA]: ['09:00'] })) });
      const lista = exigirLista(resposta.conteudo);
      assert.equal(lista.corpo, 'Qual dia fica melhor para Alinhamento?');
      assert.deepEqual(linhas(resposta), [
        { id: `agendar:dia:${SERVICO_ID}:${HOJE}`, titulo: 'Hoje, 21/12', descricao: '1 horário livre' },
        { id: `agendar:dia:${SERVICO_ID}:${AMANHA}`, titulo: 'Amanhã, 22/12', descricao: '2 horários livres' },
        { id: `agendar:dia:${SERVICO_ID}:${QUINTA}`, titulo: 'Quinta, 24/12', descricao: '1 horário livre' },
      ]);
      assert.equal(resposta.novaEtapa, ETAPA_AGENDANDO_DIA);
      assert.deepEqual(resposta.novoContexto, { servicoId: SERVICO_ID });
      cabeNoWhatsapp(resposta.conteudo);
    });

    it('no máximo 10 dias, mesmo com os 14 livres', () => {
      const todosLivres = Object.fromEntries(diasCom().map((dia) => [dia.data, ['08:00']]));
      const resposta = clicar(`agendar:servico:${SERVICO_ID}`, { agendamento: agenda(diasCom(todosLivres)) });
      assert.equal(linhas(resposta).length, 10);
      assert.equal(linhas(resposta).at(-1)!.id, `agendar:dia:${SERVICO_ID}:2026-12-30`);
    });

    it('nenhum dia livre: o aviso com "Falar com atendente" e "Menu"', () => {
      const resposta = clicar(`agendar:servico:${SERVICO_ID}`, { agendamento: agenda(diasCom()) });
      assert.deepEqual(resposta.conteudo, {
        tipo: 'botoes',
        corpo: 'Não encontrei horário livre nos próximos 14 dias para Alinhamento 😕',
        botoes: [
          { id: 'menu:atendente', titulo: 'Falar com atendente' },
          { id: 'menu:inicio', titulo: 'Menu' },
        ],
      });
      assert.equal(textoNenhumDiaLivre('Alinhamento'), 'Não encontrei horário livre nos próximos 14 dias para Alinhamento 😕');
      cabeNoWhatsapp(resposta.conteudo);
    });

    it('serviço que não está mais ativo: "Esse serviço não está mais disponível." com a lista para agendar', () => {
      const outro = { ...SERVICO, id: OUTRO_SERVICO_ID, nome: 'Balanceamento' };
      const resposta = clicar(`agendar:servico:${SERVICO_ID}`, { servicosAtivos: [outro], agendamento: agenda(null) });
      assert.equal(exigirLista(resposta.conteudo).corpo, `${TEXTO_SERVICO_INDISPONIVEL}\n\n${TEXTO_ESCOLHA_O_SERVICO_PARA_AGENDAR}`);
      assert.deepEqual(idsDasLinhas(resposta), [`agendar:servico:${OUTRO_SERVICO_ID}`]);
      assert.equal(resposta.novaEtapa, ETAPA_AGENDANDO_SERVICO);
    });

    it('vale em qualquer etapa (lista antiga)', () => {
      const conversa: ConversaParaOBot = { etapaAtual: 'resultado_do_pneu', contextoEtapa: { aro: 14 }, mensagemAnteriorDoClienteEm: null, avisoForaDoHorarioEm: null };
      const resposta = clicar(`agendar:servico:${SERVICO_ID}`, { agendamento: agenda(diasCom({ [HOJE]: ['14:00'] })), conversa });
      assert.equal(resposta.novaEtapa, ETAPA_AGENDANDO_DIA);
    });

    it('rótulos: dias da semana sem "-feira"; na frase, "na segunda", "no sábado", "hoje", "amanhã"', () => {
      assert.equal(rotuloDoDia(SABADO, 6, HOJE), 'Sábado, 26/12');
      assert.equal(rotuloDoDia('2026-12-28', 1, HOJE), 'Segunda, 28/12');
      assert.equal(diaNaFrase('2026-12-28', 1, HOJE), 'na segunda, 28/12');
      assert.equal(diaNaFrase(SABADO, 6, HOJE), 'no sábado, 26/12');
      assert.equal(diaNaFrase(HOJE, 1, HOJE), 'hoje, 21/12');
      assert.equal(diaNaFrase(AMANHA, 2, HOJE), 'amanhã, 22/12');
    });
  });

  describe('3. horários do dia', () => {
    it('até 10: todos, com "até" o fim; corpo com o dia; etapa agendando_horario com o serviço e a data', () => {
      const resposta = clicar(`agendar:dia:${SERVICO_ID}:${AMANHA}`, { agendamento: agenda(diasCom({ [AMANHA]: ['08:00', '08:30'] })) });
      const lista = exigirLista(resposta.conteudo);
      assert.equal(lista.corpo, 'Escolha o horário de Amanhã, 22/12:');
      assert.deepEqual(linhas(resposta), [
        { id: `agendar:horario:${SERVICO_ID}:${em(AMANHA, '08:00').toISOString()}`, titulo: '08:00', descricao: 'até 08:40' },
        { id: `agendar:horario:${SERVICO_ID}:${em(AMANHA, '08:30').toISOString()}`, titulo: '08:30', descricao: 'até 09:10' },
      ]);
      assert.equal(resposta.novaEtapa, ETAPA_AGENDANDO_HORARIO);
      assert.deepEqual(resposta.novoContexto, { servicoId: SERVICO_ID, data: AMANHA });
      cabeNoWhatsapp(resposta.conteudo);
    });

    it('mais de 10: 9 + "Ver mais horários" (página 2); a página 2 traz o resto', () => {
      const cenario = { agendamento: agenda(diasCom({ [QUINTA]: gradeDe(18) })) };
      const primeira = clicar(`agendar:dia:${SERVICO_ID}:${QUINTA}`, cenario);
      assert.equal(linhas(primeira).length, 10);
      assert.deepEqual(linhas(primeira).at(-1), { id: `agendar:dia:${SERVICO_ID}:${QUINTA}:2`, titulo: 'Ver mais horários', descricao: 'Página 2 de 2' });
      const segunda = clicar(`agendar:dia:${SERVICO_ID}:${QUINTA}:2`, cenario);
      assert.deepEqual(linhas(segunda).map((linha) => linha.titulo), gradeDe(18).slice(9));
      assert.equal(exigirLista(segunda.conteudo).corpo, 'Escolha o horário de Quinta, 24/12:');
      cabeNoWhatsapp(primeira.conteudo);
    });

    it('dia que lotou (ou fora dos 14 dias): "Esse dia acabou de lotar 😕" com a lista de dias', () => {
      const cenario = { agendamento: agenda(diasCom({ [QUINTA]: ['09:00'] })) };
      for (const data of [AMANHA, '2027-01-30']) {
        const resposta = clicar(`agendar:dia:${SERVICO_ID}:${data}`, cenario);
        assert.equal(exigirLista(resposta.conteudo).corpo, `${TEXTO_DIA_LOTOU}\n\n${textoEscolhaODia('Alinhamento')}`);
        assert.deepEqual(idsDasLinhas(resposta), [`agendar:dia:${SERVICO_ID}:${QUINTA}`]);
        assert.equal(resposta.novaEtapa, ETAPA_AGENDANDO_DIA);
      }
    });
  });

  describe('4. confirmação', () => {
    const inicio = em(SABADO, '08:00');

    it('horário ainda livre: o resumo com Confirmar, Outro horário e Cancelar', () => {
      const resposta = clicar(`agendar:horario:${SERVICO_ID}:${inicio.toISOString()}`, { agendamento: agenda(diasCom({ [SABADO]: ['08:00'] })) });
      assert.deepEqual(resposta.conteudo, {
        tipo: 'botoes',
        corpo: 'Confirma o agendamento?\n🔧 Alinhamento\n📅 Sábado, 26/12 às 08:00\n💰 R$ 80,00',
        botoes: [
          { id: `agendar:confirmar:${SERVICO_ID}:${inicio.toISOString()}`, titulo: 'Confirmar' },
          { id: `agendar:dia:${SERVICO_ID}:${SABADO}`, titulo: 'Outro horário' },
          { id: 'menu:inicio', titulo: 'Cancelar' },
        ],
      });
      assert.equal(resposta.novaEtapa, ETAPA_AGENDANDO_CONFIRMACAO);
      assert.deepEqual(resposta.novoContexto, { servicoId: SERVICO_ID, inicio: inicio.toISOString() });
      cabeNoWhatsapp(resposta.conteudo);
    });

    it('serviço sob avaliação: o preço como "Sob avaliação"', () => {
      const sobAvaliacao = { ...SERVICO, tipoPreco: 'sob_avaliacao' as const, precoCentavos: null };
      const resposta = clicar(`agendar:horario:${SERVICO_ID}:${inicio.toISOString()}`, { servicosAtivos: [sobAvaliacao], agendamento: agenda(diasCom({ [SABADO]: ['08:00'] })) });
      assert.ok(exigirBotoes(resposta.conteudo).corpo.endsWith('💰 Sob avaliação'));
    });

    it('horário que saiu da lista: "acabou de ser preenchido" com os outros horários do dia; dia lotado: com os dias', () => {
      const comOutroHorario = clicar(`agendar:horario:${SERVICO_ID}:${inicio.toISOString()}`, { agendamento: agenda(diasCom({ [SABADO]: ['09:00'], [QUINTA]: ['10:00'] })) });
      assert.equal(exigirLista(comOutroHorario.conteudo).corpo, TEXTO_HORARIO_PREENCHIDO);
      assert.deepEqual(linhas(comOutroHorario).map((linha) => linha.titulo), ['09:00']);
      assert.equal(comOutroHorario.novaEtapa, ETAPA_AGENDANDO_HORARIO);

      const diaLotado = clicar(`agendar:horario:${SERVICO_ID}:${inicio.toISOString()}`, { agendamento: agenda(diasCom({ [QUINTA]: ['10:00'] })) });
      assert.equal(exigirLista(diaLotado.conteudo).corpo, `${TEXTO_HORARIO_PREENCHIDO}\n\n${textoEscolhaODia('Alinhamento')}`);
      assert.deepEqual(idsDasLinhas(diaLotado), [`agendar:dia:${SERVICO_ID}:${QUINTA}`]);
      assert.equal(diaLotado.novaEtapa, ETAPA_AGENDANDO_DIA);
    });
  });

  describe('5. resultado da gravação (agendar:confirmar)', () => {
    const inicio = em('2026-12-28', '08:00');
    const ID_DA_CONFIRMACAO = `agendar:confirmar:${SERVICO_ID}:${inicio.toISOString()}`;
    const agendamentoCriado = { id: 'a1b2c3d4-0000-4000-8000-000000000009', inicio, fim: somarMinutos(inicio, 40) };

    it('criado: "✅ Agendado!" com o endereço, Menu e Falar com atendente; etapa agendado com o id', () => {
      const resposta = clicar(ID_DA_CONFIRMACAO, { endereco: 'Rua das Flores, 120', agendamento: agenda(diasCom(), { situacao: 'criado', agendamento: agendamentoCriado }) });
      assert.deepEqual(resposta.conteudo, {
        tipo: 'botoes',
        corpo: '✅ Agendado! Alinhamento na segunda, 28/12 às 08:00. Te esperamos!\n📍 Rua das Flores, 120',
        botoes: [
          { id: 'menu:inicio', titulo: 'Menu' },
          { id: 'menu:atendente', titulo: 'Falar com atendente' },
        ],
      });
      assert.equal(resposta.novaEtapa, ETAPA_AGENDADO);
      assert.deepEqual(resposta.novoContexto, { agendamentoId: agendamentoCriado.id });
      cabeNoWhatsapp(resposta.conteudo);
    });

    it('ja_agendado (toque duplo): a mesma resposta; sem endereço, sem a linha do 📍', () => {
      const resposta = clicar(ID_DA_CONFIRMACAO, { agendamento: agenda(diasCom(), { situacao: 'ja_agendado', agendamento: agendamentoCriado }) });
      assert.equal(exigirBotoes(resposta.conteudo).corpo, '✅ Agendado! Alinhamento na segunda, 28/12 às 08:00. Te esperamos!');
      assert.equal(resposta.novaEtapa, ETAPA_AGENDADO);
    });

    it('indisponível: "acabou de ser preenchido" com os outros horários do dia', () => {
      const resposta = clicar(ID_DA_CONFIRMACAO, { agendamento: agenda(diasCom({ '2026-12-28': ['10:00'] }), { situacao: 'indisponivel' }) });
      assert.equal(exigirLista(resposta.conteudo).corpo, TEXTO_HORARIO_PREENCHIDO);
      assert.deepEqual(linhas(resposta).map((linha) => linha.titulo), ['10:00']);
      assert.equal(resposta.novaEtapa, ETAPA_AGENDANDO_HORARIO);
    });

    it('serviço indisponível: "Esse serviço não está mais disponível." com a lista para agendar', () => {
      const resposta = clicar(ID_DA_CONFIRMACAO, { servicosAtivos: [], agendamento: agenda(null, { situacao: 'servico_indisponivel' }) });
      assert.equal(exigirLista(resposta.conteudo).corpo, TEXTO_SEM_SERVICOS, 'sem nenhum serviço ativo, o aviso da #11 com o menu');
      const comOutro = clicar(ID_DA_CONFIRMACAO, {
        servicosAtivos: [{ ...SERVICO, id: OUTRO_SERVICO_ID }],
        agendamento: agenda(null, { situacao: 'servico_indisponivel' }),
      });
      assert.equal(exigirLista(comOutro.conteudo).corpo, `${TEXTO_SERVICO_INDISPONIVEL}\n\n${TEXTO_ESCOLHA_O_SERVICO_PARA_AGENDAR}`);
    });

    it('sem o resultado da gravação, ou sem a agenda carregada: erro (dados incompletos)', () => {
      assert.throws(() => clicar(ID_DA_CONFIRMACAO, { agendamento: agenda(diasCom()) }), /confirmação do agendamento não foi carregado/);
      assert.throws(() => clicar(`agendar:servico:${SERVICO_ID}`), /agenda do serviço escolhido não foi carregada/);
      assert.throws(() => clicar(`agendar:servico:${SERVICO_ID}`, { agendamento: agenda(diasCom(), null, OUTRO_SERVICO_ID) }), /não foi carregada/);
    });
  });

  it('limites do WhatsApp: nome de 24 caracteres e endereço longo cabem em todas as mensagens', () => {
    const nomeLongo = { ...SERVICO, nome: 'Troca de óleo e filtro X' };
    assert.equal([...nomeLongo.nome].length, 24);
    const inicio = em(SABADO, '08:00');
    const cenario = { servicosAtivos: [nomeLongo], endereco: 'R'.repeat(500), agendamento: agenda(diasCom({ [SABADO]: gradeDe(18) })) };
    for (const idDaOpcao of [
      IDS_DO_MENU.agendar,
      `agendar:servico:${SERVICO_ID}`,
      `agendar:dia:${SERVICO_ID}:${SABADO}`,
      `agendar:horario:${SERVICO_ID}:${inicio.toISOString()}`,
    ]) {
      cabeNoWhatsapp(clicar(idDaOpcao, cenario).conteudo);
    }
    const agendado = clicar(`agendar:confirmar:${SERVICO_ID}:${inicio.toISOString()}`, {
      ...cenario,
      agendamento: agenda(diasCom(), { situacao: 'criado', agendamento: { id: 'x', inicio, fim: somarMinutos(inicio, 40) } }),
    });
    cabeNoWhatsapp(agendado.conteudo);
  });

  it('o aviso de fora do horário (#17) continua entrando no começo', () => {
    // Oficina aberta só das 08:00 às 09:00: às 10:00 de segunda está fechada.
    const semana: SemanaDeFuncionamento = { dias: [0, 1, 2, 3, 4, 5, 6].map((diaSemana) => ({ diaSemana, faixas: [{ abertura: '08:00', fechamento: '09:00' }] })) };
    const resposta = clicar(`agendar:servico:${SERVICO_ID}`, { semana, agendamento: agenda(diasCom({ [AMANHA]: ['08:00'] })) });
    assert.equal(resposta.avisoForaDoHorarioDado, true);
    assert.ok(exigirLista(resposta.conteudo).corpo.startsWith(textoPadraoForaDoHorario(false)));
    assert.ok(exigirLista(resposta.conteudo).corpo.endsWith(textoEscolhaODia('Alinhamento')));
  });
});
