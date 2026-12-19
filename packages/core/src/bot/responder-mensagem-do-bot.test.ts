import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { LIMITES_DO_WHATSAPP, montarCorpoDeLista, type ConteudoDaMensagem } from '@oficinabot/whatsapp';
import {
  ETAPA_MENU,
  IDS_DO_MENU,
  mensagemDeBoasVindasPadrao,
  responderMensagemDoBot,
  TEXTO_DA_OPCAO_EM_CONSTRUCAO,
  TEXTO_DO_BOTAO_DO_MENU,
  TEXTO_NAO_ENTENDI,
  type ConversaParaOBot,
  type MensagemParaOBot,
  type OficinaParaOBot,
} from './responder-mensagem-do-bot.ts';

/** Oficina sem endereço, formas de pagamento nem horário cadastrados (#15). */
const INFORMACOES_SEM_CADASTRO = { endereco: null, formasPagamento: null, fusoHorario: 'America/Sao_Paulo', semana: { dias: [] }, bloqueiosDosProximosDias: [] };

/** Instante fixo das mensagens dos testes (o recomeço da #97 compara com a mensagem anterior). */
const RECEBIDA_EM = new Date('2026-12-14T12:00:00Z');

const OFICINA_SEM_PNEUS: OficinaParaOBot = { nome: 'Oficina do Zé', mensagemBoasVindas: null, mensagemForaDoHorario: null, avisoForaDoHorarioAtivo: true, temPneusCadastrados: false, servicosAtivos: [], pneusDaMedidaPedida: null, informacoes: INFORMACOES_SEM_CADASTRO, agendamento: null };
const OFICINA_COM_PNEUS: OficinaParaOBot = { ...OFICINA_SEM_PNEUS, temPneusCadastrados: true };
const CONVERSA_NOVA: ConversaParaOBot = { etapaAtual: null, contextoEtapa: {}, mensagemAnteriorDoClienteEm: null, avisoForaDoHorarioEm: null };
const CONVERSA_NO_MENU: ConversaParaOBot = { etapaAtual: ETAPA_MENU, contextoEtapa: {}, mensagemAnteriorDoClienteEm: null, avisoForaDoHorarioEm: null };
const CONVERSA_EM_OUTRA_ETAPA: ConversaParaOBot = { etapaAtual: 'escolhendo_horario', contextoEtapa: { servicoId: 'abc' }, mensagemAnteriorDoClienteEm: null, avisoForaDoHorarioEm: null };

function texto(conteudoTexto: string): MensagemParaOBot {
  return { tipo: 'text', conteudoTexto, idDaOpcaoEscolhida: null, recebidaEm: RECEBIDA_EM };
}

function cliqueNaLista(idDaOpcaoEscolhida: string, titulo = 'Opção'): MensagemParaOBot {
  return { tipo: 'interactive', conteudoTexto: titulo, idDaOpcaoEscolhida, recebidaEm: RECEBIDA_EM };
}

function exigirLista(conteudo: ConteudoDaMensagem) {
  assert.equal(conteudo.tipo, 'lista');
  if (conteudo.tipo !== 'lista') {
    throw new Error('esperava uma lista');
  }
  return conteudo;
}

function idsDasLinhas(conteudo: ConteudoDaMensagem): string[] {
  return exigirLista(conteudo).secoes.flatMap((secao) => secao.linhas.map((linha) => linha.id));
}

const IDS_DO_MENU_SEM_PNEUS = [IDS_DO_MENU.precos, IDS_DO_MENU.agendar, IDS_DO_MENU.informacoes, IDS_DO_MENU.atendente];
const IDS_DO_MENU_COM_PNEUS = [IDS_DO_MENU.precos, IDS_DO_MENU.agendar, IDS_DO_MENU.pneus, IDS_DO_MENU.informacoes, IDS_DO_MENU.atendente];

