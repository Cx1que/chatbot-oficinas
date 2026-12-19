import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { ConteudoDaMensagem } from '@oficinabot/whatsapp';
import { ETAPA_AGUARDANDO_MEDIDA_DO_PNEU, ETAPA_RESULTADO_DO_PNEU, interpretarMedidaDoPneu, TEXTO_MEDIDA_NAO_ENTENDIDA, TEXTO_PEDIDO_DA_MEDIDA } from './fluxo-pneus.ts';
import { ETAPA_ESCOLHENDO_SERVICO, TEXTO_DA_LISTA_DE_SERVICOS, type ServicoParaOBot } from './fluxo-precos.ts';
import { TEXTO_ESCOLHA_O_SERVICO_PARA_AGENDAR } from './fluxo-agendamento.ts';
import {
  ETAPA_MENU,
  IDS_DO_MENU,
  INTERVALO_PARA_RECOMECAR_A_CONVERSA_EM_HORAS,
  mensagemDeBoasVindasPadrao,
  responderMensagemDoBot,
  TEXTO_DA_OPCAO_EM_CONSTRUCAO,
  TEXTO_NAO_ENTENDI,
  type MensagemParaOBot,
  type OficinaParaOBot,
  type RespostaDoBot,
} from './responder-mensagem-do-bot.ts';

/** Oficina sem endereço, formas de pagamento nem horário cadastrados (#15). */
const INFORMACOES_SEM_CADASTRO = { endereco: null, formasPagamento: null, fusoHorario: 'America/Sao_Paulo', semana: { dias: [] }, bloqueiosDosProximosDias: [] };

const RECEBIDA_EM = new Date('2026-12-14T12:00:00Z');
const UM_MINUTO = 60 * 1000;
const DOZE_HORAS = INTERVALO_PARA_RECOMECAR_A_CONVERSA_EM_HORAS * 60 * UM_MINUTO;
const HA_11H59 = new Date(RECEBIDA_EM.getTime() - DOZE_HORAS + UM_MINUTO);
const HA_12H01 = new Date(RECEBIDA_EM.getTime() - DOZE_HORAS - UM_MINUTO);
const HA_5_MINUTOS = new Date(RECEBIDA_EM.getTime() - 5 * UM_MINUTO);
const BOAS_VINDAS = mensagemDeBoasVindasPadrao('Borracharia do Zé');

const SERVICO: ServicoParaOBot = {
  id: '00000000-0000-4000-8000-000000000001',
  nome: 'Alinhamento',
  descricao: null,
  tipoPreco: 'fixo',
  precoCentavos: 8000,
  duracaoEstimadaMinutos: 40,
};

/** Oficina com serviço e pneus, como carregarDadosParaOBot entrega para o texto da mensagem. */
function oficinaPara(mensagem: MensagemParaOBot, temPneusCadastrados = true): OficinaParaOBot {
  const medida = temPneusCadastrados && mensagem.idDaOpcaoEscolhida === null && mensagem.conteudoTexto !== null ? interpretarMedidaDoPneu(mensagem.conteudoTexto) : null;
  return {
    nome: 'Borracharia do Zé',
    mensagemBoasVindas: null,
    mensagemForaDoHorario: null,
    avisoForaDoHorarioAtivo: true,
    temPneusCadastrados,
    servicosAtivos: [SERVICO],
    pneusDaMedidaPedida: medida === null ? null : { medida, pneus: [{ marca: 'Pirelli', precoCentavos: 35000, quantidade: 4 }] },
    agendamento: null,
    informacoes: INFORMACOES_SEM_CADASTRO,
  };
}

function texto(conteudoTexto: string): MensagemParaOBot {
  return { tipo: 'text', conteudoTexto, idDaOpcaoEscolhida: null, recebidaEm: RECEBIDA_EM };
}

function clique(idDaOpcaoEscolhida: string): MensagemParaOBot {
  return { tipo: 'interactive', conteudoTexto: 'Opção', idDaOpcaoEscolhida, recebidaEm: RECEBIDA_EM };
}

