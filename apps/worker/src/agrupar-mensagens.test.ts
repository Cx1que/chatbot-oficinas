import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as esperar } from 'node:timers/promises';
import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { criarPoolDeConexoes, type PoolDeConexoes } from '@oficinabot/banco';
import {
  alterarBotAtivo,
  atualizarDadosDaOficina,
  INTERVALO_PARA_RECOMECAR_A_CONVERSA_EM_HORAS,
  mensagemDeBoasVindasPadrao,
  TEXTO_DA_LISTA_DE_SERVICOS,
  TEXTO_DE_ENCAMINHAMENTO_PELO_LIMITE,
} from '@oficinabot/core';
import type { ConteudoDaMensagem, DadosJobDecisaoResposta, DadosJobEnvioWhatsapp } from '@oficinabot/whatsapp';
import { criarAgendarDecisao, montarDadosDoJobDeDecisao, type AgendarDecisao } from './agendar-decisao.ts';
import { processarWebhookWhatsapp } from './processar-webhook-whatsapp.ts';
import { criarDecidirResposta, type DecidirResposta } from './responder-mensagem.ts';

const variaveisFaltando = !process.env.DATABASE_URL || !process.env.REDIS_URL;
/** Espera pequena para os testes; em produção, WORKER_ESPERA_PARA_AGRUPAR_MS (padrão 4000). */
const ESPERA_PARA_AGRUPAR_MS = 400;

type ConteudoDoCliente = { texto: string } | { idDaOpcao: string; titulo: string } | { figurinha: true } | { reacaoA: string };

