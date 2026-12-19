import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { LIMITES_DO_WHATSAPP, montarCorpoDeBotoes, type ConteudoDaMensagem } from '@oficinabot/whatsapp';
import {
  ETAPA_AGUARDANDO_MEDIDA_DO_PNEU,
  ETAPA_RESULTADO_DO_PNEU,
  interpretarMedidaDoPneu,
  TEXTO_MEDIDA_NAO_ENTENDIDA,
  TEXTO_PEDIDO_DA_MEDIDA,
  TEXTO_SEM_PNEUS_CADASTRADOS,
  type PneuParaOBot,
} from './fluxo-pneus.ts';
import { ETAPA_ESCOLHENDO_SERVICO, TEXTO_DA_LISTA_DE_SERVICOS, type ServicoParaOBot } from './fluxo-precos.ts';
import {
  ETAPA_MENU,
  IDS_DO_MENU,
  mensagemDeBoasVindasPadrao,
  responderMensagemDoBot,
  TEXTO_DA_OPCAO_EM_CONSTRUCAO,
  TEXTO_NAO_ENTENDI,
  type ConversaParaOBot,
  type MensagemParaOBot,
  type OficinaParaOBot,
  type RespostaDoBot,
} from './responder-mensagem-do-bot.ts';

/** Oficina sem endereço, formas de pagamento nem horário cadastrados (#15). */
const INFORMACOES_SEM_CADASTRO = { endereco: null, formasPagamento: null, fusoHorario: 'America/Sao_Paulo', semana: { dias: [] }, bloqueiosDosProximosDias: [] };

/** Instante fixo das mensagens dos testes (o recomeço da #97 compara com a mensagem anterior). */
const RECEBIDA_EM = new Date('2026-12-14T12:00:00Z');

const CONVERSA_NO_MENU: ConversaParaOBot = { etapaAtual: ETAPA_MENU, contextoEtapa: {}, mensagemAnteriorDoClienteEm: null, avisoForaDoHorarioEm: null };
const CONVERSA_AGUARDANDO_MEDIDA: ConversaParaOBot = { etapaAtual: ETAPA_AGUARDANDO_MEDIDA_DO_PNEU, contextoEtapa: {}, mensagemAnteriorDoClienteEm: null, avisoForaDoHorarioEm: null };
const BOTOES_DO_RESULTADO = [
  { id: 'menu:atendente', titulo: 'Falar com atendente' },
  { id: 'pneus:outra', titulo: 'Outra medida' },
  { id: 'menu:inicio', titulo: 'Menu' },
];

/**
 * Oficina como carregarDadosParaOBot entrega: com pneus cadastrados, os pneus da medida
 * do texto já vêm em pneusDaMedidaPedida.
 */
function oficinaComPneus(texto: string | null, pneusDaMedida: PneuParaOBot[], servicosAtivos: ServicoParaOBot[] = []): OficinaParaOBot {
  const medida = texto === null ? null : interpretarMedidaDoPneu(texto);
  return {
    nome: 'Borracharia do Zé',
    mensagemBoasVindas: null,
    mensagemForaDoHorario: null,
    avisoForaDoHorarioAtivo: true,
    temPneusCadastrados: true,
    servicosAtivos,
    pneusDaMedidaPedida: medida === null ? null : { medida, pneus: pneusDaMedida },
    agendamento: null,
    informacoes: INFORMACOES_SEM_CADASTRO,
  };
}

const OFICINA_SEM_PNEUS: OficinaParaOBot = {
  nome: 'Borracharia do Zé',
  mensagemBoasVindas: null,
  mensagemForaDoHorario: null,
  avisoForaDoHorarioAtivo: true,
  temPneusCadastrados: false,
  servicosAtivos: [],
  pneusDaMedidaPedida: null,
  agendamento: null,
  informacoes: INFORMACOES_SEM_CADASTRO,
};

function texto(conteudoTexto: string): MensagemParaOBot {
  return { tipo: 'text', conteudoTexto, idDaOpcaoEscolhida: null, recebidaEm: RECEBIDA_EM };
}

function clique(idDaOpcaoEscolhida: string): MensagemParaOBot {
  return { tipo: 'interactive', conteudoTexto: 'Opção', idDaOpcaoEscolhida, recebidaEm: RECEBIDA_EM };
}

function exigirBotoes(conteudo: ConteudoDaMensagem) {
  if (conteudo.tipo !== 'botoes') {
    throw new Error(`esperava botões, veio ${conteudo.tipo}`);
  }
  return conteudo;
}

