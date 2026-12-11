import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { EventoMensagemRecebida } from '@oficinabot/whatsapp';
import { montarRespostaEco } from './resposta-eco.ts';

function mensagemRecebida(alteracoes: Partial<EventoMensagemRecebida>): EventoMensagemRecebida {
  return {
    tipoEvento: 'mensagem_recebida',
    phoneNumberId: 'PHONE',
    telefoneWhatsapp: '5511900000000',
    nomePerfil: null,
    whatsappMessageId: 'wamid.x',
    tipo: 'text',
    conteudoTexto: 'Oi',
    idDaOpcaoEscolhida: null,
    recebidaEm: new Date(),
    ...alteracoes,
  };
}

describe('resposta eco (provisória, sai com a #10)', () => {
  it('texto comum: "Recebi: <texto>"', () => {
    assert.deepEqual(montarRespostaEco(mensagemRecebida({ conteudoTexto: 'Quanto custa?' })), { tipo: 'texto', texto: 'Recebi: Quanto custa?' });
  });

  it('"botoes" responde com 3 botões e "lista" com uma lista', () => {
    const botoes = montarRespostaEco(mensagemRecebida({ conteudoTexto: 'botoes' }));
    const lista = montarRespostaEco(mensagemRecebida({ conteudoTexto: ' Lista ' }));
    assert.ok(botoes.tipo === 'botoes');
    assert.equal(botoes.botoes.length, 3);
    assert.equal(lista.tipo, 'lista');
  });

  it('clique em botão ou lista: "Você escolheu: <título> (id: <id>)"', () => {
    const resposta = montarRespostaEco(mensagemRecebida({ tipo: 'interactive', conteudoTexto: 'Ver preços', idDaOpcaoEscolhida: 'eco-precos' }));
    assert.deepEqual(resposta, { tipo: 'texto', texto: 'Você escolheu: Ver preços (id: eco-precos)' });
  });
});
