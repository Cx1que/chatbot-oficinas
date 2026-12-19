import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as esperar } from 'node:timers/promises';
import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { criarPoolDeConexoes, type PoolDeConexoes } from '@oficinabot/banco';
import { confirmarAgendamentoDoBot, TEXTO_HORARIO_PREENCHIDO, TEXTO_SERVICO_INDISPONIVEL } from '@oficinabot/core';
import type { ConteudoDaMensagem, DadosJobDecisaoResposta, DadosJobEnvioWhatsapp } from '@oficinabot/whatsapp';
import { criarAgendarDecisao, montarDadosDoJobDeDecisao, type AgendarDecisao } from './agendar-decisao.ts';
import { processarWebhookWhatsapp } from './processar-webhook-whatsapp.ts';
import { criarDecidirResposta, type DecidirResposta, type MensagemRegistrada } from './responder-mensagem.ts';

const variaveisFaltando = !process.env.DATABASE_URL || !process.env.REDIS_URL;
/** Espera pequena para os testes; em produção, WORKER_ESPERA_PARA_AGRUPAR_MS (padrão 4000). */
const ESPERA_PARA_AGRUPAR_MS = 400;

interface AgendamentoGravado {
  id: string;
  oficina_id: string;
  cliente_id: string;
  servico_id: string;
  inicio: Date;
  status: string;
  origem: string;
  mensagem_confirmacao_id: string | null;
}