function exigirLista(conteudo: ConteudoDaMensagem) {
  if (conteudo.tipo !== 'lista') {
    throw new Error(`esperava uma lista, veio ${conteudo.tipo}`);
  }
  return conteudo;
}

function digitar(conteudoTexto: string, pneusDaMedida: PneuParaOBot[], conversa = CONVERSA_AGUARDANDO_MEDIDA): RespostaDoBot {
  return responderMensagemDoBot({ mensagem: texto(conteudoTexto), conversa, oficina: oficinaComPneus(conteudoTexto, pneusDaMedida) });
}

function conferirLimitesDosBotoes(conteudo: ConteudoDaMensagem): void {
  const mensagem = exigirBotoes(conteudo);
  assert.ok([...mensagem.corpo].length <= LIMITES_DO_WHATSAPP.corpoComBotoes, `corpo com ${[...mensagem.corpo].length} caracteres`);
  assert.ok(mensagem.botoes.length <= LIMITES_DO_WHATSAPP.quantidadeDeBotoes);
  for (const botao of mensagem.botoes) {
    assert.ok([...botao.titulo].length <= LIMITES_DO_WHATSAPP.tituloDoBotao, botao.titulo);
  }
  assert.doesNotThrow(() => montarCorpoDeBotoes('5511999998888', mensagem));
}

