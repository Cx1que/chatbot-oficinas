import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { criarPoolDeConexoes, type PoolDeConexoes } from '@oficinabot/banco';
import { alterarBotAtivo } from '@oficinabot/core';
import type { CanalDeMensagens, DadosJobEnvioWhatsapp, DestinoDaMensagem } from '@oficinabot/whatsapp';
import { processarEnvioWhatsapp } from './processar-envio-whatsapp.ts';
import { processarWebhookWhatsapp } from './processar-webhook-whatsapp.ts';
import { criarResponderMensagem } from './responder-mensagem.ts';

const variaveisFaltando = !process.env.DATABASE_URL || !process.env.REDIS_URL;

// Integração: Postgres e Redis do docker-compose. Fila com nome único por execução.
describe('resposta e envio pelo worker', { skip: variaveisFaltando && 'DATABASE_URL ou REDIS_URL não definida' }, () => {
  const phoneNumberId = `teste-envio-${randomUUID()}`;
  const telefoneCliente = '5511966665555';
  let pool: PoolDeConexoes;
  let conexaoRedis: Redis;
  let filaDeEnvio: Queue<DadosJobEnvioWhatsapp>;
  let oficinaId: string;

  function montarPayloadDeTexto(whatsappMessageId: string, texto: string): object {
    return {
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: phoneNumberId },
                contacts: [{ wa_id: telefoneCliente, profile: { name: 'Cliente Envio' } }],
                messages: [
                  { id: whatsappMessageId, from: telefoneCliente, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: texto } },
                ],
              },
            },
          ],
        },
      ],
    };
  }

  /** Canal falso: guarda o que "enviou" e devolve um wamid novo. */
  function criarCanalFalso() {
    const envios: { destino: DestinoDaMensagem; texto: string }[] = [];
    const canal: CanalDeMensagens = {
      enviarTexto: async (destino, texto) => {
        envios.push({ destino, texto });
        return { whatsappMessageId: `wamid.teste-saida-${randomUUID()}` };
      },
      enviarBotoes: async (destino, mensagem) => {
        envios.push({ destino, texto: mensagem.corpo });
        return { whatsappMessageId: `wamid.teste-saida-${randomUUID()}` };
      },
      enviarLista: async (destino, mensagem) => {
        envios.push({ destino, texto: mensagem.corpo });
        return { whatsappMessageId: `wamid.teste-saida-${randomUUID()}` };
      },
    };
    return { canal, envios };
  }

  async function contarJobsNaFila(): Promise<number> {
    const contagem = await filaDeEnvio.getJobCounts('waiting', 'delayed', 'active', 'completed', 'failed');
    return Object.values(contagem).reduce((total, quantidade) => total + quantidade, 0);
  }

  async function buscarIdDaMensagemRecebida(whatsappMessageId: string): Promise<string> {
    const resultado = await pool.query<{ id: string }>('SELECT id FROM mensagem WHERE whatsapp_message_id = $1', [whatsappMessageId]);
    return resultado.rows[0]!.id;
  }

  before(async () => {
    pool = criarPoolDeConexoes(process.env.DATABASE_URL!);
    conexaoRedis = new Redis(process.env.REDIS_URL!, { maxRetriesPerRequest: null });
    filaDeEnvio = new Queue<DadosJobEnvioWhatsapp>(`teste-envio-whatsapp-${randomUUID()}`, { connection: conexaoRedis });
    const resultado = await pool.query<{ id: string }>(
      `INSERT INTO oficina (nome, nichos, whatsapp_phone_number_id) VALUES ('Oficina Envio Teste', '{borracharia}', $1) RETURNING id`,
      [phoneNumberId],
    );
    oficinaId = resultado.rows[0]!.id;
  });

  after(async () => {
    await filaDeEnvio.obliterate({ force: true });
    await filaDeEnvio.close();
    await conexaoRedis.quit();
    for (const tabela of ['mensagem', 'conversa', 'cliente']) {
      await pool.query(`DELETE FROM ${tabela} WHERE oficina_id = $1`, [oficinaId]);
    }
    await pool.query('DELETE FROM oficina WHERE id = $1', [oficinaId]);
    await pool.end();
  });

  it('mensagem registrada com o eco ligado gera exatamente um job de envio, com jobId determinístico', async () => {
    const whatsappMessageId = `wamid.${randomUUID()}`;
    const responder = criarResponderMensagem({ respostaEco: true, filaDeEnvio });

    const resumo = await processarWebhookWhatsapp(pool, montarPayloadDeTexto(whatsappMessageId, 'Oi'), responder);

    assert.equal(resumo.mensagensRegistradas, 1);
    assert.equal(resumo.respostasEnfileiradas, 1);
    assert.equal(await contarJobsNaFila(), 1);
    const mensagemRecebidaId = await buscarIdDaMensagemRecebida(whatsappMessageId);
    const job = await filaDeEnvio.getJob(`resposta-${mensagemRecebidaId}`);
    assert.ok(job, 'o job deveria ter o id resposta-<id da mensagem recebida>');
    assert.equal(job.data.oficinaId, oficinaId);
    assert.deepEqual(job.data.destino, { phoneNumberId, telefoneWhatsapp: telefoneCliente });
    assert.deepEqual(job.data.conteudo, { tipo: 'texto', texto: 'Recebi: Oi' });
    assert.equal(job.data.mensagemRecebidaId, mensagemRecebidaId);
  });

  it('mensagem duplicada não gera envio, e o mesmo jobId nunca vira dois jobs', async () => {
    const whatsappMessageId = `wamid.${randomUUID()}`;
    const responder = criarResponderMensagem({ respostaEco: true, filaDeEnvio })!;
    const payload = montarPayloadDeTexto(whatsappMessageId, 'Tem pneu aro 14?');
    const jobsAntes = await contarJobsNaFila();

    await processarWebhookWhatsapp(pool, payload, responder);
    const resumoDoReenvio = await processarWebhookWhatsapp(pool, payload, responder);

    assert.equal(resumoDoReenvio.mensagensDuplicadas, 1);
    assert.equal(resumoDoReenvio.respostasEnfileiradas, 0);
    assert.equal(await contarJobsNaFila(), jobsAntes + 1);

    // Mesmo que a resposta seja pedida de novo para a mesma mensagem, o jobId barra.
    const job = await filaDeEnvio.getJob(`resposta-${await buscarIdDaMensagemRecebida(whatsappMessageId)}`);
    await filaDeEnvio.add('resposta', job!.data, { jobId: job!.id! });
    assert.equal(await contarJobsNaFila(), jobsAntes + 1);
  });

  it('com o eco desligado, a mensagem é gravada e nada é enviado', async () => {
    const jobsAntes = await contarJobsNaFila();
    const responder = criarResponderMensagem({ respostaEco: false, filaDeEnvio });

    const resumo = await processarWebhookWhatsapp(pool, montarPayloadDeTexto(`wamid.${randomUUID()}`, 'Oi de novo'), responder);

    assert.equal(responder, undefined);
    assert.equal(resumo.mensagensRegistradas, 1);
    assert.equal(resumo.respostasEnfileiradas, 0);
    assert.equal(await contarJobsNaFila(), jobsAntes);
  });

  it('o processador de envio envia e grava a saída com o whatsapp_message_id devolvido', async () => {
    const whatsappMessageId = `wamid.${randomUUID()}`;
    await processarWebhookWhatsapp(pool, montarPayloadDeTexto(whatsappMessageId, 'botoes'), criarResponderMensagem({ respostaEco: true, filaDeEnvio }));
    const job = await filaDeEnvio.getJob(`resposta-${await buscarIdDaMensagemRecebida(whatsappMessageId)}`);
    const { canal, envios } = criarCanalFalso();

    const resultado = await processarEnvioWhatsapp(pool, canal, job!.data, async () => {});

    assert.equal(resultado.situacao, 'enviada');
    assert.equal(envios.length, 1);
    assert.deepEqual(envios[0]!.destino, { phoneNumberId, telefoneWhatsapp: telefoneCliente });
    const saida = await pool.query(
      `SELECT direcao, autor, tipo, conteudo_texto, categoria_cobranca, conversa_id FROM mensagem WHERE whatsapp_message_id = $1`,
      [resultado.situacao === 'enviada' ? resultado.whatsappMessageId : ''],
    );
    assert.deepEqual(saida.rows[0], {
      direcao: 'saida',
      autor: 'bot',
      tipo: 'interactive',
      conteudo_texto: 'Exemplo de botões. Escolha uma opção:',
      categoria_cobranca: 'servico',
      conversa_id: job!.data.conversaId,
    });
  });

  it('com a janela de 24h fechada, não envia nem grava', async () => {
    const whatsappMessageId = `wamid.${randomUUID()}`;
    await processarWebhookWhatsapp(pool, montarPayloadDeTexto(whatsappMessageId, 'Oi'), criarResponderMensagem({ respostaEco: true, filaDeEnvio }));
    const job = await filaDeEnvio.getJob(`resposta-${await buscarIdDaMensagemRecebida(whatsappMessageId)}`);
    await pool.query(`UPDATE conversa SET janela_atendimento_expira_em = now() - interval '1 minute' WHERE id = $1`, [job!.data.conversaId]);
    const saidasAntes = await pool.query(`SELECT count(*)::int AS total FROM mensagem WHERE oficina_id = $1 AND direcao = 'saida'`, [oficinaId]);
    const { canal, envios } = criarCanalFalso();

    const resultado = await processarEnvioWhatsapp(pool, canal, job!.data, async () => {});

    assert.deepEqual(resultado, { situacao: 'janela_fechada' });
    assert.equal(envios.length, 0);
    const saidasDepois = await pool.query(`SELECT count(*)::int AS total FROM mensagem WHERE oficina_id = $1 AND direcao = 'saida'`, [oficinaId]);
    assert.equal(saidasDepois.rows[0].total, saidasAntes.rows[0].total);
  });

  describe('bot pausado (#34)', () => {
    async function respostaDecididaEm(whatsappMessageId: string): Promise<Date | null> {
      const resultado = await pool.query<{ resposta_decidida_em: Date | null }>(
        'SELECT resposta_decidida_em FROM mensagem WHERE whatsapp_message_id = $1',
        [whatsappMessageId],
      );
      assert.equal(resultado.rowCount, 1, 'a mensagem recebida deveria estar gravada');
      return resultado.rows[0]!.resposta_decidida_em;
    }

    it('com o bot pausado e o eco ligado, grava a mensagem, marca a decisão e não cria job; reativando, volta a responder', async () => {
      const responder = criarResponderMensagem({ respostaEco: true, filaDeEnvio });
      const jobsAntes = await contarJobsNaFila();
      await alterarBotAtivo(pool, oficinaId, false);
      try {
        const mensagemComBotPausado = `wamid.${randomUUID()}`;
        const resumo = await processarWebhookWhatsapp(pool, montarPayloadDeTexto(mensagemComBotPausado, 'Tem alguém aí?'), responder);

        assert.equal(resumo.mensagensRegistradas, 1);
        assert.equal(resumo.respostasEnfileiradas, 0);
        assert.equal(await contarJobsNaFila(), jobsAntes);
        assert.ok(await respostaDecididaEm(mensagemComBotPausado), 'a resposta deveria ficar decidida (não responder)');
      } finally {
        await alterarBotAtivo(pool, oficinaId, true);
      }

      const mensagemComBotAtivo = `wamid.${randomUUID()}`;
      const resumo = await processarWebhookWhatsapp(pool, montarPayloadDeTexto(mensagemComBotAtivo, 'Oi'), responder);

      assert.equal(resumo.respostasEnfileiradas, 1);
      assert.equal(await contarJobsNaFila(), jobsAntes + 1);
      assert.ok(await filaDeEnvio.getJob(`resposta-${await buscarIdDaMensagemRecebida(mensagemComBotAtivo)}`));
    });

    it('duplicada com resposta pendente também não é respondida com o bot pausado', async () => {
      const responder = criarResponderMensagem({ respostaEco: true, filaDeEnvio });
      const whatsappMessageId = `wamid.${randomUUID()}`;
      const payload = montarPayloadDeTexto(whatsappMessageId, 'Oi');
      // Gravada sem decidir a resposta, como quando o enfileiramento falha.
      await processarWebhookWhatsapp(pool, payload, async () => {
        throw new Error('fila fora do ar');
      }).catch(() => {});
      assert.equal(await respostaDecididaEm(whatsappMessageId), null);
      const jobsAntes = await contarJobsNaFila();

      await alterarBotAtivo(pool, oficinaId, false);
      try {
        const resumo = await processarWebhookWhatsapp(pool, payload, responder);

        assert.equal(resumo.respostasRetomadas, 1);
        assert.equal(resumo.respostasEnfileiradas, 0);
        assert.equal(await contarJobsNaFila(), jobsAntes);
        assert.ok(await respostaDecididaEm(whatsappMessageId));
      } finally {
        await alterarBotAtivo(pool, oficinaId, true);
      }
    });
  });
});