// Integração: Postgres e Redis do docker-compose, com a fila de decisão e um Worker do BullMQ de verdade.
describe('mensagens picadas: uma resposta pelo grupo (#18)', { skip: variaveisFaltando && 'DATABASE_URL ou REDIS_URL não definida' }, () => {
  const phoneNumberIdA = `teste-agrupar-a-${randomUUID()}`;
  const phoneNumberIdB = `teste-agrupar-b-${randomUUID()}`;
  let pool: PoolDeConexoes;
  let conexaoRedis: Redis;
  let conexaoDoWorker: Redis;
  let filaDeEnvio: Queue<DadosJobEnvioWhatsapp>;
  let filaDeDecisao: Queue<DadosJobDecisaoResposta>;
  let workerDeDecisao: Worker<DadosJobDecisaoResposta>;
  let decidirResposta: DecidirResposta;
  let agendarDecisao: AgendarDecisao;
  let oficinaAId: string;
  let oficinaBId: string;
  /** Segundos do timestamp do WhatsApp: cada mensagem é um segundo mais nova que a anterior. */
  let proximoTimestamp = Math.floor(Date.now() / 1000);

  function montarPayload(phoneNumberId: string, telefone: string, whatsappMessageId: string, conteudo: ConteudoDoCliente): object {
    proximoTimestamp += 1;
    let mensagemMeta: object;
    if ('texto' in conteudo) {
      mensagemMeta = { type: 'text', text: { body: conteudo.texto } };
    } else if ('idDaOpcao' in conteudo) {
      mensagemMeta = { type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: conteudo.idDaOpcao, title: conteudo.titulo } } };
    } else if ('figurinha' in conteudo) {
      mensagemMeta = { type: 'sticker', sticker: { id: 'figurinha-teste', mime_type: 'image/webp' } };
    } else {
      // A reação chega como uma mensagem do tipo "reaction", apontando para a mensagem reagida.
      mensagemMeta = { type: 'reaction', reaction: { message_id: conteudo.reacaoA, emoji: '👍' } };
    }
    return {
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: phoneNumberId },
                contacts: [{ wa_id: telefone, profile: { name: 'Cliente Agrupar' } }],
                messages: [{ id: whatsappMessageId, from: telefone, timestamp: String(proximoTimestamp), ...mensagemMeta }],
              },
            },
          ],
        },
      ],
    };
  }

  /** Manda as mensagens em seguida (sem esperar a decisão) e devolve os whatsapp_message_id. */
  async function mandar(telefone: string, conteudos: ConteudoDoCliente[], phoneNumberId = phoneNumberIdA): Promise<string[]> {
    const ids: string[] = [];
    for (const conteudo of conteudos) {
      const whatsappMessageId = `wamid.${randomUUID()}`;
      await processarWebhookWhatsapp(pool, montarPayload(phoneNumberId, telefone, whatsappMessageId, conteudo), agendarDecisao);
      ids.push(whatsappMessageId);
    }
    return ids;
  }

  /** Espera a fila de decisão esvaziar (as atrasadas, as que esperam e as que estão rodando). */
  async function esperarAsDecisoes(): Promise<void> {
    const limite = Date.now() + 15_000;
    await esperar(ESPERA_PARA_AGRUPAR_MS);
    while (Date.now() < limite) {
      const contagem = await filaDeDecisao.getJobCounts('delayed', 'waiting', 'active', 'prioritized');
      if (Object.values(contagem).every((quantidade) => quantidade === 0)) {
        return;
      }
      await esperar(50);
    }
    assert.fail('as decisões não terminaram a tempo');
  }

  async function lerMensagens(whatsappMessageIds: string[]) {
    const resultado = await pool.query<{ id: string; conversa_id: string; resposta_decidida_em: Date | null }>(
      'SELECT id, conversa_id, resposta_decidida_em FROM mensagem WHERE whatsapp_message_id = ANY($1) ORDER BY criado_em',
      [whatsappMessageIds],
    );
    return resultado.rows;
  }

  async function jobsDeEnvioDaConversa(conversaId: string) {
    const jobs = await filaDeEnvio.getJobs(['waiting', 'delayed', 'active', 'completed', 'failed']);
    return jobs.filter((job) => job.data.conversaId === conversaId);
  }

  function corpo(conteudo: ConteudoDaMensagem): string {
    return conteudo.tipo === 'texto' ? conteudo.texto : conteudo.corpo;
  }

  /** As mensagens ficaram todas decididas e a conversa teve exatamente uma resposta, a da mais nova. */
  async function respostaUnicaDoGrupo(whatsappMessageIds: string[]): Promise<ConteudoDaMensagem> {
    const mensagens = await lerMensagens(whatsappMessageIds);
    assert.equal(mensagens.length, whatsappMessageIds.length);
    assert.ok(mensagens.every((mensagem) => mensagem.resposta_decidida_em !== null), 'todas as mensagens do grupo ficam decididas');
    const jobs = await jobsDeEnvioDaConversa(mensagens[0]!.conversa_id);
    assert.equal(jobs.length, 1, 'uma resposta só para o grupo');
    assert.equal(jobs[0]!.id, `resposta-${mensagens.at(-1)!.id}`, 'o envio leva o id da mais nova');
    return jobs[0]!.data.conteudo;
  }

  before(async () => {
    pool = criarPoolDeConexoes(process.env.DATABASE_URL!);
    conexaoRedis = new Redis(process.env.REDIS_URL!, { maxRetriesPerRequest: null });
    conexaoDoWorker = new Redis(process.env.REDIS_URL!, { maxRetriesPerRequest: null });
    filaDeEnvio = new Queue<DadosJobEnvioWhatsapp>(`teste-agrupar-envio-${randomUUID()}`, { connection: conexaoRedis });
    filaDeDecisao = new Queue<DadosJobDecisaoResposta>(`teste-agrupar-decisao-${randomUUID()}`, { connection: conexaoRedis });
    decidirResposta = criarDecidirResposta({ pool, filaDeEnvio });
    agendarDecisao = criarAgendarDecisao({ filaDeDecisao, esperaParaAgruparMs: ESPERA_PARA_AGRUPAR_MS });
    workerDeDecisao = new Worker<DadosJobDecisaoResposta>(filaDeDecisao.name, async (job) => decidirResposta(job.data), {
      connection: conexaoDoWorker,
      concurrency: 5,
    });

    const resultado = await pool.query<{ id: string; nome: string }>(
      `INSERT INTO oficina (nome, nichos, whatsapp_phone_number_id) VALUES ('Oficina Agrupar A', '{borracharia}', $1), ('Oficina Agrupar B', '{mecanica}', $2)
       RETURNING id, nome`,
      [phoneNumberIdA, phoneNumberIdB],
    );
    oficinaAId = resultado.rows.find((oficina) => oficina.nome.endsWith('A'))!.id;
    oficinaBId = resultado.rows.find((oficina) => oficina.nome.endsWith('B'))!.id;
    await pool.query(
      `INSERT INTO servico (oficina_id, nome, tipo_preco, preco_centavos, ativo) VALUES ($1, 'Alinhamento', 'fixo', 8000, true)`,
      [oficinaAId],
    );
    await pool.query(
      `INSERT INTO pneu_estoque (oficina_id, largura, perfil, aro, marca, preco_centavos, quantidade) VALUES ($1, 175, 65, 14, 'Pirelli', 35000, 4)`,
      [oficinaAId],
    );
  });

  after(async () => {
    await workerDeDecisao.close();
    await conexaoDoWorker.quit();
    for (const fila of [filaDeDecisao, filaDeEnvio] as Queue[]) {
      await fila.obliterate({ force: true });
      await fila.close();
    }
    await conexaoRedis.quit();
    const oficinas = [[oficinaAId, oficinaBId]];
    for (const tabela of ['mensagem', 'conversa', 'cliente', 'servico', 'pneu_estoque']) {
      await pool.query(`DELETE FROM ${tabela} WHERE oficina_id = ANY($1)`, oficinas);
    }
    await pool.query('DELETE FROM oficina WHERE id = ANY($1)', oficinas);
    await pool.end();
  });

  it('3 textos seguidos ("oi", "tudo bem?", "quanto custa?"): uma resposta, a lista de preços, e as 3 decididas', async () => {
    const ids = await mandar('5511955550001', [{ texto: 'oi' }, { texto: 'tudo bem?' }, { texto: 'quanto custa?' }]);
    await esperarAsDecisoes();

    const conteudo = await respostaUnicaDoGrupo(ids);
    assert.equal(conteudo.tipo, 'lista');
    assert.equal(corpo(conteudo), TEXTO_DA_LISTA_DE_SERVICOS);
  });

  it('texto e um clique por último: responde ao clique', async () => {
    const ids = await mandar('5511955550002', [{ texto: 'oi' }, { idDaOpcao: 'menu:precos', titulo: 'Preços e serviços' }]);
    await esperarAsDecisoes();

    assert.equal(corpo(await respostaUnicaDoGrupo(ids)), TEXTO_DA_LISTA_DE_SERVICOS);
  });

  it('clique e um texto por último: responde aos textos juntados', async () => {
    const ids = await mandar('5511955550003', [{ idDaOpcao: 'menu:pneus', titulo: 'Consultar pneu' }, { texto: 'quanto' }, { texto: 'custa?' }]);
    await esperarAsDecisoes();

    // "quanto\ncusta?" ainda casa com "quanto custa" (o espaço da palavra-chave é qualquer espaço).
    const conteudo = await respostaUnicaDoGrupo(ids);
    assert.notEqual(conteudo.tipo, 'botoes', 'não é o pedido da medida do clique');
    assert.equal(corpo(conteudo), TEXTO_DA_LISTA_DE_SERVICOS);
  });

  it('"175/65" e "R14" em duas mensagens: o resultado do pneu', async () => {
    const ids = await mandar('5511955550004', [{ texto: '175/65' }, { texto: 'R14' }]);
    await esperarAsDecisoes();

    const conteudo = await respostaUnicaDoGrupo(ids);
    assert.equal(conteudo.tipo, 'botoes');
    assert.ok(corpo(conteudo).startsWith('Temos o pneu 175/65 R14:'), corpo(conteudo));
  });

  it('mensagens com mais que a espera de diferença: duas respostas', async () => {
    const telefone = '5511955550005';
    const [primeiraId] = await mandar(telefone, [{ texto: 'oi' }]);
    await esperarAsDecisoes();
    const [segundaId] = await mandar(telefone, [{ texto: 'quanto custa?' }]);
    await esperarAsDecisoes();

    const [primeira, segunda] = await lerMensagens([primeiraId!, segundaId!]);
    const jobs = await jobsDeEnvioDaConversa(primeira!.conversa_id);
    assert.deepEqual(jobs.map((job) => job.id).sort(), [`resposta-${primeira!.id}`, `resposta-${segunda!.id}`].sort());
  });

  it('queda entre enfileirar e marcar: a repetição da decisão não envia de novo e marca o grupo', async () => {
    const ids = await mandar('5511955550006', [{ texto: 'oi' }, { texto: 'quanto custa?' }]);
    // Tira os jobs da fila antes de rodarem, para decidir à mão.
    for (const mensagem of await lerMensagens(ids)) {
      await filaDeDecisao.remove(`decidir-${mensagem.id}`);
    }
    const [primeira, maisNova] = await lerMensagens(ids);
    const dadosDaDecisao: DadosJobDecisaoResposta = {
      oficinaId: oficinaAId,
      conversaId: maisNova!.conversa_id,
      mensagemId: maisNova!.id,
      idDaOpcaoEscolhida: null,
      destino: { phoneNumberId: phoneNumberIdA, telefoneWhatsapp: '5511955550006' },
    };
    // Fila que enfileira de verdade e cai logo depois, antes do COMMIT da decisão.
    const filaQueCaiDepoisDeEnfileirar = {
      add: async (...argumentos: Parameters<Queue<DadosJobEnvioWhatsapp>['add']>) => {
        await filaDeEnvio.add(...argumentos);
        throw new Error('o processo caiu');
      },
    } as unknown as Queue<DadosJobEnvioWhatsapp>;

    await assert.rejects(criarDecidirResposta({ pool, filaDeEnvio: filaQueCaiDepoisDeEnfileirar })(dadosDaDecisao), /o processo caiu/);
    assert.ok((await lerMensagens(ids)).every((mensagem) => mensagem.resposta_decidida_em === null), 'nada foi marcado');
    assert.equal((await jobsDeEnvioDaConversa(maisNova!.conversa_id)).length, 1);

    // A primeira roda antes (como na fila): espera a mais nova. A repetição da mais nova responde.
    assert.equal(await decidirResposta({ ...dadosDaDecisao, mensagemId: primeira!.id }), 'aguardando_a_mais_nova');
    assert.equal(await decidirResposta(dadosDaDecisao), 'respondeu');
    assert.equal(corpo(await respostaUnicaDoGrupo(ids)), TEXTO_DA_LISTA_DE_SERVICOS);
    assert.equal(await decidirResposta(dadosDaDecisao), 'ja_decidida');
  });

  it('webhook repetido com a resposta pendente agenda de novo sem job em dobro e responde uma vez', async () => {
    const telefone = '5511955550007';
    const whatsappMessageId = `wamid.${randomUUID()}`;
    const payload = montarPayload(phoneNumberIdA, telefone, whatsappMessageId, { texto: 'quanto custa?' });

    const primeiro = await processarWebhookWhatsapp(pool, payload, agendarDecisao);
    const repetido = await processarWebhookWhatsapp(pool, payload, agendarDecisao);
    assert.equal(primeiro.decisoesAgendadas, 1);
    assert.equal(repetido.respostasRetomadas, 1);
    const [mensagem] = await lerMensagens([whatsappMessageId]);
    const jobsDeDecisao = await filaDeDecisao.getJobs(['delayed', 'waiting', 'active', 'completed']);
    assert.equal(jobsDeDecisao.filter((job) => job.data.mensagemId === mensagem!.id).length, 1);
    await esperarAsDecisoes();

    assert.equal(corpo(await respostaUnicaDoGrupo([whatsappMessageId])), TEXTO_DA_LISTA_DE_SERVICOS);
  });

  it('bot pausado entre o registro e a decisão: não responde e marca todas', async () => {
    const ids = await mandar('5511955550008', [{ texto: 'oi' }, { texto: 'tem alguém aí?' }]);
    await alterarBotAtivo(pool, oficinaAId, false);
    try {
      await esperarAsDecisoes();
    } finally {
      await alterarBotAtivo(pool, oficinaAId, true);
    }

    const mensagens = await lerMensagens(ids);
    assert.ok(mensagens.every((mensagem) => mensagem.resposta_decidida_em !== null));
    assert.equal((await jobsDeEnvioDaConversa(mensagens[0]!.conversa_id)).length, 0);
  });

  it('isolamento: duas conversas da oficina A e uma da B ao mesmo tempo não se misturam', async () => {
    const idsDoPrimeiroCliente: string[] = [];
    const idsDoSegundoCliente: string[] = [];
    const idsDaOficinaB: string[] = [];
    // Intercaladas, como chegariam ao mesmo tempo.
    idsDoPrimeiroCliente.push(...(await mandar('5511955550009', [{ texto: 'oi' }])));
    idsDoSegundoCliente.push(...(await mandar('5511955550010', [{ texto: 'bom dia' }])));
    idsDaOficinaB.push(...(await mandar('5511955550009', [{ texto: 'oi' }], phoneNumberIdB)));
    idsDoPrimeiroCliente.push(...(await mandar('5511955550009', [{ texto: 'quanto custa?' }])));
    idsDaOficinaB.push(...(await mandar('5511955550009', [{ texto: 'blablabla' }], phoneNumberIdB)));
    await esperarAsDecisoes();

    assert.equal(corpo(await respostaUnicaDoGrupo(idsDoPrimeiroCliente)), TEXTO_DA_LISTA_DE_SERVICOS);
    assert.equal(corpo(await respostaUnicaDoGrupo(idsDoSegundoCliente)), mensagemDeBoasVindasPadrao('Oficina Agrupar A'));
    // Na B, o mesmo telefone é outro cliente: o grupo dela tem só as mensagens dela.
    const conteudoDaB = await respostaUnicaDoGrupo(idsDaOficinaB);
    assert.equal(corpo(conteudoDaB), mensagemDeBoasVindasPadrao('Oficina Agrupar B'));
    const conversas = new Set((await lerMensagens([...idsDoPrimeiroCliente, ...idsDoSegundoCliente, ...idsDaOficinaB])).map((mensagem) => mensagem.conversa_id));
    assert.equal(conversas.size, 3);
  });

  describe('encerramentos', () => {
    async function lerEtapa(conversaId: string) {
      const resultado = await pool.query('SELECT etapa_atual, contexto_etapa FROM conversa WHERE id = $1', [conversaId]);
      return resultado.rows[0];
    }

    it('"obrigado" sozinho: sem resposta, decidida, e a etapa e o contexto ficam como estavam', async () => {
      const telefone = '5511955550011';
      const [perguntaId] = await mandar(telefone, [{ idDaOpcao: 'menu:pneus', titulo: 'Consultar pneu' }]);
      await esperarAsDecisoes();
      const [pergunta] = await lerMensagens([perguntaId!]);
      const etapaAntes = await lerEtapa(pergunta!.conversa_id);
      assert.equal(etapaAntes.etapa_atual, 'aguardando_medida_do_pneu');

      const [obrigadoId] = await mandar(telefone, [{ texto: 'Obrigado!' }]);
      await esperarAsDecisoes();

      const [obrigado] = await lerMensagens([obrigadoId!]);
      assert.ok(obrigado!.resposta_decidida_em);
      assert.equal((await jobsDeEnvioDaConversa(pergunta!.conversa_id)).length, 1, 'só a resposta à pergunta');
      assert.deepEqual(await lerEtapa(pergunta!.conversa_id), etapaAntes);
    });

    it('figurinha sozinha, reação, e "ok" + figurinha + "valeu 👍" no mesmo grupo: sem resposta', async () => {
      const [figurinhaId] = await mandar('5511955550012', [{ figurinha: true }]);
      const grupoIds = await mandar('5511955550013', [{ texto: 'ok' }, { figurinha: true }, { texto: 'valeu 👍' }, { reacaoA: 'wamid.qualquer' }]);
      await esperarAsDecisoes();

      for (const ids of [[figurinhaId!], grupoIds]) {
        const mensagens = await lerMensagens(ids);
        assert.equal(mensagens.length, ids.length, 'a figurinha e a reação são gravadas como mensagens');
        assert.ok(mensagens.every((mensagem) => mensagem.resposta_decidida_em !== null));
        assert.equal((await jobsDeEnvioDaConversa(mensagens[0]!.conversa_id)).length, 0);
      }
    });

    it('encerramento junto com outro conteúdo no grupo: responde normalmente', async () => {
      const ids = await mandar('5511955550014', [{ texto: 'ok, obrigado' }, { texto: 'quanto custa?' }]);
      await esperarAsDecisoes();

      assert.equal(corpo(await respostaUnicaDoGrupo(ids)), TEXTO_DA_LISTA_DE_SERVICOS);
    });
  });

  describe('limite de respostas do bot por conversa', () => {
    /** Manda uma mensagem, espera a decisão e devolve a conversa. */
    async function mandarEDecidir(telefone: string, conteudo: ConteudoDoCliente, phoneNumberId = phoneNumberIdA): Promise<string> {
      const ids = await mandar(telefone, [conteudo], phoneNumberId);
      await esperarAsDecisoes();
      const [mensagem] = await lerMensagens(ids);
      assert.ok(mensagem!.resposta_decidida_em, 'a mensagem fica decidida, com ou sem resposta');
      return mensagem!.conversa_id;
    }

    async function lerConversa(conversaId: string) {
      const resultado = await pool.query<{ etapa_atual: string | null; quantidade_respostas_bot: number }>(
        'SELECT etapa_atual, quantidade_respostas_bot FROM conversa WHERE id = $1',
        [conversaId],
      );
      return resultado.rows[0]!;
    }

    async function gravarQuantidade(conversaId: string, quantidade: number): Promise<void> {
      await pool.query('UPDATE conversa SET quantidade_respostas_bot = $2 WHERE id = $1', [conversaId, quantidade]);
    }

    async function corposEnviados(conversaId: string): Promise<string[]> {
      const jobs = await jobsDeEnvioDaConversa(conversaId);
      return jobs.sort((primeiro, segundo) => primeiro.timestamp - segundo.timestamp).map((job) => corpo(job.data.conteudo));
    }

    it('limite 30: com 28 responde normal; com 29 manda o encaminhamento; com 30 fica em silêncio; a contagem só sobe quando responde', async () => {
      const telefone = '5511955550021';
      const conversaId = await mandarEDecidir(telefone, { texto: 'oi' });
      assert.equal((await lerConversa(conversaId)).quantidade_respostas_bot, 1, 'a primeira resposta conta');

      await gravarQuantidade(conversaId, 28);
      await mandarEDecidir(telefone, { texto: 'quanto custa?' });
      assert.deepEqual(await lerConversa(conversaId), { etapa_atual: 'escolhendo_servico', quantidade_respostas_bot: 29 });

      await mandarEDecidir(telefone, { texto: 'oi' });
      assert.deepEqual(await lerConversa(conversaId), { etapa_atual: 'escolhendo_servico', quantidade_respostas_bot: 30 }, 'o encaminhamento não muda a etapa');

      await mandarEDecidir(telefone, { texto: 'oi?' });
      await mandarEDecidir(telefone, { idDaOpcao: 'menu:precos', titulo: 'Preços e serviços' });
      assert.deepEqual(await lerConversa(conversaId), { etapa_atual: 'escolhendo_servico', quantidade_respostas_bot: 30 });

      const enviados = await corposEnviados(conversaId);
      assert.deepEqual(enviados.slice(1), [TEXTO_DA_LISTA_DE_SERVICOS, TEXTO_DE_ENCAMINHAMENTO_PELO_LIMITE], 'depois do limite, nenhum envio');
      const encaminhamento = (await jobsDeEnvioDaConversa(conversaId)).find((job) => corpo(job.data.conteudo) === TEXTO_DE_ENCAMINHAMENTO_PELO_LIMITE)!;
      assert.deepEqual(encaminhamento.data.conteudo, { tipo: 'texto', texto: TEXTO_DE_ENCAMINHAMENTO_PELO_LIMITE }, 'texto simples');
    });

    it('encerramento não conta no limite', async () => {
      const telefone = '5511955550022';
      const conversaId = await mandarEDecidir(telefone, { texto: 'oi' });
      await gravarQuantidade(conversaId, 28);
      await mandarEDecidir(telefone, { texto: 'obrigado!' });
      assert.equal((await lerConversa(conversaId)).quantidade_respostas_bot, 28);
      assert.equal((await jobsDeEnvioDaConversa(conversaId)).length, 1);
    });

    it('conversa recomeçada depois de 12h: a contagem zera e o bot responde (o recomeço conta 1)', async () => {
      const telefone = '5511955550023';
      const conversaId = await mandarEDecidir(telefone, { texto: 'oi' });
      await gravarQuantidade(conversaId, 30);
      await mandarEDecidir(telefone, { texto: 'quanto custa?' });
      assert.equal((await jobsDeEnvioDaConversa(conversaId)).length, 1, 'no limite, sem resposta');

      proximoTimestamp += INTERVALO_PARA_RECOMECAR_A_CONVERSA_EM_HORAS * 60 * 60 + 60;
      await mandarEDecidir(telefone, { texto: 'quanto custa?' });
      assert.deepEqual(await lerConversa(conversaId), { etapa_atual: 'escolhendo_servico', quantidade_respostas_bot: 1 });
      assert.deepEqual((await corposEnviados(conversaId)).at(-1), TEXTO_DA_LISTA_DE_SERVICOS);
    });

    it('limite personalizado (5) na oficina B: 4 respostas, o encaminhamento e silêncio; a A, com o padrão, não é afetada', async () => {
      await atualizarDadosDaOficina(pool, oficinaBId, { limiteRespostasBotPorConversa: 5 });
      const telefone = '5511955550024';
      let conversaBId = '';
      for (let numeroDaMensagem = 1; numeroDaMensagem <= 6; numeroDaMensagem += 1) {
        conversaBId = await mandarEDecidir(telefone, { texto: `oi ${numeroDaMensagem}` }, phoneNumberIdB);
      }
      const enviadosNaB = await corposEnviados(conversaBId);
      assert.equal(enviadosNaB.length, 5);
      assert.equal(enviadosNaB.at(-1), TEXTO_DE_ENCAMINHAMENTO_PELO_LIMITE);
      assert.ok(enviadosNaB.slice(0, 4).every((corpoEnviado) => corpoEnviado !== TEXTO_DE_ENCAMINHAMENTO_PELO_LIMITE));
      assert.equal((await lerConversa(conversaBId)).quantidade_respostas_bot, 5);

      // Mesmo telefone na oficina A, com 5 respostas já dadas: o limite da A (30) vale, não o da B.
      const conversaAId = await mandarEDecidir(telefone, { texto: 'oi' });
      assert.notEqual(conversaAId, conversaBId);
      await gravarQuantidade(conversaAId, 5);
      await mandarEDecidir(telefone, { texto: 'quanto custa?' });
      assert.deepEqual(await lerConversa(conversaAId), { etapa_atual: 'escolhendo_servico', quantidade_respostas_bot: 6 });
      assert.equal((await lerConversa(conversaBId)).quantidade_respostas_bot, 5);
    });
  });

  it('montarDadosDoJobDeDecisao leva o id do clique e o destino do evento', () => {
    const dados = montarDadosDoJobDeDecisao({
      evento: {
        tipoEvento: 'mensagem_recebida',
        phoneNumberId: 'PHONE',
        telefoneWhatsapp: '5511900000000',
        nomePerfil: null,
        whatsappMessageId: 'wamid.x',
        tipo: 'interactive',
        conteudoTexto: 'Preços',
        idDaOpcaoEscolhida: 'menu:precos',
        recebidaEm: new Date(),
      },
      oficinaId: 'oficina',
      conversaId: 'conversa',
      mensagemId: 'mensagem',
    });
    assert.deepEqual(dados, {
      oficinaId: 'oficina',
      conversaId: 'conversa',
      mensagemId: 'mensagem',
      idDaOpcaoEscolhida: 'menu:precos',
      destino: { phoneNumberId: 'PHONE', telefoneWhatsapp: '5511900000000' },
    });
  });
});
