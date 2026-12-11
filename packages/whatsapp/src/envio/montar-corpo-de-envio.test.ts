import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ErroDeLimiteDoWhatsapp,
  montarCorpoDeBotoes,
  montarCorpoDeLista,
  montarCorpoDeTexto,
} from './montar-corpo-de-envio.ts';
import type { MensagemComBotoes, MensagemComLista } from './tipos-envio.ts';

const TELEFONE = '5511988887777';

function esperarErroDeLimite(montar: () => unknown, trechoDaMensagem: RegExp): void {
  assert.throws(montar, (erro: unknown) => {
    assert.ok(erro instanceof ErroDeLimiteDoWhatsapp, `esperava ErroDeLimiteDoWhatsapp, veio ${String(erro)}`);
    assert.match(erro.message, trechoDaMensagem);
    return true;
  });
}

const BOTOES_VALIDOS: MensagemComBotoes = {
  corpo: 'Escolha uma opção',
  botoes: [
    { id: 'agendar', titulo: 'Agendar' },
    { id: 'precos', titulo: 'Preços' },
  ],
};

const LISTA_VALIDA: MensagemComLista = {
  corpo: 'Nossos serviços',
  textoDoBotao: 'Ver serviços',
  secoes: [
    {
      titulo: 'Borracharia',
      linhas: [
        { id: 'conserto', titulo: 'Conserto de pneu', descricao: 'A partir de R$ 30' },
        { id: 'calibragem', titulo: 'Calibragem' },
      ],
    },
  ],
};

describe('montarCorpoDeTexto', () => {
  it('monta o corpo no formato da Cloud API', () => {
    assert.deepEqual(montarCorpoDeTexto(TELEFONE, 'Olá!'), {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: TELEFONE,
      type: 'text',
      text: { body: 'Olá!' },
    });
  });

  it('recusa texto vazio e acima de 4096 caracteres (conta emoji como um caractere)', () => {
    esperarErroDeLimite(() => montarCorpoDeTexto(TELEFONE, '   '), /não pode ficar vazio/);
    esperarErroDeLimite(() => montarCorpoDeTexto(TELEFONE, 'a'.repeat(4097)), /4097 caracteres; o limite do WhatsApp é 4096/);
    assert.doesNotThrow(() => montarCorpoDeTexto(TELEFONE, '🚗'.repeat(4096)));
  });
});

describe('montarCorpoDeBotoes', () => {
  it('monta o corpo interactive "button" no formato da Cloud API', () => {
    assert.deepEqual(montarCorpoDeBotoes(TELEFONE, BOTOES_VALIDOS), {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: TELEFONE,
      type: 'interactive',
      interactive: {
        type: 'button',
        body: { text: 'Escolha uma opção' },
        action: {
          buttons: [
            { type: 'reply', reply: { id: 'agendar', title: 'Agendar' } },
            { type: 'reply', reply: { id: 'precos', title: 'Preços' } },
          ],
        },
      },
    });
  });

  it('recusa mais de 3 botões ou nenhum', () => {
    const quatroBotoes = ['a', 'b', 'c', 'd'].map((letra) => ({ id: letra, titulo: letra }));
    esperarErroDeLimite(() => montarCorpoDeBotoes(TELEFONE, { corpo: 'x', botoes: quatroBotoes }), /4 botões; o WhatsApp aceita de 1 a 3/);
    esperarErroDeLimite(() => montarCorpoDeBotoes(TELEFONE, { corpo: 'x', botoes: [] }), /0 botões/);
  });

  it('recusa título de botão com mais de 20 caracteres', () => {
    esperarErroDeLimite(
      () => montarCorpoDeBotoes(TELEFONE, { corpo: 'x', botoes: [{ id: 'longo', titulo: 'a'.repeat(21) }] }),
      /21 caracteres; o limite do WhatsApp é 20/,
    );
  });

  it('recusa ids e títulos repetidos', () => {
    esperarErroDeLimite(
      () => montarCorpoDeBotoes(TELEFONE, { corpo: 'x', botoes: [{ id: 'mesmo', titulo: 'Um' }, { id: 'mesmo', titulo: 'Dois' }] }),
      /Id de botão repetido: "mesmo"/,
    );
    esperarErroDeLimite(
      () => montarCorpoDeBotoes(TELEFONE, { corpo: 'x', botoes: [{ id: 'um', titulo: 'Igual' }, { id: 'dois', titulo: 'Igual' }] }),
      /Título de botão repetido: "Igual"/,
    );
  });

  it('recusa corpo com mais de 1024 caracteres', () => {
    esperarErroDeLimite(() => montarCorpoDeBotoes(TELEFONE, { ...BOTOES_VALIDOS, corpo: 'a'.repeat(1025) }), /limite do WhatsApp é 1024/);
  });
});

