import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { extrairEventosDoWebhook } from './extrair-eventos.ts';

function montarPayload(valorAlteracao: object): object {
  return {
    object: 'whatsapp_business_account',
    entry: [{ id: 'WABA_ID', changes: [{ field: 'messages', value: valorAlteracao }] }],
  };
}

const METADADOS = { display_phone_number: '5511900000000', phone_number_id: 'PHONE_ID_1' };

describe('extrairEventosDoWebhook', () => {
  it('extrai mensagem de texto com o nome do perfil do remetente', () => {
    const payload = montarPayload({
      messaging_product: 'whatsapp',
      metadata: METADADOS,
      contacts: [{ wa_id: '5511988887777', profile: { name: 'João' } }],
      messages: [{ id: 'wamid.1', from: '5511988887777', timestamp: '1796857580', type: 'text', text: { body: 'Oi' } }],
    });

    assert.deepEqual(extrairEventosDoWebhook(payload), [
      {
        tipoEvento: 'mensagem_recebida',
        phoneNumberId: 'PHONE_ID_1',
        telefoneWhatsapp: '5511988887777',
        nomePerfil: 'João',
        whatsappMessageId: 'wamid.1',
        tipo: 'text',
        conteudoTexto: 'Oi',
        idDaOpcaoEscolhida: null,
        recebidaEm: new Date(1796857580 * 1000),
      },
    ]);
  });

  it('usa o título do botão e da lista como texto e guarda o id da opção escolhida', () => {
    const payload = montarPayload({
      metadata: METADADOS,
      messages: [
        { id: 'wamid.2', from: '551199', type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'agendar', title: 'Agendar' } } },
        { id: 'wamid.3', from: '551199', type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: 'srv', title: 'Alinhamento' } } },
      ],
    });

    const textosEIds = extrairEventosDoWebhook(payload).map((evento) =>
      evento.tipoEvento === 'mensagem_recebida' ? [evento.conteudoTexto, evento.idDaOpcaoEscolhida] : null,
    );
    assert.deepEqual(textosEIds, [
      ['Agendar', 'agendar'],
      ['Alinhamento', 'srv'],
    ]);
  });

  it('traduz os status de entrega e ignora status desconhecidos', () => {
    const payload = montarPayload({
      metadata: METADADOS,
      statuses: [
        { id: 'wamid.9', status: 'delivered', timestamp: '1796857580' },
        { id: 'wamid.9', status: 'status_inventado', timestamp: '1796857580' },
      ],
    });

    assert.deepEqual(extrairEventosDoWebhook(payload), [
      {
        tipoEvento: 'status_entrega',
        phoneNumberId: 'PHONE_ID_1',
        whatsappMessageId: 'wamid.9',
        status: 'entregue',
        atualizadoEm: new Date(1796857580 * 1000),
      },
    ]);
  });

  it('devolve lista vazia para payloads que não são da Meta ou estão incompletos', () => {
    assert.deepEqual(extrairEventosDoWebhook(null), []);
    assert.deepEqual(extrairEventosDoWebhook({ object: 'page', entry: [] }), []);
    assert.deepEqual(extrairEventosDoWebhook(montarPayload({ messages: [{ id: 'sem-metadata' }] })), []);
    assert.deepEqual(extrairEventosDoWebhook(montarPayload({ metadata: METADADOS, messages: [{ from: '551199' }] })), []);
  });
});