// Integração: Postgres e Redis do docker-compose, com a fila de decisão e um Worker do BullMQ de verdade.
describe('agendar pelo bot, do clique à gravação (#13)', { skip: variaveisFaltando && 'DATABASE_URL ou REDIS_URL não definida' }, () => {
  const phoneNumberIdA = `teste-agendar-a-${randomUUID()}`;
  const phoneNumberIdB = `teste-agendar-b-${randomUUID()}`;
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
  let servicoAId: string;
  let servicoBId: string;
  /** Segundos do timestamp do WhatsApp: cada mensagem é um segundo mais nova que a anterior. */
  let proximoTimestamp = Math.floor(Date.now() / 1000);

  function montarPayload(phoneNumberId: string, telefone: string, whatsappMessageId: string, idDaOpcao: string): object {
    proximoTimestamp += 1;
    return {
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: phoneNumberId },
                contacts: [{ wa_id: telefone, profile: { name: 'Cliente Agendar' } }],
                messages: [
                  {
                    id: whatsappMessageId,
                    from: telefone,
                    timestamp: String(proximoTimestamp),
                    type: 'interactive',
                    interactive: { type: 'list_reply', list_reply: { id: idDaOpcao, title: 'Opção' } },
                  },
                ],
              },
            },
          ],
        },
      ],
    };
  }

  /** Registra o clique e agenda a decisão (sem esperar); devolve o id da mensagem gravada. */
  async function mandarClique(telefone: string, idDaOpcao: string, phoneNumberId = phoneNumberIdA, agendar = agendarDecisao): Promise<string> {
    const whatsappMessageId = `wamid.${randomUUID()}`;
    await processarWebhookWhatsapp(pool, montarPayload(phoneNumberId, telefone, whatsappMessageId, idDaOpcao), agendar);
    const resultado = await pool.query<{ id: string }>('SELECT id FROM mensagem WHERE whatsapp_message_id = $1', [whatsappMessageId]);
    return resultado.rows[0]!.id;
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

  async function respostaDaMensagem(mensagemId: string): Promise<ConteudoDaMensagem> {
    const job = await filaDeEnvio.getJob(`resposta-${mensagemId}`);
    assert.ok(job, `a mensagem ${mensagemId} teve resposta`);
    return job.data.conteudo;
  }

  /** Clica, espera a decisão e devolve a resposta do bot a esse clique. */
  async function clicar(telefone: string, idDaOpcao: string, phoneNumberId = phoneNumberIdA): Promise<ConteudoDaMensagem> {
    const mensagemId = await mandarClique(telefone, idDaOpcao, phoneNumberId);
    await esperarAsDecisoes();
    return respostaDaMensagem(mensagemId);
  }

  function corpo(conteudo: ConteudoDaMensagem): string {
    return conteudo.tipo === 'texto' ? conteudo.texto : conteudo.corpo;
  }

  function idsDasLinhas(conteudo: ConteudoDaMensagem): string[] {
    assert.equal(conteudo.tipo, 'lista');
    return conteudo.tipo === 'lista' ? conteudo.secoes.flatMap((secao) => secao.linhas.map((linha) => linha.id)) : [];
  }

  function idDoBotao(conteudo: ConteudoDaMensagem, titulo: string): string {
    assert.equal(conteudo.tipo, 'botoes');
    const botao = conteudo.tipo === 'botoes' ? conteudo.botoes.find((botaoDaMensagem) => botaoDaMensagem.titulo === titulo) : undefined;
    assert.ok(botao, `botão "${titulo}"`);
    return botao.id;
  }

  /** Do serviço até a mensagem de confirmação, escolhendo o primeiro dia e o horário da posição pedida. */
  async function chegarNaConfirmacao(telefone: string, posicaoDoHorario = 0): Promise<{ idDoConfirmar: string; inicio: Date }> {
    const dias = await clicar(telefone, `agendar:servico:${servicoAId}`);
    const horarios = await clicar(telefone, idsDasLinhas(dias)[0]!);
    const idDoHorario = idsDasLinhas(horarios)[posicaoDoHorario]!;
    const confirmacao = await clicar(telefone, idDoHorario);
    assert.match(corpo(confirmacao), /^Confirma o agendamento\?/);
    return { idDoConfirmar: idDoBotao(confirmacao, 'Confirmar'), inicio: new Date(idDoHorario.slice(`agendar:horario:${servicoAId}:`.length)) };
  }

  async function agendamentosDoServico(servicoId: string): Promise<AgendamentoGravado[]> {
    const resultado = await pool.query<AgendamentoGravado>(
      `SELECT id, oficina_id, cliente_id, servico_id, inicio, status, origem, mensagem_confirmacao_id FROM agendamento WHERE servico_id = $1 ORDER BY criado_em`,
      [servicoId],
    );
    return resultado.rows;
  }

  async function clienteDoTelefone(telefone: string, oficinaId = oficinaAId): Promise<string> {
    const resultado = await pool.query<{ id: string }>('SELECT id FROM cliente WHERE oficina_id = $1 AND telefone_whatsapp = $2', [oficinaId, telefone]);
    return resultado.rows[0]!.id;
  }

  before(async () => {
    pool = criarPoolDeConexoes(process.env.DATABASE_URL!);
    conexaoRedis = new Redis(process.env.REDIS_URL!, { maxRetriesPerRequest: null });
    conexaoDoWorker = new Redis(process.env.REDIS_URL!, { maxRetriesPerRequest: null });
    filaDeEnvio = new Queue<DadosJobEnvioWhatsapp>(`teste-agendar-envio-${randomUUID()}`, { connection: conexaoRedis });
    filaDeDecisao = new Queue<DadosJobDecisaoResposta>(`teste-agendar-decisao-${randomUUID()}`, { connection: conexaoRedis });
    decidirResposta = criarDecidirResposta({ pool, filaDeEnvio });
    agendarDecisao = criarAgendarDecisao({ filaDeDecisao, esperaParaAgruparMs: ESPERA_PARA_AGRUPAR_MS });
    workerDeDecisao = new Worker<DadosJobDecisaoResposta>(filaDeDecisao.name, async (job) => decidirResposta(job.data), {
      connection: conexaoDoWorker,
      concurrency: 5,
    });

    // Duas oficinas abertas todos os dias das 08:00 às 18:00, capacidade 1 (o padrão), sem o aviso de fora do horário (#17), que depende da hora do teste.
    const resultado = await pool.query<{ id: string; nome: string }>(
      `INSERT INTO oficina (nome, nichos, whatsapp_phone_number_id, endereco, aviso_fora_do_horario_ativo)
       VALUES ('Oficina Agendar A', '{mecanica}', $1, 'Rua A, 10', false), ('Oficina Agendar B', '{mecanica}', $2, NULL, false)
       RETURNING id, nome`,
      [phoneNumberIdA, phoneNumberIdB],
    );
    oficinaAId = resultado.rows.find((oficina) => oficina.nome.endsWith('A'))!.id;
    oficinaBId = resultado.rows.find((oficina) => oficina.nome.endsWith('B'))!.id;
    await pool.query(
      `INSERT INTO horario_funcionamento (oficina_id, dia_semana, hora_abertura, hora_fechamento)
       SELECT oficina_id, dia, '08:00', '18:00' FROM unnest($1::uuid[]) AS oficina_id, generate_series(0, 6) AS dia`,
      [[oficinaAId, oficinaBId]],
    );
    const inserirServico = async (oficinaId: string, nome: string) =>
      (
        await pool.query<{ id: string }>(
          `INSERT INTO servico (oficina_id, nome, tipo_preco, preco_centavos, duracao_estimada_minutos, ativo) VALUES ($1, $2, 'fixo', 8000, 60, true) RETURNING id`,
          [oficinaId, nome],
        )
      ).rows[0]!.id;
    servicoAId = await inserirServico(oficinaAId, 'Alinhamento');
    servicoBId = await inserirServico(oficinaBId, 'Balanceamento');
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
    // agendamento antes de mensagem (mensagem_confirmacao_id) e de cliente e serviço.
    for (const tabela of ['agendamento', 'mensagem', 'conversa', 'cliente', 'servico', 'horario_funcionamento']) {
      await pool.query(`DELETE FROM ${tabela} WHERE oficina_id = ANY($1)`, oficinas);
    }
    await pool.query('DELETE FROM oficina WHERE id = ANY($1)', oficinas);
    await pool.end();
  });

  it('do menu ao "Confirmar": 1 agendamento, origem bot, do cliente da conversa, status agendado; a resposta é o "Agendado!" com o endereço', async () => {
    const telefone = '5511944440001';
    const servicos = await clicar(telefone, 'menu:agendar');
    assert.equal(corpo(servicos), 'Para qual serviço você quer agendar?');
    assert.deepEqual(idsDasLinhas(servicos), [`agendar:servico:${servicoAId}`]);

    const { idDoConfirmar, inicio } = await chegarNaConfirmacao(telefone);
    const mensagemDoConfirmarId = await mandarClique(telefone, idDoConfirmar);
    await esperarAsDecisoes();

    const resposta = await respostaDaMensagem(mensagemDoConfirmarId);
    assert.match(corpo(resposta), /^✅ Agendado! Alinhamento (hoje|amanhã|na |no ).* às \d\d:\d\d\. Te esperamos!\n📍 Rua A, 10$/);
    const agendamentos = await agendamentosDoServico(servicoAId);
    assert.equal(agendamentos.length, 1);
    assert.deepEqual(
      { ...agendamentos[0]!, id: undefined },
      {
        id: undefined,
        oficina_id: oficinaAId,
        cliente_id: await clienteDoTelefone(telefone),
        servico_id: servicoAId,
        inicio,
        status: 'agendado',
        origem: 'bot',
        mensagem_confirmacao_id: mensagemDoConfirmarId,
      },
    );
    const conversa = await pool.query<{ etapa_atual: string; contexto_etapa: object }>(
      `SELECT etapa_atual, contexto_etapa FROM conversa WHERE oficina_id = $1 AND cliente_id = $2`,
      [oficinaAId, await clienteDoTelefone(telefone)],
    );
    assert.deepEqual(conversa.rows[0], { etapa_atual: 'agendado', contexto_etapa: { agendamentoId: agendamentos[0]!.id } });
    await pool.query('DELETE FROM agendamento WHERE servico_id = $1', [servicoAId]);
  });

  it('queda depois de gravar (antes de enfileirar e depois de enfileirar): a repetição do job não grava outro nem envia duas vezes', async () => {
    const telefone = '5511944440002';
    const { idDoConfirmar } = await chegarNaConfirmacao(telefone, 1);
    // A decisão do "Confirmar" não vai para a fila: roda aqui, com uma fila de envio que cai.
    let mensagemRegistrada: MensagemRegistrada | undefined;
    const mensagemId = await mandarClique(telefone, idDoConfirmar, phoneNumberIdA, async (registrada) => {
      mensagemRegistrada = registrada;
    });
    const dadosDaDecisao = montarDadosDoJobDeDecisao(mensagemRegistrada!);
    const filaQueCaiAntesDeEnfileirar = {
      add: async () => {
        throw new Error('o processo caiu antes de enfileirar');
      },
    } as unknown as Queue<DadosJobEnvioWhatsapp>;
    const filaQueCaiDepoisDeEnfileirar = {
      add: async (...argumentos: Parameters<Queue<DadosJobEnvioWhatsapp>['add']>) => {
        await filaDeEnvio.add(...argumentos);
        throw new Error('o processo caiu depois de enfileirar');
      },
    } as unknown as Queue<DadosJobEnvioWhatsapp>;

    await assert.rejects(criarDecidirResposta({ pool, filaDeEnvio: filaQueCaiAntesDeEnfileirar })(dadosDaDecisao), /antes de enfileirar/);
    assert.equal((await agendamentosDoServico(servicoAId)).length, 1, 'o agendamento ficou gravado antes da resposta');
    await assert.rejects(criarDecidirResposta({ pool, filaDeEnvio: filaQueCaiDepoisDeEnfileirar })(dadosDaDecisao), /depois de enfileirar/);
    assert.equal(await decidirResposta(dadosDaDecisao), 'respondeu');
    assert.equal(await decidirResposta(dadosDaDecisao), 'ja_decidida');

    const agendamentos = await agendamentosDoServico(servicoAId);
    assert.equal(agendamentos.length, 1, 'um agendamento só');
    assert.equal(agendamentos[0]!.mensagem_confirmacao_id, mensagemId);
    const envios = (await filaDeEnvio.getJobs(['waiting', 'delayed', 'active', 'completed', 'failed'])).filter((job) => job.data.mensagemRecebidaId === mensagemId);
    assert.equal(envios.length, 1, 'um envio só');
    assert.match(corpo(envios[0]!.data.conteudo), /^✅ Agendado!/);
    await pool.query('DELETE FROM agendamento WHERE servico_id = $1', [servicoAId]);
  });

  it('a gravação de uma tentativa anterior (queda antes do COMMIT da decisão) é reconhecida pela mensagem do clique', async () => {
    const telefone = '5511944440003';
    const { idDoConfirmar, inicio } = await chegarNaConfirmacao(telefone);
    let mensagemRegistrada: MensagemRegistrada | undefined;
    const mensagemId = await mandarClique(telefone, idDoConfirmar, phoneNumberIdA, async (registrada) => {
      mensagemRegistrada = registrada;
    });
    const anterior = await confirmarAgendamentoDoBot(pool, oficinaAId, { conversaId: mensagemRegistrada!.conversaId, mensagemId, servicoId: servicoAId, inicio });
    assert.equal(anterior.situacao, 'criado');

    assert.equal(await decidirResposta(montarDadosDoJobDeDecisao(mensagemRegistrada!)), 'respondeu');
    assert.equal((await agendamentosDoServico(servicoAId)).length, 1);
    assert.match(corpo(await respostaDaMensagem(mensagemId)), /^✅ Agendado!/);
    await pool.query('DELETE FROM agendamento WHERE servico_id = $1', [servicoAId]);
  });

  it('dois "Confirmar" (mensagens diferentes, toque duplo): 1 agendamento, e o segundo responde "Agendado!" de novo', async () => {
    const telefone = '5511944440004';
    const { idDoConfirmar } = await chegarNaConfirmacao(telefone);
    const primeira = await clicar(telefone, idDoConfirmar);
    const segunda = await clicar(telefone, idDoConfirmar);

    assert.match(corpo(primeira), /^✅ Agendado!/);
    assert.equal(corpo(segunda), corpo(primeira));
    assert.equal((await agendamentosDoServico(servicoAId)).length, 1);
    await pool.query('DELETE FROM agendamento WHERE servico_id = $1', [servicoAId]);
  });

  it('dois clientes confirmando o mesmo horário (capacidade 1): 1 criado; o outro recebe "acabou de ser preenchido" com outros horários', async () => {
    const telefoneDoPrimeiro = '5511944440005';
    const telefoneDoSegundo = '5511944440006';
    const doPrimeiro = await chegarNaConfirmacao(telefoneDoPrimeiro);
    const doSegundo = await chegarNaConfirmacao(telefoneDoSegundo);
    assert.equal(doSegundo.idDoConfirmar, doPrimeiro.idDoConfirmar, 'os dois viram o mesmo horário livre');

    // Os dois cliques chegam juntos: as decisões rodam ao mesmo tempo (concurrency 5).
    const [mensagemDoPrimeiroId, mensagemDoSegundoId] = await Promise.all([
      mandarClique(telefoneDoPrimeiro, doPrimeiro.idDoConfirmar),
      mandarClique(telefoneDoSegundo, doSegundo.idDoConfirmar),
    ]);
    await esperarAsDecisoes();

    const agendamentos = await agendamentosDoServico(servicoAId);
    assert.equal(agendamentos.length, 1, 'um agendamento só no horário');
    const respostas = [await respostaDaMensagem(mensagemDoPrimeiroId!), await respostaDaMensagem(mensagemDoSegundoId!)];
    const vencedor = agendamentos[0]!.mensagem_confirmacao_id === mensagemDoPrimeiroId ? 0 : 1;
    assert.match(corpo(respostas[vencedor]!), /^✅ Agendado!/);
    const perdedor = respostas[1 - vencedor]!;
    assert.equal(corpo(perdedor), TEXTO_HORARIO_PREENCHIDO);
    const outrosHorarios = idsDasLinhas(perdedor);
    assert.ok(outrosHorarios.length > 0);
    assert.ok(!outrosHorarios.includes(`agendar:horario:${servicoAId}:${doPrimeiro.inicio.toISOString()}`), 'o horário preenchido não aparece mais');
    await pool.query('DELETE FROM agendamento WHERE servico_id = $1', [servicoAId]);
  });

  it('isolamento: o cliente da oficina B não vê nem agenda o serviço da oficina A', async () => {
    const telefone = '5511944440007';
    const servicos = await clicar(telefone, 'menu:agendar', phoneNumberIdB);
    assert.deepEqual(idsDasLinhas(servicos), [`agendar:servico:${servicoBId}`]);

    const diasDeA = await clicar(telefone, `agendar:servico:${servicoAId}`, phoneNumberIdB);
    assert.ok(corpo(diasDeA).startsWith(TEXTO_SERVICO_INDISPONIVEL));
    assert.deepEqual(idsDasLinhas(diasDeA), [`agendar:servico:${servicoBId}`]);

    // Um "Confirmar" forjado com o serviço de A e um horário válido na agenda de A.
    const inicioValidoEmA = (await chegarNaConfirmacao('5511944440008')).inicio;
    const confirmarForjado = await clicar(telefone, `agendar:confirmar:${servicoAId}:${inicioValidoEmA.toISOString()}`, phoneNumberIdB);
    assert.ok(corpo(confirmarForjado).startsWith(TEXTO_SERVICO_INDISPONIVEL));
    assert.equal((await agendamentosDoServico(servicoAId)).length, 0);
    const agendamentosDeB = await pool.query('SELECT id FROM agendamento WHERE oficina_id = $1', [oficinaBId]);
    assert.equal(agendamentosDeB.rowCount, 0);
  });
});