describe('bot: consulta de pneu por medida (#12)', () => {
  describe('interpretarMedidaDoPneu', () => {
    it('aceita os formatos comuns de carro, com texto em volta e índice de carga no fim', () => {
      const medida175 = { largura: 175, perfil: 65, aro: 14 };
      const formatos = [
        '175/65 R14',
        '175/65R14',
        '175/65r14',
        '175 65 14',
        '175-65-14',
        '175/65/14',
        '175 65 r14',
        '175/65 ZR14',
        '175.65.14',
        'tem pneu 175/65 r14 ?',
        'preciso de 4 pneus 175 65 14',
        '175/65 R14 82T',
      ];
      for (const formato of formatos) {
        assert.deepEqual(interpretarMedidaDoPneu(formato), medida175, formato);
      }
    });

    it('aceita medidas de moto', () => {
      assert.deepEqual(interpretarMedidaDoPneu('90/90-18'), { largura: 90, perfil: 90, aro: 18 });
      assert.deepEqual(interpretarMedidaDoPneu('100/80 17'), { largura: 100, perfil: 80, aro: 17 });
    });

    it('recusa medida incompleta, texto sem medida, telefone e números soltos', () => {
      for (const textoSemMedida of ['175/65', 'aro 14', '175', 'quanto custa um pneu?', '11999990000', 'amanhã às 14', '', 'dia 15 às 14h30']) {
        assert.equal(interpretarMedidaDoPneu(textoSemMedida), null, textoSemMedida);
      }
    });

    it('limites das faixas do cadastro (largura 70–400, perfil 20–100, aro 10–26)', () => {
      assert.equal(interpretarMedidaDoPneu('69/65 R14'), null);
      assert.deepEqual(interpretarMedidaDoPneu('70/65 R14'), { largura: 70, perfil: 65, aro: 14 });
      assert.deepEqual(interpretarMedidaDoPneu('400/65 R14'), { largura: 400, perfil: 65, aro: 14 });
      assert.equal(interpretarMedidaDoPneu('401/65 R14'), null);
      assert.equal(interpretarMedidaDoPneu('175/19 R14'), null);
      assert.deepEqual(interpretarMedidaDoPneu('175/20 R14'), { largura: 175, perfil: 20, aro: 14 });
      assert.deepEqual(interpretarMedidaDoPneu('175/100 R14'), { largura: 175, perfil: 100, aro: 14 });
      assert.equal(interpretarMedidaDoPneu('175/101 R14'), null);
      assert.equal(interpretarMedidaDoPneu('175/65 R9'), null);
      assert.equal(interpretarMedidaDoPneu('175/65 R09'), null);
      assert.deepEqual(interpretarMedidaDoPneu('175/65 R10'), { largura: 175, perfil: 65, aro: 10 });
      assert.deepEqual(interpretarMedidaDoPneu('175/65 R26'), { largura: 175, perfil: 65, aro: 26 });
      assert.equal(interpretarMedidaDoPneu('175/65 R27'), null);
    });

    it('pega a primeira medida válida do texto', () => {
      assert.deepEqual(interpretarMedidaDoPneu('185/60 R15 ou 175/65 R14'), { largura: 185, perfil: 60, aro: 15 });
      assert.deepEqual(interpretarMedidaDoPneu('dia 12 10 15, pneu 175/65 R14'), { largura: 175, perfil: 65, aro: 14 });
    });
  });

  describe('pedido da medida', () => {
    it('menu:pneus pede a medida, com o botão Menu, na etapa aguardando_medida_do_pneu', () => {
      const resposta = responderMensagemDoBot({ mensagem: clique(IDS_DO_MENU.pneus), conversa: CONVERSA_NO_MENU, oficina: oficinaComPneus(null, []) });
      const mensagem = exigirBotoes(resposta.conteudo);
      assert.equal(mensagem.corpo, 'Qual a medida do pneu? 🛞 Ela fica escrita na lateral, ex.: 175/65 R14');
      assert.equal(mensagem.corpo, TEXTO_PEDIDO_DA_MEDIDA);
      assert.deepEqual(mensagem.botoes, [{ id: 'menu:inicio', titulo: 'Menu' }]);
      assert.equal(resposta.novaEtapa, ETAPA_AGUARDANDO_MEDIDA_DO_PNEU);
      assert.deepEqual(resposta.novoContexto, {});
      conferirLimitesDosBotoes(resposta.conteudo);
    });

    it('pneus:outra também pede a medida, em qualquer etapa', () => {
      const conversa = { etapaAtual: ETAPA_RESULTADO_DO_PNEU, contextoEtapa: { largura: 175, perfil: 65, aro: 14 }, mensagemAnteriorDoClienteEm: null, avisoForaDoHorarioEm: null };
      const resposta = responderMensagemDoBot({ mensagem: clique('pneus:outra'), conversa, oficina: oficinaComPneus(null, []) });
      assert.equal(exigirBotoes(resposta.conteudo).corpo, TEXTO_PEDIDO_DA_MEDIDA);
      assert.equal(resposta.novaEtapa, ETAPA_AGUARDANDO_MEDIDA_DO_PNEU);
    });

    it('oficina sem pneus cadastrados (lista antiga): aviso com o menu', () => {
      for (const idDaOpcao of [IDS_DO_MENU.pneus, 'pneus:outra']) {
        const resposta = responderMensagemDoBot({ mensagem: clique(idDaOpcao), conversa: CONVERSA_NO_MENU, oficina: OFICINA_SEM_PNEUS });
        const lista = exigirLista(resposta.conteudo);
        assert.equal(lista.corpo, 'No momento não temos pneus para consulta por aqui.');
        assert.equal(lista.corpo, TEXTO_SEM_PNEUS_CADASTRADOS);
        assert.equal(resposta.novaEtapa, ETAPA_MENU);
      }
    });
  });

  describe('resultado da consulta', () => {
    it('1 pneu em estoque: corpo com a medida e a linha do pneu, botões e etapa resultado_do_pneu', () => {
      const resposta = digitar('175/65 R14', [{ marca: 'Pirelli', precoCentavos: 35000, quantidade: 4 }]);
      const mensagem = exigirBotoes(resposta.conteudo);
      assert.equal(mensagem.corpo, 'Temos o pneu 175/65 R14:\n• Pirelli: R$ 350,00 (4 em estoque)');
      assert.deepEqual(mensagem.botoes, BOTOES_DO_RESULTADO);
      assert.equal(resposta.novaEtapa, ETAPA_RESULTADO_DO_PNEU);
      assert.deepEqual(resposta.novoContexto, { largura: 175, perfil: 65, aro: 14 });
      conferirLimitesDosBotoes(resposta.conteudo);
    });

    it('3 pneus: por preço crescente e depois marca; sem marca vira "Sem marca"; zerados não aparecem', () => {
      const resposta = digitar('quero 175 65 14', [
        { marca: 'Pirelli', precoCentavos: 35000, quantidade: 4 },
        { marca: null, precoCentavos: 28000, quantidade: 1 },
        { marca: 'Goodyear', precoCentavos: 35000, quantidade: 2 },
        { marca: 'Michelin', precoCentavos: 30000, quantidade: 0 },
      ]);
      assert.equal(
        exigirBotoes(resposta.conteudo).corpo,
        [
          'Temos o pneu 175/65 R14:',
          '• Sem marca: R$ 280,00 (1 em estoque)',
          '• Goodyear: R$ 350,00 (2 em estoque)',
          '• Pirelli: R$ 350,00 (4 em estoque)',
        ].join('\n'),
      );
    });

    it('12 pneus em estoque: 10 linhas e "e mais 2 opções"', () => {
      const pneus = Array.from({ length: 12 }, (_valor, posicao) => ({
        marca: `Marca ${String(posicao + 1).padStart(2, '0')}`,
        precoCentavos: 20000 + posicao * 1000,
        quantidade: 3,
      }));
      const corpo = exigirBotoes(digitar('175/65 R14', pneus).conteudo).corpo;
      const linhas = corpo.split('\n');
      assert.equal(linhas.length, 12);
      assert.equal(linhas.filter((linha) => linha.startsWith('• ')).length, 10);
      assert.equal(linhas[10], '• Marca 10: R$ 290,00 (3 em estoque)');
      assert.equal(linhas[11], 'e mais 2 opções. Fale com um atendente para ver todas.');
    });

    it('11 pneus: "e mais 1 opção" no singular', () => {
      const pneus = Array.from({ length: 11 }, (_valor, posicao) => ({ marca: `Marca ${posicao + 1}`, precoCentavos: 20000 + posicao, quantidade: 1 }));
      assert.ok(exigirBotoes(digitar('175/65 R14', pneus).conteudo).corpo.endsWith('\ne mais 1 opção. Fale com um atendente para ver todas.'));
    });

    it('marcas longas: o corpo nunca passa de 1024 e o "e mais X" conta os cortados', () => {
      const pneus = Array.from({ length: 10 }, (_valor, posicao) => ({
        marca: `${'M'.repeat(150)} ${posicao + 1}`,
        precoCentavos: 20000 + posicao * 1000,
        quantidade: 1,
      }));
      const resposta = digitar('175/65 R14', pneus);
      const corpo = exigirBotoes(resposta.conteudo).corpo;
      const linhasDePneu = corpo.split('\n').filter((linha) => linha.startsWith('• '));
      assert.ok(linhasDePneu.length < 10);
      assert.ok(corpo.endsWith(`e mais ${10 - linhasDePneu.length} opções. Fale com um atendente para ver todas.`), corpo.slice(-80));
      conferirLimitesDosBotoes(resposta.conteudo);
    });

    it('só pneus zerados na medida: "não temos em estoque", com os mesmos botões', () => {
      const resposta = digitar('175/65 R14', [{ marca: 'Pirelli', precoCentavos: 35000, quantidade: 0 }]);
      const mensagem = exigirBotoes(resposta.conteudo);
      assert.equal(mensagem.corpo, 'No momento não temos o pneu 175/65 R14 em estoque.');
      assert.deepEqual(mensagem.botoes, BOTOES_DO_RESULTADO);
      assert.equal(resposta.novaEtapa, ETAPA_RESULTADO_DO_PNEU);
      assert.deepEqual(resposta.novoContexto, { largura: 175, perfil: 65, aro: 14 });
    });

    it('medida sem cadastro na oficina: "não temos em estoque"', () => {
      const resposta = digitar('205/55 R16', []);
      assert.equal(exigirBotoes(resposta.conteudo).corpo, 'No momento não temos o pneu 205/55 R16 em estoque.');
    });

    it('medida digitada no menu (ou em outra etapa, ou na primeira mensagem) responde direto', () => {
      const pneus = [{ marca: 'Pirelli', precoCentavos: 35000, quantidade: 4 }];
      for (const conversa of [CONVERSA_NO_MENU, { etapaAtual: ETAPA_ESCOLHENDO_SERVICO, contextoEtapa: {}, mensagemAnteriorDoClienteEm: null, avisoForaDoHorarioEm: null }, { etapaAtual: null, contextoEtapa: {}, mensagemAnteriorDoClienteEm: null, avisoForaDoHorarioEm: null }]) {
        const resposta = digitar('tem 175/65 r14?', pneus, conversa);
        assert.equal(exigirBotoes(resposta.conteudo).corpo, 'Temos o pneu 175/65 R14:\n• Pirelli: R$ 350,00 (4 em estoque)', String(conversa.etapaAtual));
        assert.equal(resposta.novaEtapa, ETAPA_RESULTADO_DO_PNEU);
      }
    });

    it('sem os pneus da medida carregados, a função acusa dados incompletos', () => {
      const oficinaSemCarga = { ...oficinaComPneus(null, []) };
      assert.throws(
        () => responderMensagemDoBot({ mensagem: texto('175/65 R14'), conversa: CONVERSA_NO_MENU, oficina: oficinaSemCarga }),
        /pneus da medida digitada não foram carregados/,
      );
    });
  });

  describe('outras mensagens', () => {
    it('texto que não é medida na etapa de pedido: repete o pedido com "Falar com atendente" e "Menu"', () => {
      for (const textoSemMedida of ['não sei', '175/65', 'aro 14']) {
        const resposta = digitar(textoSemMedida, []);
        const mensagem = exigirBotoes(resposta.conteudo);
        assert.equal(mensagem.corpo, 'Não consegui entender a medida 😅 Digite como está na lateral do pneu, ex.: 175/65 R14');
        assert.equal(mensagem.corpo, TEXTO_MEDIDA_NAO_ENTENDIDA);
        assert.deepEqual(mensagem.botoes, [
          { id: 'menu:atendente', titulo: 'Falar com atendente' },
          { id: 'menu:inicio', titulo: 'Menu' },
        ]);
        assert.equal(resposta.novaEtapa, ETAPA_AGUARDANDO_MEDIDA_DO_PNEU);
        conferirLimitesDosBotoes(resposta.conteudo);
      }
    });

    it('figurinha na etapa de pedido também repete o pedido', () => {
      const resposta = responderMensagemDoBot({
        mensagem: { tipo: 'sticker', conteudoTexto: null, idDaOpcaoEscolhida: null, recebidaEm: RECEBIDA_EM },
        conversa: CONVERSA_AGUARDANDO_MEDIDA,
        oficina: oficinaComPneus(null, []),
      });
      assert.equal(exigirBotoes(resposta.conteudo).corpo, TEXTO_MEDIDA_NAO_ENTENDIDA);
    });

    it('saudação na etapa de pedido volta ao menu com as boas-vindas', () => {
      const resposta = digitar('Oi!', []);
      assert.equal(exigirLista(resposta.conteudo).corpo, mensagemDeBoasVindasPadrao('Borracharia do Zé'));
      assert.equal(resposta.novaEtapa, ETAPA_MENU);
    });

    it('cliques na etapa de pedido seguem o id (menu:inicio, menu:atendente, id desconhecido)', () => {
      const oficina = oficinaComPneus(null, []);
      const menu = responderMensagemDoBot({ mensagem: clique(IDS_DO_MENU.inicio), conversa: CONVERSA_AGUARDANDO_MEDIDA, oficina });
      assert.equal(exigirLista(menu.conteudo).corpo, 'Como posso ajudar?');
      const atendente = responderMensagemDoBot({ mensagem: clique(IDS_DO_MENU.atendente), conversa: CONVERSA_AGUARDANDO_MEDIDA, oficina });
      assert.equal(exigirLista(atendente.conteudo).corpo, TEXTO_DA_OPCAO_EM_CONSTRUCAO);
      const desconhecido = responderMensagemDoBot({ mensagem: clique('pneus:qualquer'), conversa: CONVERSA_AGUARDANDO_MEDIDA, oficina });
      assert.equal(exigirLista(desconhecido.conteudo).corpo, TEXTO_NAO_ENTENDI);
    });

    it('oficina sem pneus cadastrados ignora a medida digitada (segue o caminho de sempre)', () => {
      const noMenu = responderMensagemDoBot({ mensagem: texto('175/65 R14'), conversa: CONVERSA_NO_MENU, oficina: OFICINA_SEM_PNEUS });
      assert.equal(exigirLista(noMenu.conteudo).corpo, TEXTO_NAO_ENTENDI);
      const primeiraMensagem = responderMensagemDoBot({ mensagem: texto('175/65 R14'), conversa: { etapaAtual: null, contextoEtapa: {}, mensagemAnteriorDoClienteEm: null, avisoForaDoHorarioEm: null }, oficina: OFICINA_SEM_PNEUS });
      assert.equal(exigirLista(primeiraMensagem.conteudo).corpo, mensagemDeBoasVindasPadrao('Borracharia do Zé'));
    });

    it('oficina que apagou os pneus com o cliente na etapa de pedido: aviso com o menu', () => {
      const resposta = responderMensagemDoBot({ mensagem: texto('não sei'), conversa: CONVERSA_AGUARDANDO_MEDIDA, oficina: OFICINA_SEM_PNEUS });
      assert.equal(exigirLista(resposta.conteudo).corpo, TEXTO_SEM_PNEUS_CADASTRADOS);
      assert.equal(resposta.novaEtapa, ETAPA_MENU);
    });

    it('o fluxo de preços (#11) continua: menu:precos na etapa de pedido abre a lista de serviços', () => {
      const servico: ServicoParaOBot = { id: '00000000-0000-4000-8000-000000000001', nome: 'Alinhamento', descricao: null, tipoPreco: 'fixo', precoCentavos: 8000, duracaoEstimadaMinutos: null };
      const resposta = responderMensagemDoBot({ mensagem: clique(IDS_DO_MENU.precos), conversa: CONVERSA_AGUARDANDO_MEDIDA, oficina: oficinaComPneus(null, [], [servico]) });
      assert.equal(exigirLista(resposta.conteudo).corpo, TEXTO_DA_LISTA_DE_SERVICOS);
      assert.equal(resposta.novaEtapa, ETAPA_ESCOLHENDO_SERVICO);
    });
  });
});