describe('montarCorpoDeLista', () => {
  it('monta o corpo interactive "list" no formato da Cloud API', () => {
    assert.deepEqual(montarCorpoDeLista(TELEFONE, LISTA_VALIDA), {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: TELEFONE,
      type: 'interactive',
      interactive: {
        type: 'list',
        body: { text: 'Nossos serviços' },
        action: {
          button: 'Ver serviços',
          sections: [
            {
              title: 'Borracharia',
              rows: [
                { id: 'conserto', title: 'Conserto de pneu', description: 'A partir de R$ 30' },
                { id: 'calibragem', title: 'Calibragem' },
              ],
            },
          ],
        },
      },
    });
  });

  it('recusa mais de 10 linhas somando todas as seções', () => {
    const seisLinhas = (prefixo: string) => Array.from({ length: 6 }, (_, posicao) => ({ id: `${prefixo}${posicao}`, titulo: `${prefixo}${posicao}` }));
    esperarErroDeLimite(
      () => montarCorpoDeLista(TELEFONE, { ...LISTA_VALIDA, secoes: [{ titulo: 'A', linhas: seisLinhas('a') }, { titulo: 'B', linhas: seisLinhas('b') }] }),
      /12 linhas no total; o WhatsApp aceita de 1 a 10/,
    );
  });

  it('recusa título de linha com mais de 24 caracteres e descrição com mais de 72', () => {
    esperarErroDeLimite(
      () => montarCorpoDeLista(TELEFONE, { ...LISTA_VALIDA, secoes: [{ titulo: 'A', linhas: [{ id: 'x', titulo: 'a'.repeat(25) }] }] }),
      /25 caracteres; o limite do WhatsApp é 24/,
    );
    esperarErroDeLimite(
      () => montarCorpoDeLista(TELEFONE, { ...LISTA_VALIDA, secoes: [{ titulo: 'A', linhas: [{ id: 'x', titulo: 'X', descricao: 'a'.repeat(73) }] }] }),
      /73 caracteres; o limite do WhatsApp é 72/,
    );
  });

  it('recusa ids de linha repetidos, mesmo em seções diferentes', () => {
    esperarErroDeLimite(
      () =>
        montarCorpoDeLista(TELEFONE, {
          ...LISTA_VALIDA,
          secoes: [
            { titulo: 'A', linhas: [{ id: 'repetido', titulo: 'Um' }] },
            { titulo: 'B', linhas: [{ id: 'repetido', titulo: 'Dois' }] },
          ],
        }),
      /Id de linha repetido: "repetido"/,
    );
  });

  it('recusa corpo acima de 4096, texto do botão acima de 20 e título de seção acima de 24', () => {
    esperarErroDeLimite(() => montarCorpoDeLista(TELEFONE, { ...LISTA_VALIDA, corpo: 'a'.repeat(4097) }), /limite do WhatsApp é 4096/);
    esperarErroDeLimite(() => montarCorpoDeLista(TELEFONE, { ...LISTA_VALIDA, textoDoBotao: 'a'.repeat(21) }), /limite do WhatsApp é 20/);
    esperarErroDeLimite(
      () => montarCorpoDeLista(TELEFONE, { ...LISTA_VALIDA, secoes: [{ titulo: 'a'.repeat(25), linhas: [{ id: 'x', titulo: 'X' }] }] }),
      /limite do WhatsApp é 24/,
    );
  });
});
