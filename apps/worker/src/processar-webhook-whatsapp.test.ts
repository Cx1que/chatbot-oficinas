import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { criarPoolDeConexoes, type PoolDeConexoes } from '@oficinabot/banco';
import { processarWebhookWhatsapp } from './processar-webhook-whatsapp.ts';

// Teste de integração: precisa do Postgres do docker-compose com as migrações aplicadas.
describe('processarWebhookWhatsapp', { skip: !process.env.DATABASE_URL && 'DATABASE_URL não definida' }, () => {
  let pool: PoolDeConexoes;
  let oficinaId: string;
  // Valores únicos por execução: o teste não colide com dados de desenvolvimento.
  const phoneNumberId = `teste-${randomUUID()}`;
  const telefoneCliente = '5511988887777';

  function montarPayloadMensagem(whatsappMessageId: string, texto: string): object {
    return {
      object: 'whatsapp_business_account',
      entry: [
        {
          id: 'WABA_TESTE',
          changes: [
            {
              field: 'messages',
              value: {
                messaging_product: 'whatsapp',
                metadata: { display_phone_number: '5511900000000', phone_number_id: phoneNumberId },
                contacts: [{ wa_id: telefoneCliente, profile: { name: 'Cliente Teste' } }],
                messages: [
                  { id: whatsappMessageId, from: telefoneCliente, timestamp: '1796857580', type: 'text', text: { body: texto } },
                ],
              },
            },
          ],
        },
      ],
    };
  }

  function montarPayloadStatus(whatsappMessageId: string, statusMeta: string): object {
    return {
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: phoneNumberId },
                statuses: [{ id: whatsappMessageId, status: statusMeta, timestamp: '1796857600' }],
              },
            },
          ],
        },
      ],
    };
  }

  async function contarMensagens(whatsappMessageId: string): Promise<number> {
    const resultado = await pool.query<{ total: number }>(
      'SELECT count(*)::int AS total FROM mensagem WHERE whatsapp_message_id = $1',
      [whatsappMessageId],
    );
    return resultado.rows[0]!.total;
  }

  before(async () => {
    pool = criarPoolDeConexoes(process.env.DATABASE_URL!);
    const resultado = await pool.query<{ id: string }>(
      `INSERT INTO oficina (nome, nichos, whatsapp_phone_number_id) VALUES ('Oficina de Teste', '{mecanica}', $1) RETURNING id`,
      [phoneNumberId],
    );
    oficinaId = resultado.rows[0]!.id;
  });

  after(async () => {
    // Ordem inversa das chaves estrangeiras.
    for (const tabela of ['mensagem', 'conversa', 'cliente']) {
      await pool.query(`DELETE FROM ${tabela} WHERE oficina_id = $1`, [oficinaId]);
    }
    await pool.query('DELETE FROM oficina WHERE id = $1', [oficinaId]);
    await pool.end();
  });

  it('grava a mensagem, o cliente e a conversa com a janela de 24h', async () => {
    const whatsappMessageId = `wamid.${randomUUID()}`;

    const resumo = await processarWebhookWhatsapp(pool, montarPayloadMensagem(whatsappMessageId, 'Oi'));

    assert.equal(resumo.mensagensRegistradas, 1);
    const resultado = await pool.query(
      `SELECT mensagem.direcao, mensagem.autor, mensagem.conteudo_texto, cliente.nome,
              EXTRACT(EPOCH FROM conversa.janela_atendimento_expira_em - conversa.ultima_mensagem_em)::int
                AS segundos_de_janela
       FROM mensagem
       JOIN conversa ON conversa.id = mensagem.conversa_id
       JOIN cliente ON cliente.id = conversa.cliente_id
       WHERE mensagem.whatsapp_message_id = $1`,
      [whatsappMessageId],
    );
    const linha = resultado.rows[0];
    assert.equal(linha.direcao, 'entrada');
    assert.equal(linha.autor, 'cliente');
    assert.equal(linha.conteudo_texto, 'Oi');
    assert.equal(linha.nome, 'Cliente Teste');
    assert.equal(linha.segundos_de_janela, 24 * 60 * 60);
  });

  it('processa a mesma whatsapp_message_id uma vez só, em sequência', async () => {
    const whatsappMessageId = `wamid.${randomUUID()}`;
    const payload = montarPayloadMensagem(whatsappMessageId, 'Quanto custa o alinhamento?');

    const primeiroResumo = await processarWebhookWhatsapp(pool, payload);
    const segundoResumo = await processarWebhookWhatsapp(pool, payload);

    assert.equal(primeiroResumo.mensagensRegistradas, 1);
    assert.equal(segundoResumo.mensagensRegistradas, 0);
    assert.equal(segundoResumo.mensagensDuplicadas, 1);
    assert.equal(await contarMensagens(whatsappMessageId), 1);
  });

  it('processa a mesma whatsapp_message_id uma vez só, em paralelo', async () => {
    const whatsappMessageId = `wamid.${randomUUID()}`;
    const payload = montarPayloadMensagem(whatsappMessageId, 'Tem pneu 175/65 R14?');

    const resumos = await Promise.all(Array.from({ length: 5 }, () => processarWebhookWhatsapp(pool, payload)));

    const totalRegistradas = resumos.reduce((soma, resumo) => soma + resumo.mensagensRegistradas, 0);
    const totalDuplicadas = resumos.reduce((soma, resumo) => soma + resumo.mensagensDuplicadas, 0);
    assert.equal(totalRegistradas, 1);
    assert.equal(totalDuplicadas, 4);
    assert.equal(await contarMensagens(whatsappMessageId), 1);
  });

  it('mantém uma única conversa aberta e um único cliente para o mesmo telefone', async () => {
    const resultado = await pool.query<{ clientes: number; conversas_abertas: number }>(
      `SELECT (SELECT count(*)::int FROM cliente WHERE oficina_id = $1) AS clientes,
              (SELECT count(*)::int FROM conversa WHERE oficina_id = $1 AND encerrada_em IS NULL) AS conversas_abertas`,
      [oficinaId],
    );
    assert.deepEqual(resultado.rows[0], { clientes: 1, conversas_abertas: 1 });
  });

  it('ignora mensagens para um phone_number_id sem oficina', async () => {
    const whatsappMessageId = `wamid.${randomUUID()}`;
    const payload = montarPayloadMensagem(whatsappMessageId, 'Oi');
    const payloadDeOutroNumero = JSON.parse(JSON.stringify(payload).replaceAll(phoneNumberId, `inexistente-${randomUUID()}`));

    const resumo = await processarWebhookWhatsapp(pool, payloadDeOutroNumero);

    assert.equal(resumo.mensagensDeOficinaDesconhecida, 1);
    assert.equal(await contarMensagens(whatsappMessageId), 0);
  });

  it('o status de entrega só avança, mesmo chegando fora de ordem', async () => {
    const whatsappMessageId = `wamid.${randomUUID()}`;
    const conversa = await pool.query<{ id: string }>('SELECT id FROM conversa WHERE oficina_id = $1 LIMIT 1', [oficinaId]);
    await pool.query(
      `INSERT INTO mensagem (oficina_id, conversa_id, whatsapp_message_id, direcao, autor, tipo, status_entrega)
       VALUES ($1, $2, $3, 'saida', 'bot', 'text', 'enviada')`,
      [oficinaId, conversa.rows[0]!.id, whatsappMessageId],
    );

    const resumoLida = await processarWebhookWhatsapp(pool, montarPayloadStatus(whatsappMessageId, 'read'));
    const resumoEntregueAtrasado = await processarWebhookWhatsapp(pool, montarPayloadStatus(whatsappMessageId, 'delivered'));

    assert.equal(resumoLida.statusAtualizados, 1);
    assert.equal(resumoEntregueAtrasado.statusIgnorados, 1);
    const resultado = await pool.query('SELECT status_entrega FROM mensagem WHERE whatsapp_message_id = $1', [whatsappMessageId]);
    assert.equal(resultado.rows[0].status_entrega, 'lida');
  });
});
