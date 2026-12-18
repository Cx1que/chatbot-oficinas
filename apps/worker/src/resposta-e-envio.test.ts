import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { criarPoolDeConexoes, type PoolDeConexoes } from '@oficinabot/banco';
import { alterarBotAtivo, atualizarDadosDaOficina, mensagemDeBoasVindasPadrao, montarMenu, textoPadraoForaDoHorario } from '@oficinabot/core';
import type { CanalDeMensagens, DadosJobEnvioWhatsapp, DestinoDaMensagem } from '@oficinabot/whatsapp';
import { processarEnvioWhatsapp } from './processar-envio-whatsapp.ts';
import { processarWebhookWhatsapp } from './processar-webhook-whatsapp.ts';
import { criarAgendarDecisaoNaHora } from './testes/decidir-na-hora.ts';

const variaveisFaltando = !process.env.DATABASE_URL || !process.env.REDIS_URL;

// Integração: Postgres e Redis do docker-compose. Fila com nome único por execução.
describe('resposta e envio pelo worker', { skip: variaveisFaltando && 'DATABASE_URL ou REDIS_URL não definida' }, () => {
  const phoneNumberId = `teste-envio-${randomUUID()}`;
  const telefoneCliente = '5511966665555';
  let pool: PoolDeConexoes;
  let conexaoRedis: Redis;
  let filaDeEnvio: Queue<DadosJobEnvioWhatsapp>;
  let oficinaId: string;

  function montarPayloadDeTexto(whatsappMessageId: string, texto: string, telefone = telefoneCliente): object {
    return {
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: phoneNumberId },
                contacts: [{ wa_id: telefone, profile: { name: 'Cliente Envio' } }],
                messages: [
                  { id: whatsappMessageId, from: telefone, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: texto } },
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

  async function lerEtapaDaConversa(conversaId: string) {
    const resultado = await pool.query('SELECT etapa_atual, contexto_etapa FROM conversa WHERE id = $1', [conversaId]);
    return resultado.rows[0];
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
    for (const tabela of ['mensagem', 'conversa', 'cliente', 'horario_funcionamento']) {
      await pool.query(`DELETE FROM ${tabela} WHERE oficina_id = $1`, [oficinaId]);
    }
    await pool.query('DELETE FROM oficina WHERE id = $1', [oficinaId]);
    await pool.end();
  });

  it('mensagem registrada gera exatamente um job de envio com o menu (jobId determinístico) e grava etapa_atual = "menu"', async () => {
    const whatsappMessageId = `wamid.${randomUUID()}`;
    const agendarDecisao = criarAgendarDecisaoNaHora({ pool, filaDeEnvio });

    const resumo = await processarWebhookWhatsapp(pool, montarPayloadDeTexto(whatsappMessageId, 'Oi'), agendarDecisao);

    assert.equal(resumo.mensagensRegistradas, 1);
    assert.equal(resumo.decisoesAgendadas, 1);
    assert.equal(await contarJobsNaFila(), 1);
    const mensagemRecebidaId = await buscarIdDaMensagemRecebida(whatsappMessageId);
    const job = await filaDeEnvio.getJob(`resposta-${mensagemRecebidaId}`);
    assert.ok(job, 'o job deveria ter o id resposta-<id da mensagem recebida>');
    assert.equal(job.data.oficinaId, oficinaId);
    assert.deepEqual(job.data.destino, { phoneNumberId, telefoneWhatsapp: telefoneCliente });
    assert.deepEqual(job.data.conteudo, montarMenu(mensagemDeBoasVindasPadrao('Oficina Envio Teste'), { temPneusCadastrados: false }));
    assert.equal(job.data.conteudo.tipo, 'lista');
    assert.equal(job.data.mensagemRecebidaId, mensagemRecebidaId);
    assert.deepEqual(await lerEtapaDaConversa(job.data.conversaId), { etapa_atual: 'menu', contexto_etapa: {} });
  });

  it('se o processo cair entre enfileirar e gravar a etapa, a repetição não duplica o envio e grava a etapa', async () => {
    const whatsappMessageId = `wamid.${randomUUID()}`;
    const payload = montarPayloadDeTexto(whatsappMessageId, 'Oi');
    const agendarDecisao = criarAgendarDecisaoNaHora({ pool, filaDeEnvio });
    await processarWebhookWhatsapp(pool, payload, agendarDecisao);
    const mensagemRecebidaId = await buscarIdDaMensagemRecebida(whatsappMessageId);
    const job = await filaDeEnvio.getJob(`resposta-${mensagemRecebidaId}`);
    const jobsAntes = await contarJobsNaFila();
    // Simula a queda: o job de envio existe, mas nem a etapa nem a decisão foram gravadas.
    await pool.query(`UPDATE conversa SET etapa_atual = NULL, contexto_etapa = '{}' WHERE id = $1`, [job!.data.conversaId]);
    await pool.query('UPDATE mensagem SET resposta_decidida_em = NULL WHERE id = $1', [mensagemRecebidaId]);

    const resumo = await processarWebhookWhatsapp(pool, payload, agendarDecisao);

    assert.equal(resumo.respostasRetomadas, 1);
    assert.equal(await contarJobsNaFila(), jobsAntes);
    assert.deepEqual(await lerEtapaDaConversa(job!.data.conversaId), { etapa_atual: 'menu', contexto_etapa: {} });
  });

  it('mensagem duplicada não gera envio, e o mesmo jobId nunca vira dois jobs', async () => {
    const whatsappMessageId = `wamid.${randomUUID()}`;
    const agendarDecisao = criarAgendarDecisaoNaHora({ pool, filaDeEnvio });
    const payload = montarPayloadDeTexto(whatsappMessageId, 'Tem pneu aro 14?');
    const jobsAntes = await contarJobsNaFila();

    await processarWebhookWhatsapp(pool, payload, agendarDecisao);
    const resumoDoReenvio = await processarWebhookWhatsapp(pool, payload, agendarDecisao);

    assert.equal(resumoDoReenvio.mensagensDuplicadas, 1);
    assert.equal(resumoDoReenvio.decisoesAgendadas, 0);
    assert.equal(await contarJobsNaFila(), jobsAntes + 1);

    // Mesmo que a resposta seja pedida de novo para a mesma mensagem, o jobId barra.
    const job = await filaDeEnvio.getJob(`resposta-${await buscarIdDaMensagemRecebida(whatsappMessageId)}`);
    await filaDeEnvio.add('resposta', job!.data, { jobId: job!.id! });
    assert.equal(await contarJobsNaFila(), jobsAntes + 1);
  });

  it('o processador de envio envia e grava a saída com o whatsapp_message_id devolvido', async () => {
    const whatsappMessageId = `wamid.${randomUUID()}`;
    await processarWebhookWhatsapp(pool, montarPayloadDeTexto(whatsappMessageId, 'oi'), criarAgendarDecisaoNaHora({ pool, filaDeEnvio }));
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
      conteudo_texto: mensagemDeBoasVindasPadrao('Oficina Envio Teste'),
      categoria_cobranca: 'servico',
      conversa_id: job!.data.conversaId,
    });
  });

  it('com a janela de 24h fechada, não envia nem grava', async () => {
    const whatsappMessageId = `wamid.${randomUUID()}`;
    await processarWebhookWhatsapp(pool, montarPayloadDeTexto(whatsappMessageId, 'Oi'), criarAgendarDecisaoNaHora({ pool, filaDeEnvio }));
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

    it('com o bot pausado, grava a mensagem, marca a decisão e não cria job; reativando, volta a responder', async () => {
      const agendarDecisao = criarAgendarDecisaoNaHora({ pool, filaDeEnvio });
      const jobsAntes = await contarJobsNaFila();
      await alterarBotAtivo(pool, oficinaId, false);
      try {
        const mensagemComBotPausado = `wamid.${randomUUID()}`;
        const resumo = await processarWebhookWhatsapp(pool, montarPayloadDeTexto(mensagemComBotPausado, 'Tem alguém aí?'), agendarDecisao);

        assert.equal(resumo.mensagensRegistradas, 1);
        assert.equal(resumo.decisoesAgendadas, 1, 'a decisão é agendada; a pausa é lida ao decidir (#18)');
        assert.equal(await contarJobsNaFila(), jobsAntes);
        assert.ok(await respostaDecididaEm(mensagemComBotPausado), 'a resposta deveria ficar decidida (não responder)');
      } finally {
        await alterarBotAtivo(pool, oficinaId, true);
      }

      const mensagemComBotAtivo = `wamid.${randomUUID()}`;
      const resumo = await processarWebhookWhatsapp(pool, montarPayloadDeTexto(mensagemComBotAtivo, 'Oi'), agendarDecisao);

      assert.equal(resumo.decisoesAgendadas, 1);
      assert.equal(await contarJobsNaFila(), jobsAntes + 1);
      assert.ok(await filaDeEnvio.getJob(`resposta-${await buscarIdDaMensagemRecebida(mensagemComBotAtivo)}`));
    });

    it('duplicada com resposta pendente também não é respondida com o bot pausado', async () => {
      const agendarDecisao = criarAgendarDecisaoNaHora({ pool, filaDeEnvio });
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
        const resumo = await processarWebhookWhatsapp(pool, payload, agendarDecisao);

        assert.equal(resumo.respostasRetomadas, 1);
        assert.equal(resumo.decisoesAgendadas, 1, 'a decisão é agendada; a pausa é lida ao decidir (#18)');
        assert.equal(await contarJobsNaFila(), jobsAntes);
        assert.ok(await respostaDecididaEm(whatsappMessageId));
      } finally {
        await alterarBotAtivo(pool, oficinaId, true);
      }
    });
  });

  describe('fora do horário (#17)', () => {
    async function lerAvisoForaDoHorarioEm(conversaId: string): Promise<Date | null> {
      const resultado = await pool.query<{ aviso_fora_do_horario_em: Date | null }>('SELECT aviso_fora_do_horario_em FROM conversa WHERE id = $1', [conversaId]);
      return resultado.rows[0]!.aviso_fora_do_horario_em;
    }

    async function lerCriadoEm(whatsappMessageId: string): Promise<Date> {
      const resultado = await pool.query<{ criado_em: Date }>('SELECT criado_em FROM mensagem WHERE whatsapp_message_id = $1', [whatsappMessageId]);
      return resultado.rows[0]!.criado_em;
    }

    before(async () => {
      // Só um dia da semana aberto, daqui a três dias: a oficina está fechada agora, a qualquer hora.
      const diaSemanaDaquiATresDias = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).getUTCDay();
      await pool.query(
        `INSERT INTO horario_funcionamento (oficina_id, dia_semana, hora_abertura, hora_fechamento) VALUES ($1, $2, '08:00', '18:00')`,
        [oficinaId, diaSemanaDaquiATresDias],
      );
    });

    after(async () => {
      await pool.query('DELETE FROM horario_funcionamento WHERE oficina_id = $1', [oficinaId]);
    });

    it('fechada: o aviso vai no começo da resposta e aviso_fora_do_horario_em é gravado; na mensagem seguinte não repete nem muda', async () => {
      const agendarDecisao = criarAgendarDecisaoNaHora({ pool, filaDeEnvio });
      const telefone = '5511966664444';
      const primeiraId = `wamid.${randomUUID()}`;
      await processarWebhookWhatsapp(pool, montarPayloadDeTexto(primeiraId, 'Oi', telefone), agendarDecisao);
      const primeiroJob = await filaDeEnvio.getJob(`resposta-${await buscarIdDaMensagemRecebida(primeiraId)}`);
      assert.ok(primeiroJob);
      assert.equal(primeiroJob.data.conteudo.tipo, 'lista');
      assert.ok(
        primeiroJob.data.conteudo.tipo === 'lista' && primeiroJob.data.conteudo.corpo.startsWith(`${textoPadraoForaDoHorario(false)}\n⏰ Abrimos `),
        'o aviso deveria estar no começo do corpo do menu',
      );
      const conversaId = primeiroJob.data.conversaId;
      assert.deepEqual(await lerAvisoForaDoHorarioEm(conversaId), await lerCriadoEm(primeiraId));

      const segundaId = `wamid.${randomUUID()}`;
      await processarWebhookWhatsapp(pool, montarPayloadDeTexto(segundaId, 'Oi', telefone), agendarDecisao);
      const segundoJob = await filaDeEnvio.getJob(`resposta-${await buscarIdDaMensagemRecebida(segundaId)}`);
      assert.deepEqual(segundoJob?.data.conteudo, montarMenu(mensagemDeBoasVindasPadrao('Oficina Envio Teste'), { temPneusCadastrados: false }));
      assert.deepEqual(await lerAvisoForaDoHorarioEm(conversaId), await lerCriadoEm(primeiraId));
    });

    it('fechada com o aviso desligado pela oficina: resposta sem aviso e nada gravado', async () => {
      const agendarDecisao = criarAgendarDecisaoNaHora({ pool, filaDeEnvio });
      const whatsappMessageId = `wamid.${randomUUID()}`;
      await atualizarDadosDaOficina(pool, oficinaId, { avisoForaDoHorarioAtivo: false });
      try {
        await processarWebhookWhatsapp(pool, montarPayloadDeTexto(whatsappMessageId, 'Oi', '5511966662222'), agendarDecisao);
      } finally {
        await atualizarDadosDaOficina(pool, oficinaId, { avisoForaDoHorarioAtivo: true });
      }
      const job = await filaDeEnvio.getJob(`resposta-${await buscarIdDaMensagemRecebida(whatsappMessageId)}`);
      assert.deepEqual(job?.data.conteudo, montarMenu(mensagemDeBoasVindasPadrao('Oficina Envio Teste'), { temPneusCadastrados: false }));
      assert.equal(await lerAvisoForaDoHorarioEm(job!.data.conversaId), null);
    });

    it('fechada e com o bot pausado: não responde nem grava o aviso', async () => {
      const agendarDecisao = criarAgendarDecisaoNaHora({ pool, filaDeEnvio });
      const jobsAntes = await contarJobsNaFila();
      const whatsappMessageId = `wamid.${randomUUID()}`;
      await alterarBotAtivo(pool, oficinaId, false);
      try {
        const resumo = await processarWebhookWhatsapp(pool, montarPayloadDeTexto(whatsappMessageId, 'Oi', '5511966663333'), agendarDecisao);
        assert.equal(resumo.decisoesAgendadas, 1, 'a decisão é agendada; a pausa é lida ao decidir (#18)');
        assert.equal(await contarJobsNaFila(), jobsAntes);
      } finally {
        await alterarBotAtivo(pool, oficinaId, true);
      }
      const resultado = await pool.query<{ aviso_fora_do_horario_em: Date | null }>(
        `SELECT conversa.aviso_fora_do_horario_em FROM conversa JOIN mensagem ON mensagem.conversa_id = conversa.id
          WHERE mensagem.whatsapp_message_id = $1`,
        [whatsappMessageId],
      );
      assert.equal(resultado.rows[0]!.aviso_fora_do_horario_em, null);
    });
  });
});