function responder(
  mensagem: MensagemParaOBot,
  etapaAtual: string | null,
  mensagemAnteriorDoClienteEm: Date | null,
  temPneusCadastrados = true,
): RespostaDoBot {
  return responderMensagemDoBot({
    mensagem,
    conversa: { etapaAtual, contextoEtapa: {}, mensagemAnteriorDoClienteEm, avisoForaDoHorarioEm: null },
    oficina: oficinaPara(mensagem, temPneusCadastrados),
  });
}

function corpo(conteudo: ConteudoDaMensagem): string {
  return conteudo.tipo === 'texto' ? conteudo.texto : conteudo.corpo;
}

describe('bot: recomeço, saudações e palavras-chave (#97)', () => {
  describe('recomeço da conversa depois de 12h', () => {
    it('anterior há 11h59 não recomeça: texto livre no menu continua "não entendi"', () => {
      const resposta = responder(texto('meu carro está fazendo barulho'), ETAPA_MENU, HA_11H59);
      assert.equal(corpo(resposta.conteudo), TEXTO_NAO_ENTENDI);
    });

    it('anterior há 12h01 recomeça: texto livre recebe boas-vindas + menu', () => {
      const resposta = responder(texto('meu carro está fazendo barulho'), ETAPA_MENU, HA_12H01);
      assert.equal(corpo(resposta.conteudo), BOAS_VINDAS);
      assert.equal(resposta.conteudo.tipo, 'lista');
      assert.equal(resposta.novaEtapa, ETAPA_MENU);
      assert.deepEqual(resposta.novoContexto, {});
    });

    it('recomeço com medida: o resultado do pneu direto', () => {
      const resposta = responder(texto('tem 175/65 R14?'), ETAPA_MENU, HA_12H01);
      assert.equal(corpo(resposta.conteudo), 'Temos o pneu 175/65 R14:\n• Pirelli: R$ 350,00 (4 em estoque)');
      assert.equal(resposta.novaEtapa, ETAPA_RESULTADO_DO_PNEU);
    });

    it('recomeço com palavra-chave: a opção direto', () => {
      const resposta = responder(texto('quanto custa?'), ETAPA_MENU, HA_12H01);
      assert.equal(corpo(resposta.conteudo), TEXTO_DA_LISTA_DE_SERVICOS);
      assert.equal(resposta.novaEtapa, ETAPA_ESCOLHENDO_SERVICO);
    });

    it('recomeço com clique: o clique vale normalmente', () => {
      const resposta = responder(clique(IDS_DO_MENU.pneus), ETAPA_RESULTADO_DO_PNEU, HA_12H01);
      assert.equal(corpo(resposta.conteudo), TEXTO_PEDIDO_DA_MEDIDA);
    });

    it('recomeço na etapa aguardando_medida_do_pneu com texto livre: boas-vindas, e não "não consegui entender a medida"', () => {
      const recomecada = responder(texto('não sei'), ETAPA_AGUARDANDO_MEDIDA_DO_PNEU, HA_12H01);
      assert.equal(corpo(recomecada.conteudo), BOAS_VINDAS);
      assert.equal(recomecada.novaEtapa, ETAPA_MENU);
      const semRecomeco = responder(texto('não sei'), ETAPA_AGUARDANDO_MEDIDA_DO_PNEU, HA_11H59);
      assert.equal(corpo(semRecomeco.conteudo), TEXTO_MEDIDA_NAO_ENTENDIDA);
      assert.equal(semRecomeco.novaEtapa, ETAPA_AGUARDANDO_MEDIDA_DO_PNEU);
    });

    it('primeira mensagem (anterior null) continua igual: boas-vindas + menu', () => {
      const resposta = responder(texto('meu carro está fazendo barulho'), null, null);
      assert.equal(corpo(resposta.conteudo), BOAS_VINDAS);
      assert.equal(resposta.novaEtapa, ETAPA_MENU);
    });
  });

  describe('saudação no começo da mensagem', () => {
    it('"Oi, tudo bem?", "oiii", "Boa tarde pessoal", "E aí!" e "opa": boas-vindas + menu', () => {
      for (const mensagem of ['Oi, tudo bem?', 'oiii', 'Boa tarde pessoal', 'E aí!', 'opa']) {
        const resposta = responder(texto(mensagem), ETAPA_MENU, HA_5_MINUTOS);
        assert.equal(corpo(resposta.conteudo), BOAS_VINDAS, mensagem);
        assert.equal(resposta.novaEtapa, ETAPA_MENU);
      }
    });

    it('"Oi, quanto custa?" abre a lista de preços; "Bom dia, tem 175/65 R14?" responde o pneu', () => {
      assert.equal(corpo(responder(texto('Oi, quanto custa?'), ETAPA_MENU, HA_5_MINUTOS).conteudo), TEXTO_DA_LISTA_DE_SERVICOS);
      const pneu = responder(texto('Bom dia, tem 175/65 R14?'), ETAPA_MENU, HA_5_MINUTOS);
      assert.equal(pneu.novaEtapa, ETAPA_RESULTADO_DO_PNEU);
    });

    it('"oito" e "boato" não são saudação: "não entendi"', () => {
      for (const mensagem of ['oito', 'boato']) {
        assert.equal(corpo(responder(texto(mensagem), ETAPA_MENU, HA_5_MINUTOS).conteudo), TEXTO_NAO_ENTENDI, mensagem);
      }
    });

    it('na etapa de pedido da medida, "oi tudo bem" volta ao menu', () => {
      const resposta = responder(texto('oi tudo bem'), ETAPA_AGUARDANDO_MEDIDA_DO_PNEU, HA_5_MINUTOS);
      assert.equal(corpo(resposta.conteudo), BOAS_VINDAS);
      assert.equal(resposta.novaEtapa, ETAPA_MENU);
    });
  });

  describe('palavras-chave levam ao mesmo tratamento do clique', () => {
    it('cada opção: o mesmo conteúdo, etapa e contexto do clique na opção', () => {
      const textoPorOpcao = {
        atendente: 'quero falar com um atendente',
        pneus: 'vocês vendem pneu?',
        agendar: 'quero agendar',
        informacoes: 'qual o endereço?',
        precos: 'qual o preço?',
      } as const;
      for (const [opcao, mensagem] of Object.entries(textoPorOpcao)) {
        const porPalavraChave = responder(texto(mensagem), ETAPA_MENU, HA_5_MINUTOS);
        const porClique = responder(clique(IDS_DO_MENU[opcao as keyof typeof textoPorOpcao]), ETAPA_MENU, HA_5_MINUTOS);
        assert.deepEqual(porPalavraChave, porClique, mensagem);
      }
    });

    it('preços abre a lista (#11); pneus pede a medida (#12); agendar abre os serviços para agendar (#13)', () => {
      assert.equal(corpo(responder(texto('tabela'), ETAPA_MENU, HA_5_MINUTOS).conteudo), TEXTO_DA_LISTA_DE_SERVICOS);
      assert.equal(corpo(responder(texto('pneu'), ETAPA_MENU, HA_5_MINUTOS).conteudo), TEXTO_PEDIDO_DA_MEDIDA);
      assert.equal(corpo(responder(texto('marcar'), ETAPA_MENU, HA_5_MINUTOS).conteudo), TEXTO_ESCOLHA_O_SERVICO_PARA_AGENDAR);
    });

    it('"pneu" numa oficina sem pneus não leva a pneus: "não entendi"', () => {
      assert.equal(corpo(responder(texto('pneu'), ETAPA_MENU, HA_5_MINUTOS, false).conteudo), TEXTO_NAO_ENTENDI);
    });

    it('palavra-chave na etapa de pedido da medida também vale', () => {
      const resposta = responder(texto('quero falar com atendente'), ETAPA_AGUARDANDO_MEDIDA_DO_PNEU, HA_5_MINUTOS);
      assert.equal(corpo(resposta.conteudo), TEXTO_DA_OPCAO_EM_CONSTRUCAO);
    });

    it('texto sem palavra-chave continua "não entendi"', () => {
      assert.equal(corpo(responder(texto('meu carro está fazendo barulho'), ETAPA_MENU, HA_5_MINUTOS).conteudo), TEXTO_NAO_ENTENDI);
    });
  });
});
