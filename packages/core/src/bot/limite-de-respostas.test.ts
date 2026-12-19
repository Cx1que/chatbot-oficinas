import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ETAPA_RESULTADO_DO_PNEU } from './fluxo-pneus.ts';
import { decidirRespostaDoBot, limitePermiteRespostaDoFluxo, TEXTO_DE_ENCAMINHAMENTO_PELO_LIMITE, type DecisaoDoBot } from './limite-de-respostas.ts';
import {
  ETAPA_MENU,
  INTERVALO_PARA_RECOMECAR_A_CONVERSA_EM_HORAS,
  mensagemDeBoasVindasPadrao,
  responderMensagemDoBot,
  type EntradaDoBot,
} from './responder-mensagem-do-bot.ts';

const RECEBIDA_EM = new Date('2026-12-14T12:00:00Z');
const UM_MINUTO = 60 * 1000;
const DOZE_HORAS = INTERVALO_PARA_RECOMECAR_A_CONVERSA_EM_HORAS * 60 * UM_MINUTO;
const HA_5_MINUTOS = new Date(RECEBIDA_EM.getTime() - 5 * UM_MINUTO);
const HA_12H01 = new Date(RECEBIDA_EM.getTime() - DOZE_HORAS - UM_MINUTO);

/** Cliente no meio de uma consulta de pneu, pedindo o menu ("oi"). */
function entrada(mensagemAnteriorDoClienteEm: Date | null = HA_5_MINUTOS): EntradaDoBot {
  return {
    mensagem: { tipo: 'text', conteudoTexto: 'oi', idDaOpcaoEscolhida: null, recebidaEm: RECEBIDA_EM },
    conversa: {
      etapaAtual: ETAPA_RESULTADO_DO_PNEU,
      contextoEtapa: { largura: 175, perfil: 65, aro: 14 },
      mensagemAnteriorDoClienteEm,
      avisoForaDoHorarioEm: null,
    },
    oficina: {
      nome: 'Borracharia do Zé',
      mensagemBoasVindas: null,
      mensagemForaDoHorario: null,
      avisoForaDoHorarioAtivo: true,
      temPneusCadastrados: false,
      servicosAtivos: [],
      pneusDaMedidaPedida: null,
      agendamento: null,
      informacoes: { endereco: null, formasPagamento: null, fusoHorario: 'America/Sao_Paulo', semana: { dias: [] }, bloqueiosDosProximosDias: [] },
    },
  };
}

function decidir(quantidadeRespostasBot: number, limiteRespostasBotPorConversa = 30, mensagemAnteriorDoClienteEm?: Date | null): DecisaoDoBot {
  return decidirRespostaDoBot(entrada(mensagemAnteriorDoClienteEm), { quantidadeRespostasBot, limiteRespostasBotPorConversa });
}

function respostaNormal(): DecisaoDoBot {
  return decidirRespostaDoBot(entrada(), { quantidadeRespostasBot: 0, limiteRespostasBotPorConversa: 30 });
}

describe('decidirRespostaDoBot: limite de respostas por conversa (#18)', () => {
  it('abaixo do limite - 1: a resposta do fluxo, e a contagem sobe 1', () => {
    for (const quantidade of [0, 1, 27, 28]) {
      assert.deepEqual(decidir(quantidade), {
        responde: true,
        resposta: responderMensagemDoBot(entrada()),
        novaQuantidadeRespostasBot: quantidade + 1,
      });
    }
    const decisao = respostaNormal();
    assert.ok(decisao.responde);
    assert.equal(decisao.resposta.novaEtapa, ETAPA_MENU);
    assert.equal(decisao.resposta.conteudo.tipo === 'lista' && decisao.resposta.conteudo.corpo, mensagemDeBoasVindasPadrao('Borracharia do Zé'));
  });

  it('29ª resposta com limite 30: o encaminhamento em texto simples, sem mudar a etapa nem o contexto', () => {
    assert.deepEqual(decidir(29), {
      responde: true,
      resposta: {
        conteudo: { tipo: 'texto', texto: 'Vou chamar alguém da oficina para continuar o seu atendimento 🙂' },
        novaEtapa: ETAPA_RESULTADO_DO_PNEU,
        novoContexto: { largura: 175, perfil: 65, aro: 14 },
        avisoForaDoHorarioDado: false,
      },
      novaQuantidadeRespostasBot: 30,
    });
    assert.equal(TEXTO_DE_ENCAMINHAMENTO_PELO_LIMITE, 'Vou chamar alguém da oficina para continuar o seu atendimento 🙂');
  });

  it('a partir do limite: não responde', () => {
    for (const quantidade of [30, 31, 100]) {
      assert.deepEqual(decidir(quantidade), { responde: false }, String(quantidade));
    }
  });

  it('limite personalizado (5): 3 → normal, 4 → encaminhamento, 5 → silêncio', () => {
    assert.deepEqual(decidir(3, 5), { responde: true, resposta: responderMensagemDoBot(entrada()), novaQuantidadeRespostasBot: 4 });
    const encaminhamento = decidir(4, 5);
    assert.ok(encaminhamento.responde);
    assert.deepEqual(encaminhamento.resposta.conteudo, { tipo: 'texto', texto: TEXTO_DE_ENCAMINHAMENTO_PELO_LIMITE });
    assert.equal(encaminhamento.novaQuantidadeRespostasBot, 5);
    assert.deepEqual(decidir(5, 5), { responde: false });
  });

  it('conversa recomeçada (mais de 12h): a contagem zera e a resposta do recomeço conta como 1', () => {
    assert.deepEqual(decidir(30, 30, HA_12H01), {
      responde: true,
      resposta: responderMensagemDoBot(entrada(HA_12H01)),
      novaQuantidadeRespostasBot: 1,
    });
    assert.deepEqual(decidir(30, 30, HA_5_MINUTOS), { responde: false });
  });
});

describe('limitePermiteRespostaDoFluxo (#13: o worker só grava o agendamento se o cliente vai receber a resposta do fluxo)', () => {
  function permite(quantidadeRespostasBot: number, limiteRespostasBotPorConversa = 30, mensagemAnteriorDoClienteEm: Date | null = HA_5_MINUTOS): boolean {
    const { mensagem, conversa } = entrada(mensagemAnteriorDoClienteEm);
    return limitePermiteRespostaDoFluxo(mensagem, conversa, { quantidadeRespostasBot, limiteRespostasBotPorConversa });
  }

  it('igual a decidirRespostaDoBot: true só quando a resposta é a do fluxo', () => {
    for (const [quantidade, limite] of [[0, 30], [28, 30], [29, 30], [30, 30], [3, 5], [4, 5], [5, 5]] as const) {
      const decisao = decidir(quantidade, limite);
      const respostaDoFluxo = decisao.responde && decisao.resposta.conteudo.tipo !== 'texto';
      assert.equal(permite(quantidade, limite), respostaDoFluxo, `${quantidade} de ${limite}`);
    }
  });

  it('conversa recomeçada (mais de 12h): a contagem zera', () => {
    assert.equal(permite(30, 30, HA_12H01), true);
  });
});
