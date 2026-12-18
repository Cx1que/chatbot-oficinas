import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { montarMensagemDoGrupo } from './agrupar-mensagens.ts';
import type { MensagemParaOBot } from './responder-mensagem-do-bot.ts';

const INICIO = new Date('2026-12-14T13:00:00Z');

function emSegundos(segundos: number): Date {
  return new Date(INICIO.getTime() + segundos * 1000);
}

function texto(conteudoTexto: string, segundos: number): MensagemParaOBot {
  return { tipo: 'text', conteudoTexto, idDaOpcaoEscolhida: null, recebidaEm: emSegundos(segundos) };
}

function clique(idDaOpcaoEscolhida: string | null, segundos: number): MensagemParaOBot {
  return { tipo: 'interactive', conteudoTexto: 'Opção', idDaOpcaoEscolhida, recebidaEm: emSegundos(segundos) };
}

function figurinha(segundos: number): MensagemParaOBot {
  return { tipo: 'sticker', conteudoTexto: null, idDaOpcaoEscolhida: null, recebidaEm: emSegundos(segundos) };
}

describe('montarMensagemDoGrupo (#18)', () => {
  it('uma mensagem só: ela mesma', () => {
    assert.deepEqual(montarMensagemDoGrupo([texto('oi', 0)]), texto('oi', 0));
  });

  it('textos: juntados com "\\n" numa mensagem de texto, com o instante da última', () => {
    assert.deepEqual(montarMensagemDoGrupo([texto('oi', 0), texto('tudo bem?', 1), texto('quanto custa?', 2)]), {
      tipo: 'text',
      conteudoTexto: 'oi\ntudo bem?\nquanto custa?',
      idDaOpcaoEscolhida: null,
      recebidaEm: emSegundos(2),
    });
  });

  it('clique por último: vale o clique', () => {
    assert.deepEqual(montarMensagemDoGrupo([texto('oi', 0), clique('menu:precos', 1)]), clique('menu:precos', 1));
  });

  it('clique antes e texto por último: só os textos, sem o título do clique', () => {
    assert.deepEqual(montarMensagemDoGrupo([clique(null, 0), texto('175/65', 1), figurinha(2), texto('R14', 3)]), {
      tipo: 'text',
      conteudoTexto: '175/65\nR14',
      idDaOpcaoEscolhida: null,
      recebidaEm: emSegundos(3),
    });
  });

  it('sem nenhum texto: vale a última', () => {
    assert.deepEqual(montarMensagemDoGrupo([figurinha(0), figurinha(1)]), figurinha(1));
  });

  it('grupo vazio: erro', () => {
    assert.throws(() => montarMensagemDoGrupo([]), /vazio/);
  });
});
