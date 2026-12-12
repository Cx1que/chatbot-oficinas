import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Queue, UnrecoverableError, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { criarPoolDeConexoes, type PoolDeConexoes } from '@oficinabot/banco';
import { ErroDeEnvioDoWhatsapp, type CanalDeMensagens, type DadosJobEnvioWhatsapp } from '@oficinabot/whatsapp';
import { classificarErroDeEnvio } from './erros-de-envio.ts';
import { processarEnvioWhatsapp } from './processar-envio-whatsapp.ts';
import { processarWebhookWhatsapp } from './processar-webhook-whatsapp.ts';
import { criarResponderMensagem, type ResponderMensagem } from './responder-mensagem.ts';

const variaveisFaltando = !process.env.DATABASE_URL || !process.env.REDIS_URL;

// Integração: Postgres e Redis do docker-compose. Fila com nome único por execução.
describe('confiabilidade do envio (#80)', { skip: variaveisFaltando && 'DATABASE_URL ou REDIS_URL não definida' }, () => {
  const phoneNumberId = `teste-confiabilidade-${randomUUID()}`;
  const telefoneCliente = '5511944443333';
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
                contacts: [{ wa_id: telefoneCliente, profile: { name: 'Cliente Confiabilidade' } }],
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

  async function lerMensagemRecebida(whatsappMessageId: string): Promise<{ id: string; resposta_decidida_em: Date | null }> {
    const resultado = await pool.query('SELECT id, resposta_decidida_em FROM mensagem WHERE whatsapp_message_id = $1', [whatsappMessageId]);
    return resultado.rows[0];
  }

  async function contarJobsDaMensagem(mensagemRecebidaId: string): Promise<number> {
    const jobs = await filaDeEnvio.getJobs(['waiting', 'delayed', 'active', 'completed', 'failed']);
    return jobs.filter((job) => job.data.mensagemRecebidaId === mensagemRecebidaId).length;
  }

  before(async () => {
    pool = criarPoolDeConexoes(process.env.DATABASE_URL!);
    conexaoRedis = new Redis(process.env.REDIS_URL!, { maxRetriesPerRequest: null });
    filaDeEnvio = new Queue<DadosJobEnvioWhatsapp>(`teste-confiabilidade-${randomUUID()}`, { connection: conexaoRedis });
    const resultado = await pool.query<{ id: string }>(
      `INSERT INTO oficina (nome, nichos, whatsapp_phone_number_id) VALUES ('Oficina Confiabilidade Teste', '{mecanica}', $1) RETURNING id`,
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

  describe('problema 1: resposta que nunca sai', () => {
    it('falha ao enfileirar depois da gravação: na repetição a resposta é enfileirada uma vez e a decisão fica marcada', async () => {
      const whatsappMessageId = `wamid.${randomUUID()}`;
      const payload = montarPayloadDeTexto(whatsappMessageId, 'Oi');
      const responderDeVerdade = criarResponderMensagem({ respostaEco: true, filaDeEnvio })!;
      const responderComRedisFora: ResponderMensagem = async () => {
        throw new Error('Redis fora do ar por um instante');
      };

      // 1ª execução do job do webhook: grava (COMMIT) e falha ao enfileirar.
      await assert.rejects(processarWebhookWhatsapp(pool, payload, responderComRedisFora), /Redis fora do ar/);
      const depoisDaFalha = await lerMensagemRecebida(whatsappMessageId);
      assert.ok(depoisDaFalha, 'a mensagem foi gravada antes da falha');
      assert.equal(depoisDaFalha.resposta_decidida_em, null);
      assert.equal(await contarJobsDaMensagem(depoisDaFalha.id), 0);

      // Repetição do BullMQ: a mensagem agora é duplicada, mas a resposta estava pendente.
      const resumoDaRepeticao = await processarWebhookWhatsapp(pool, payload, responderDeVerdade);
      assert.equal(resumoDaRepeticao.mensagensDuplicadas, 1);
      assert.equal(resumoDaRepeticao.respostasRetomadas, 1);
      assert.equal(resumoDaRepeticao.respostasEnfileiradas, 1);
      assert.equal(await contarJobsDaMensagem(depoisDaFalha.id), 1);
      assert.ok((await lerMensagemRecebida(whatsappMessageId)).resposta_decidida_em);

      // Mais uma repetição: já decidida, não gera nova resposta.
      const resumoDaTerceira = await processarWebhookWhatsapp(pool, payload, responderDeVerdade);
      assert.equal(resumoDaTerceira.respostasRetomadas, 0);
      assert.equal(resumoDaTerceira.respostasEnfileiradas, 0);
      assert.equal(await contarJobsDaMensagem(depoisDaFalha.id), 1);
    });

    it('se a decisão rodar duas vezes (enfileirou, mas a marcação não chegou a gravar), o jobId barra a segunda resposta', async () => {
      const whatsappMessageId = `wamid.${randomUUID()}`;
      const payload = montarPayloadDeTexto(whatsappMessageId, 'Oi de novo');
      const responder = criarResponderMensagem({ respostaEco: true, filaDeEnvio })!;
      await processarWebhookWhatsapp(pool, payload, responder);
      const mensagem = await lerMensagemRecebida(whatsappMessageId);
      // Simula a marcação perdida: volta a decisão para pendente.
      await pool.query('UPDATE mensagem SET resposta_decidida_em = NULL WHERE id = $1', [mensagem.id]);

      const resumo = await processarWebhookWhatsapp(pool, payload, responder);

      assert.equal(resumo.respostasRetomadas, 1);
      assert.equal(await contarJobsDaMensagem(mensagem.id), 1);
    });

    it('com o eco desligado, a decisão (não responder) é marcada e nada é enfileirado', async () => {
      const whatsappMessageId = `wamid.${randomUUID()}`;

      const resumo = await processarWebhookWhatsapp(pool, montarPayloadDeTexto(whatsappMessageId, 'Oi'), criarResponderMensagem({ respostaEco: false, filaDeEnvio }));

      const mensagem = await lerMensagemRecebida(whatsappMessageId);
      assert.equal(resumo.respostasEnfileiradas, 0);
      assert.ok(mensagem.resposta_decidida_em);
      assert.equal(await contarJobsDaMensagem(mensagem.id), 0);
    });
  });

  describe('problema 2: resposta enviada duas vezes', () => {
    it('erro ao gravar a saída depois do envio: na repetição o canal não é chamado de novo e a saída é gravada uma vez', async () => {
      // Uma conversa com a janela aberta, criada pelo próprio fluxo de recebimento.
      const whatsappMessageIdRecebida = `wamid.${randomUUID()}`;
      await processarWebhookWhatsapp(pool, montarPayloadDeTexto(whatsappMessageIdRecebida, 'Oi'));
      const conversa = await pool.query<{ conversa_id: string }>('SELECT conversa_id FROM mensagem WHERE whatsapp_message_id = $1', [whatsappMessageIdRecebida]);

      let dadosDoJob: DadosJobEnvioWhatsapp = {
        oficinaId,
        conversaId: conversa.rows[0]!.conversa_id,
        destino: { phoneNumberId, telefoneWhatsapp: telefoneCliente },
        conteudo: { tipo: 'texto', texto: 'Resposta que não pode sair duas vezes' },
        mensagemRecebidaId: (await lerMensagemRecebida(whatsappMessageIdRecebida)).id,
      };
      // Faz o papel do job.updateData do BullMQ.
      const salvarIdDoEnvio = async (whatsappMessageId: string) => {
        dadosDoJob = { ...dadosDoJob, whatsappMessageIdEnviado: whatsappMessageId };
      };

      let chamadasAoCanal = 0;
      const idDevolvidoPeloCanal = `wamid.teste-saida-${randomUUID()}`;
      const canal: CanalDeMensagens = {
        enviarTexto: async () => {
          chamadasAoCanal += 1;
          return { whatsappMessageId: idDevolvidoPeloCanal };
        },
        enviarBotoes: async () => assert.fail('não deveria enviar botões'),
        enviarLista: async () => assert.fail('não deveria enviar lista'),
      };

      // Banco que falha só no INSERT da saída, uma vez.
      let insercaoJaFalhou = false;
      const poolComFalhaNaGravacao = {
        query: (...argumentos: Parameters<PoolDeConexoes['query']>) => {
          const textoDaConsulta = String(argumentos[0]);
          if (!insercaoJaFalhou && textoDaConsulta.includes('INSERT INTO mensagem')) {
            insercaoJaFalhou = true;
            return Promise.reject(new Error('conexão com o banco caiu'));
          }
          return (pool.query as (...parametros: unknown[]) => unknown)(...argumentos);
        },
      } as unknown as PoolDeConexoes;

      // 1ª tentativa: envia, guarda o id no job e falha ao gravar.
      await assert.rejects(processarEnvioWhatsapp(poolComFalhaNaGravacao, canal, dadosDoJob, salvarIdDoEnvio), /conexão com o banco caiu/);
      assert.equal(chamadasAoCanal, 1);
      assert.equal(dadosDoJob.whatsappMessageIdEnviado, idDevolvidoPeloCanal);

      // Repetição do BullMQ, com os dados atualizados do job.
      const resultado = await processarEnvioWhatsapp(poolComFalhaNaGravacao, canal, dadosDoJob, salvarIdDoEnvio);

      assert.deepEqual(resultado, { situacao: 'enviada', whatsappMessageId: idDevolvidoPeloCanal });
      assert.equal(chamadasAoCanal, 1, 'o canal não pode ser chamado de novo');
      const saidas = await pool.query(`SELECT whatsapp_message_id FROM mensagem WHERE oficina_id = $1 AND direcao = 'saida' AND conteudo_texto = $2`, [
        oficinaId,
        'Resposta que não pode sair duas vezes',
      ]);
      assert.deepEqual(saidas.rows, [{ whatsapp_message_id: idDevolvidoPeloCanal }]);

      // Uma terceira repetição também não duplica a gravação.
      await processarEnvioWhatsapp(pool, canal, dadosDoJob, salvarIdDoEnvio);
      const saidasDepois = await pool.query(`SELECT count(*)::int AS total FROM mensagem WHERE whatsapp_message_id = $1`, [idDevolvidoPeloCanal]);
      assert.equal(saidasDepois.rows[0].total, 1);
    });

    it('com o job do BullMQ de verdade, o id guardado por updateData volta nos dados do job', async () => {
      const job = await filaDeEnvio.add('resposta', {
        oficinaId,
        conversaId: randomUUID(),
        destino: { phoneNumberId, telefoneWhatsapp: telefoneCliente },
        conteudo: { tipo: 'texto', texto: 'x' },
        mensagemRecebidaId: randomUUID(),
      });

      await job.updateData({ ...job.data, whatsappMessageIdEnviado: 'wamid.guardado' });

      const jobRelido = await filaDeEnvio.getJob(job.id!);
      assert.equal(jobRelido?.data.whatsappMessageIdEnviado, 'wamid.guardado');
    });
  });

  describe('problema 3: erro definitivo no envio', () => {
    it('num Worker do BullMQ de verdade, erro definitivo encerra o job na 1ª tentativa e erro repetível tenta de novo', async () => {
      const nomeDaFila = `teste-erro-definitivo-${randomUUID()}`;
      const filaDeTeste = new Queue(nomeDaFila, { connection: conexaoRedis });
      const tentativasPorJob = new Map<string, number>();
      // O worker precisa de conexão própria; o BullMQ não fecha conexões recebidas prontas.
      const conexaoDoWorker = conexaoRedis.duplicate();
      const worker = new Worker(
        nomeDaFila,
        async (job) => {
          tentativasPorJob.set(job.name, (tentativasPorJob.get(job.name) ?? 0) + 1);
          throw classificarErroDeEnvio(new ErroDeEnvioDoWhatsapp(job.name === 'definitivo' ? 400 : 503, 'recusado'));
        },
        { connection: conexaoDoWorker },
      );
      try {
        const opcoesComTentativas = { attempts: 3, backoff: { type: 'fixed', delay: 10 } };
        const jobDefinitivo = await filaDeTeste.add('definitivo', {}, opcoesComTentativas);
        const jobRepetivel = await filaDeTeste.add('repetivel', {}, opcoesComTentativas);

        for (let espera = 0; espera < 100; espera += 1) {
          const estados = await Promise.all([jobDefinitivo, jobRepetivel].map((job) => filaDeTeste.getJobState(job.id!)));
          if (estados.every((estado) => estado === 'failed')) break;
          await new Promise((resolver) => setTimeout(resolver, 50));
        }

        assert.equal(await filaDeTeste.getJobState(jobDefinitivo.id!), 'failed');
        assert.equal(tentativasPorJob.get('definitivo'), 1, 'erro definitivo não pode ser repetido');
        assert.equal(tentativasPorJob.get('repetivel'), 3, 'erro repetível usa todas as tentativas');
      } finally {
        await worker.close();
        await conexaoDoWorker.quit();
        await filaDeTeste.obliterate({ force: true });
        await filaDeTeste.close();
      }
    });

    it('HTTP 400 no envio vira UnrecoverableError e nada é gravado; 500 continua repetível', async () => {
      const whatsappMessageIdRecebida = `wamid.${randomUUID()}`;
      await processarWebhookWhatsapp(pool, montarPayloadDeTexto(whatsappMessageIdRecebida, 'Oi'));
      const mensagemRecebida = await pool.query<{ id: string; conversa_id: string }>('SELECT id, conversa_id FROM mensagem WHERE whatsapp_message_id = $1', [whatsappMessageIdRecebida]);
      const dadosDoJob: DadosJobEnvioWhatsapp = {
        oficinaId,
        conversaId: mensagemRecebida.rows[0]!.conversa_id,
        destino: { phoneNumberId, telefoneWhatsapp: telefoneCliente },
        conteudo: { tipo: 'texto', texto: 'Recusada' },
        mensagemRecebidaId: mensagemRecebida.rows[0]!.id,
      };
      const canalQueRecusa = (statusHttp: number): CanalDeMensagens => ({
        enviarTexto: async () => {
          throw new ErroDeEnvioDoWhatsapp(statusHttp, 'recusado');
        },
        enviarBotoes: async () => assert.fail(),
        enviarLista: async () => assert.fail(),
      });
      let idsGuardados = 0;
      const salvarIdDoEnvio = async () => {
        idsGuardados += 1;
      };

      await assert.rejects(processarEnvioWhatsapp(pool, canalQueRecusa(400), dadosDoJob, salvarIdDoEnvio), UnrecoverableError);
      await assert.rejects(processarEnvioWhatsapp(pool, canalQueRecusa(500), dadosDoJob, salvarIdDoEnvio), (erro: unknown) => {
        assert.ok(erro instanceof ErroDeEnvioDoWhatsapp && !(erro instanceof UnrecoverableError));
        return true;
      });
      assert.equal(idsGuardados, 0);
      const saidas = await pool.query(`SELECT count(*)::int AS total FROM mensagem WHERE oficina_id = $1 AND conteudo_texto = 'Recusada'`, [oficinaId]);
      assert.equal(saidas.rows[0].total, 0);
    });
  });
});