describe('bot: menu inicial (#10)', () => {
  it('primeira mensagem: lista com a boas-vindas padrão, etapa "menu" e contexto vazio', () => {
    const resposta = responderMensagemDoBot({ mensagem: texto('Meu carro está fazendo um barulho estranho'), conversa: CONVERSA_NOVA, oficina: OFICINA_SEM_PNEUS });
    const lista = exigirLista(resposta.conteudo);
    assert.equal(lista.corpo, 'Olá! 👋 Bem-vindo(a) à Oficina do Zé. Como posso ajudar?');
    assert.equal(lista.corpo, mensagemDeBoasVindasPadrao('Oficina do Zé'));
    assert.equal(lista.textoDoBotao, TEXTO_DO_BOTAO_DO_MENU);
    assert.equal(lista.textoDoBotao, 'Ver opções');
    assert.equal(resposta.novaEtapa, ETAPA_MENU);
    assert.deepEqual(resposta.novoContexto, {});
  });

  it('primeira mensagem com boas-vindas personalizada usa a da oficina', () => {
    const oficina = { ...OFICINA_SEM_PNEUS, mensagemBoasVindas: 'Fala, cliente! Aqui é a oficina do Zé.' };
    const resposta = responderMensagemDoBot({ mensagem: texto('oi'), conversa: CONVERSA_NOVA, oficina });
    assert.equal(exigirLista(resposta.conteudo).corpo, 'Fala, cliente! Aqui é a oficina do Zé.');
  });

  it('sem pneus cadastrados, a linha "Consultar pneu" não aparece; com pneus, aparece', () => {
    const semPneus = responderMensagemDoBot({ mensagem: texto('oi'), conversa: CONVERSA_NOVA, oficina: OFICINA_SEM_PNEUS });
    const comPneus = responderMensagemDoBot({ mensagem: texto('oi'), conversa: CONVERSA_NOVA, oficina: OFICINA_COM_PNEUS });
    assert.deepEqual(idsDasLinhas(semPneus.conteudo), IDS_DO_MENU_SEM_PNEUS);
    assert.deepEqual(idsDasLinhas(comPneus.conteudo), IDS_DO_MENU_COM_PNEUS);
    const titulos = exigirLista(comPneus.conteudo).secoes.flatMap((secao) => secao.linhas.map((linha) => linha.titulo));
    assert.deepEqual(titulos, ['Preços e serviços', 'Agendar horário', 'Consultar pneu', 'Endereço e horário', 'Falar com atendente']);
  });

  it('cada saudação da lista (com maiúsculas, acento, espaços e pontuação) reabre o menu com a boas-vindas', () => {
    const saudacoes = ['MENU', 'Oi!', '  oi  ', 'Olá', 'olá!!', 'OLA.', 'Início', 'inicio?', 'Bom dia!', 'bom  dia', 'Boa tarde...', 'BOA NOITE', '¡Boa noite!'];
    for (const saudacao of saudacoes) {
      const resposta = responderMensagemDoBot({ mensagem: texto(saudacao), conversa: CONVERSA_EM_OUTRA_ETAPA, oficina: OFICINA_SEM_PNEUS });
      assert.equal(exigirLista(resposta.conteudo).corpo, mensagemDeBoasVindasPadrao('Oficina do Zé'), `saudação: "${saudacao}"`);
      assert.equal(resposta.novaEtapa, ETAPA_MENU);
      assert.deepEqual(resposta.novoContexto, {});
    }
  });

  it('texto que só contém a saudação no meio não reabre o menu', () => {
    const resposta = responderMensagemDoBot({ mensagem: texto('tudo bem, oi'), conversa: CONVERSA_NO_MENU, oficina: OFICINA_SEM_PNEUS });
    assert.equal(exigirLista(resposta.conteudo).corpo, TEXTO_NAO_ENTENDI);
  });

  it('cada opção "menu:*" ainda sem fluxo responde o texto de construção com o menu, na etapa "menu"', () => {
    // menu:precos ganhou o fluxo na #11, menu:pneus na #12, menu:informacoes na #15 e menu:agendar na #13 (fluxo-*.test.ts).
    const opcoesComFluxo: string[] = [IDS_DO_MENU.precos, IDS_DO_MENU.pneus, IDS_DO_MENU.informacoes, IDS_DO_MENU.agendar];
    for (const idDaOpcao of IDS_DO_MENU_COM_PNEUS.filter((id) => !opcoesComFluxo.includes(id))) {
      const resposta = responderMensagemDoBot({ mensagem: cliqueNaLista(idDaOpcao), conversa: CONVERSA_NO_MENU, oficina: OFICINA_COM_PNEUS });
      const lista = exigirLista(resposta.conteudo);
      assert.equal(lista.corpo, 'Essa opção ainda está em construção. Escolha outra:', `opção: ${idDaOpcao}`);
      assert.equal(lista.corpo, TEXTO_DA_OPCAO_EM_CONSTRUCAO);
      assert.deepEqual(idsDasLinhas(resposta.conteudo), IDS_DO_MENU_COM_PNEUS);
      assert.equal(resposta.novaEtapa, ETAPA_MENU);
      assert.deepEqual(resposta.novoContexto, {});
    }
  });

  it('clique numa lista antiga, em outra etapa ou numa conversa sem etapa, vai para a opção', () => {
    for (const conversa of [CONVERSA_EM_OUTRA_ETAPA, CONVERSA_NOVA]) {
      // menu:atendente ainda é o placeholder (#16); menu:agendar ganhou o fluxo na #13.
      const resposta = responderMensagemDoBot({ mensagem: cliqueNaLista(IDS_DO_MENU.atendente), conversa, oficina: OFICINA_SEM_PNEUS });
      assert.equal(exigirLista(resposta.conteudo).corpo, TEXTO_DA_OPCAO_EM_CONSTRUCAO);
      assert.equal(resposta.novaEtapa, ETAPA_MENU);
      assert.deepEqual(resposta.novoContexto, {});
    }
  });

  it('texto livre, figurinha, áudio, imagem e id desconhecido: "Não entendi" com o menu', () => {
    const mensagensNaoEntendidas: MensagemParaOBot[] = [
      texto('Meu carro está fazendo um barulho estranho'),
      { tipo: 'sticker', conteudoTexto: null, idDaOpcaoEscolhida: null, recebidaEm: RECEBIDA_EM },
      { tipo: 'audio', conteudoTexto: null, idDaOpcaoEscolhida: null, recebidaEm: RECEBIDA_EM },
      { tipo: 'image', conteudoTexto: null, idDaOpcaoEscolhida: null, recebidaEm: RECEBIDA_EM },
      cliqueNaLista('menu:desconhecido'),
      cliqueNaLista('outro-fluxo:qualquer'),
      cliqueNaLista('oi', 'oi'),
    ];
    for (const mensagem of mensagensNaoEntendidas) {
      const resposta = responderMensagemDoBot({ mensagem, conversa: CONVERSA_NO_MENU, oficina: OFICINA_COM_PNEUS });
      const lista = exigirLista(resposta.conteudo);
      assert.equal(lista.corpo, 'Não entendi 😅 Escolha uma das opções:', `mensagem: ${JSON.stringify(mensagem)}`);
      assert.deepEqual(idsDasLinhas(resposta.conteudo), IDS_DO_MENU_COM_PNEUS);
      assert.equal(resposta.novaEtapa, ETAPA_MENU);
      assert.deepEqual(resposta.novoContexto, {});
    }
  });

  it('o menu respeita LIMITES_DO_WHATSAPP (quantidade de linhas, títulos e descrições)', () => {
    const boasVindasNoLimite = 'x'.repeat(1024);
    const oficinas = [OFICINA_SEM_PNEUS, OFICINA_COM_PNEUS, { ...OFICINA_COM_PNEUS, mensagemBoasVindas: boasVindasNoLimite }];
    for (const oficina of oficinas) {
      const lista = exigirLista(responderMensagemDoBot({ mensagem: texto('oi'), conversa: CONVERSA_NOVA, oficina }).conteudo);
      const linhas = lista.secoes.flatMap((secao) => secao.linhas);
      assert.ok(linhas.length >= 1 && linhas.length <= LIMITES_DO_WHATSAPP.linhasNoTotal);
      assert.ok(lista.secoes.length <= LIMITES_DO_WHATSAPP.quantidadeDeSecoes);
      assert.ok([...lista.textoDoBotao].length <= LIMITES_DO_WHATSAPP.textoDoBotaoDaLista);
      assert.ok([...lista.corpo].length <= LIMITES_DO_WHATSAPP.corpoDaLista);
      for (const secao of lista.secoes) {
        assert.ok([...secao.titulo].length <= LIMITES_DO_WHATSAPP.tituloDaSecao);
      }
      for (const linha of linhas) {
        assert.ok([...linha.titulo].length <= LIMITES_DO_WHATSAPP.tituloDaLinha, linha.titulo);
        assert.ok(linha.descricao !== undefined && [...linha.descricao].length > 0, `linha sem descrição: ${linha.titulo}`);
        assert.ok([...linha.descricao].length <= LIMITES_DO_WHATSAPP.descricaoDaLinha, linha.descricao);
        assert.ok(linha.id.length <= LIMITES_DO_WHATSAPP.idDaLinha);
      }
      // O mesmo validador usado no envio não pode recusar o menu.
      assert.doesNotThrow(() => montarCorpoDeLista('5511999998888', lista));
    }
  });
});
