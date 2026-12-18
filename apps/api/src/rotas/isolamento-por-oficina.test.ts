import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { criarAmbienteDeTeste, type AmbienteDeTeste, type UsuarioDeTeste } from '../testes/ambiente-de-teste.ts';

const CORPO_NAO_ENCONTRADO = { mensagem: 'Não encontrado' };
const CORPO_SEM_PERMISSAO = { mensagem: 'Sem permissão' };

// Teste de integração: precisa do Postgres do docker-compose com as migrações aplicadas.
describe('isolamento por oficina no painel', { skip: !process.env.DATABASE_URL && 'DATABASE_URL não definida' }, () => {
  let ambiente: AmbienteDeTeste;
  let oficinaAId: string;
  let oficinaBId: string;
  let donoA: UsuarioDeTeste;
  let donoB: UsuarioDeTeste;
  let mecanicoA: UsuarioDeTeste;
  let superAdmin: UsuarioDeTeste;
  let clienteAId: string;
  let clienteBId: string;

  async function requisitar(metodo: 'GET' | 'PATCH', url: string, usuario?: UsuarioDeTeste, corpo?: object) {
    return ambiente.app.inject({ method: metodo, url, cookies: usuario?.cookies ?? {}, ...(corpo ? { payload: corpo } : {}) });
  }

  async function lerOficinaDoBanco(oficinaId: string) {
    const resultado = await ambiente.pool.query('SELECT nome, endereco, formas_pagamento, ativa FROM oficina WHERE id = $1', [oficinaId]);
    return resultado.rows[0];
  }

  before(async () => {
    ambiente = await criarAmbienteDeTeste();
    oficinaAId = await ambiente.criarOficina({ nome: `Mecânica A ${ambiente.sufixoUnico}` });
    oficinaBId = await ambiente.criarOficina({ nome: `Borracharia B ${ambiente.sufixoUnico}`, nichos: ['borracharia'] });
    donoA = await ambiente.criarUsuarioLogado('dono', oficinaAId);
    donoB = await ambiente.criarUsuarioLogado('dono', oficinaBId);
    mecanicoA = await ambiente.criarUsuarioLogado('mecanico', oficinaAId);
    superAdmin = await ambiente.criarUsuarioLogado('super_admin', null);
    clienteAId = (await ambiente.criarClienteComVeiculo(oficinaAId)).clienteId;
    clienteBId = (await ambiente.criarClienteComVeiculo(oficinaBId)).clienteId;
  });

  after(async () => {
    await ambiente.encerrar();
  });

  describe('GET /oficina', () => {
    it('cada usuário vê só a própria oficina, sem os campos do WhatsApp', async () => {
      const respostaDonoA = await requisitar('GET', '/oficina', donoA);
      const respostaDonoB = await requisitar('GET', '/oficina', donoB);
      const respostaMecanicoA = await requisitar('GET', '/oficina', mecanicoA);

      assert.equal(respostaDonoA.statusCode, 200);
      assert.equal(respostaDonoA.json().id, oficinaAId);
      assert.equal(respostaDonoB.json().id, oficinaBId);
      assert.equal(respostaMecanicoA.statusCode, 200);
      assert.equal(respostaMecanicoA.json().id, oficinaAId);
      assert.deepEqual(Object.keys(respostaDonoA.json()).sort(), [
        'avisoForaDoHorarioAtivo',
        'botAtivo',
        'capacidadeAtendimentosSimultaneos',
        'endereco',
        'formasPagamento',
        'fusoHorario',
        'id',
        'limiteRespostasBotPorConversa',
        'mensagemAtendimentoHumano',
        'mensagemBoasVindas',
        'mensagemForaDoHorario',
        'nichos',
        'nome',
      ]);
    });

    it('super_admin recebe 403 e sem login recebe 401', async () => {
      const respostaSuperAdmin = await requisitar('GET', '/oficina', superAdmin);
      assert.equal(respostaSuperAdmin.statusCode, 403);
      assert.deepEqual(respostaSuperAdmin.json(), CORPO_SEM_PERMISSAO);
      assert.equal((await requisitar('GET', '/oficina')).statusCode, 401);
    });

    it('ignora oficinaId na query string: a oficina vem só do login', async () => {
      const resposta = await requisitar('GET', `/oficina?oficinaId=${oficinaBId}`, donoA);
      assert.equal(resposta.json().id, oficinaAId);
    });
  });

  describe('PATCH /oficina', () => {
    it('o dono A altera a oficina A e a oficina B não muda', async () => {
      const oficinaBAntes = await lerOficinaDoBanco(oficinaBId);

      const resposta = await requisitar('PATCH', '/oficina', donoA, {
        nome: `Mecânica A Renomeada ${ambiente.sufixoUnico}`,
        endereco: 'Rua das Flores, 10',
        formasPagamento: 'Pix, cartão',
      });

      assert.equal(resposta.statusCode, 200);
      assert.equal(resposta.json().id, oficinaAId);
      assert.equal(resposta.json().nome, `Mecânica A Renomeada ${ambiente.sufixoUnico}`);
      assert.equal(resposta.json().endereco, 'Rua das Flores, 10');
      assert.equal(resposta.json().formasPagamento, 'Pix, cartão');
      assert.deepEqual(await lerOficinaDoBanco(oficinaBId), oficinaBAntes);
    });

    it('campo ausente não muda; null apaga o endereço', async () => {
      const resposta = await requisitar('PATCH', '/oficina', donoA, { endereco: null });
      assert.equal(resposta.statusCode, 200);
      assert.equal(resposta.json().endereco, null);
      assert.equal(resposta.json().formasPagamento, 'Pix, cartão');
    });

    it('o mecânico recebe 403 e nada muda', async () => {
      const oficinaAAntes = await lerOficinaDoBanco(oficinaAId);
      const resposta = await requisitar('PATCH', '/oficina', mecanicoA, { nome: 'Tentativa do mecânico' });
      assert.equal(resposta.statusCode, 403);
      assert.deepEqual(await lerOficinaDoBanco(oficinaAId), oficinaAAntes);
    });

    it('recusa com 400 campos não permitidos (oficinaId, ativa, whatsapp_phone_number_id) e nada muda', async () => {
      const oficinaAAntes = await lerOficinaDoBanco(oficinaAId);
      const oficinaBAntes = await lerOficinaDoBanco(oficinaBId);

      for (const corpoProibido of [
        { nome: 'Invasão', oficinaId: oficinaBId },
        { ativa: false },
        { whatsapp_phone_number_id: 'numero-de-outro' },
      ]) {
        const resposta = await requisitar('PATCH', '/oficina', donoA, corpoProibido);
        assert.equal(resposta.statusCode, 400, `deveria recusar ${JSON.stringify(corpoProibido)}`);
      }

      assert.deepEqual(await lerOficinaDoBanco(oficinaAId), oficinaAAntes);
      assert.deepEqual(await lerOficinaDoBanco(oficinaBId), oficinaBAntes);
    });

    it('recusa com 400 nome vazio ou só com espaços, e corpo vazio', async () => {
      const oficinaAAntes = await lerOficinaDoBanco(oficinaAId);
      assert.equal((await requisitar('PATCH', '/oficina', donoA, { nome: '' })).statusCode, 400);
      const respostaSoEspacos = await requisitar('PATCH', '/oficina', donoA, { nome: '   ' });
      assert.equal(respostaSoEspacos.statusCode, 400);
      assert.deepEqual(respostaSoEspacos.json(), { mensagem: 'O nome da oficina não pode ficar vazio' });
      assert.equal((await requisitar('PATCH', '/oficina', donoA, {})).statusCode, 400);
      assert.deepEqual(await lerOficinaDoBanco(oficinaAId), oficinaAAntes);
    });

    it('super_admin recebe 403 e sem login recebe 401', async () => {
      assert.equal((await requisitar('PATCH', '/oficina', superAdmin, { nome: 'X' })).statusCode, 403);
      assert.equal((await requisitar('PATCH', '/oficina', undefined, { nome: 'X' })).statusCode, 401);
    });
  });

  describe('PATCH /oficina: capacidade de atendimentos simultâneos (#30)', () => {
    async function lerCapacidadeDoBanco(oficinaId: string): Promise<number> {
      const resultado = await ambiente.pool.query('SELECT capacidade_atendimentos_simultaneos FROM oficina WHERE id = $1', [oficinaId]);
      return resultado.rows[0].capacidade_atendimentos_simultaneos;
    }

    it('PATCH só com a capacidade responde 200 e o GET devolve o novo valor', async () => {
      const resposta = await requisitar('PATCH', '/oficina', donoA, { capacidadeAtendimentosSimultaneos: 3 });

      assert.equal(resposta.statusCode, 200, resposta.body);
      assert.equal(resposta.json().capacidadeAtendimentosSimultaneos, 3);
      assert.equal((await requisitar('GET', '/oficina', donoA)).json().capacidadeAtendimentosSimultaneos, 3);
    });

    it('a capacidade muda junto com outros campos', async () => {
      const resposta = await requisitar('PATCH', '/oficina', donoA, { formasPagamento: 'Pix', capacidadeAtendimentosSimultaneos: 20 });

      assert.equal(resposta.statusCode, 200, resposta.body);
      assert.equal(resposta.json().formasPagamento, 'Pix');
      assert.equal(resposta.json().capacidadeAtendimentosSimultaneos, 20);
    });

    it('recusa com 400 capacidade 0, 21, fração, texto ou null, e nada muda', async () => {
      await requisitar('PATCH', '/oficina', donoA, { capacidadeAtendimentosSimultaneos: 2 });

      for (const capacidadeInvalida of [0, 21, 1.5, '2', null]) {
        const resposta = await requisitar('PATCH', '/oficina', donoA, { capacidadeAtendimentosSimultaneos: capacidadeInvalida });
        assert.equal(resposta.statusCode, 400, `deveria recusar ${JSON.stringify(capacidadeInvalida)}: ${resposta.body}`);
      }
      assert.equal(await lerCapacidadeDoBanco(oficinaAId), 2);
    });

    it('mecânico e super_admin recebem 403, e sem login 401', async () => {
      const corpo = { capacidadeAtendimentosSimultaneos: 5 };
      assert.equal((await requisitar('PATCH', '/oficina', mecanicoA, corpo)).statusCode, 403);
      assert.equal((await requisitar('PATCH', '/oficina', superAdmin, corpo)).statusCode, 403);
      assert.equal((await requisitar('PATCH', '/oficina', undefined, corpo)).statusCode, 401);
      assert.notEqual(await lerCapacidadeDoBanco(oficinaAId), 5);
    });

    it('o PATCH da oficina B não muda a capacidade da A', async () => {
      await requisitar('PATCH', '/oficina', donoA, { capacidadeAtendimentosSimultaneos: 4 });

      const resposta = await requisitar('PATCH', '/oficina', donoB, { capacidadeAtendimentosSimultaneos: 7 });

      assert.equal(resposta.statusCode, 200, resposta.body);
      assert.equal(resposta.json().id, oficinaBId);
      assert.equal(await lerCapacidadeDoBanco(oficinaAId), 4);
      assert.equal(await lerCapacidadeDoBanco(oficinaBId), 7);
    });
  });

  describe('fuso horário da oficina (#89)', () => {
    async function lerFusoDoBanco(oficinaId: string): Promise<string> {
      const resultado = await ambiente.pool.query('SELECT fuso_horario FROM oficina WHERE id = $1', [oficinaId]);
      return resultado.rows[0].fuso_horario;
    }

    it('GET /oficina devolve o fuso; oficina nova vem com America/Sao_Paulo', async () => {
      const oficinaNovaId = await ambiente.criarOficina();
      const donoDaOficinaNova = await ambiente.criarUsuarioLogado('dono', oficinaNovaId);

      const resposta = await requisitar('GET', '/oficina', donoDaOficinaNova);

      assert.equal(resposta.statusCode, 200);
      assert.equal(resposta.json().fusoHorario, 'America/Sao_Paulo');
    });

    it('PATCH com America/Manaus responde 200 e o GET devolve o novo valor', async () => {
      const resposta = await requisitar('PATCH', '/oficina', donoA, { fusoHorario: 'America/Manaus' });

      assert.equal(resposta.statusCode, 200, resposta.body);
      assert.equal(resposta.json().fusoHorario, 'America/Manaus');
      assert.equal((await requisitar('GET', '/oficina', donoA)).json().fusoHorario, 'America/Manaus');
      assert.equal((await requisitar('GET', '/oficina', mecanicoA)).json().fusoHorario, 'America/Manaus');
    });

    it('recusa com 400 fuso fora da lista, null ou número, e nada muda', async () => {
      await requisitar('PATCH', '/oficina', donoA, { fusoHorario: 'America/Belem' });

      for (const fusoInvalido of ['America/New_York', 'UTC', 'america/sao_paulo', '', null, 3]) {
        const resposta = await requisitar('PATCH', '/oficina', donoA, { fusoHorario: fusoInvalido });
        assert.equal(resposta.statusCode, 400, `deveria recusar ${JSON.stringify(fusoInvalido)}: ${resposta.body}`);
      }
      assert.equal(await lerFusoDoBanco(oficinaAId), 'America/Belem');
    });

    it('mecânico e super_admin recebem 403, e sem login 401', async () => {
      const corpo = { fusoHorario: 'America/Cuiaba' };
      assert.equal((await requisitar('PATCH', '/oficina', mecanicoA, corpo)).statusCode, 403);
      assert.equal((await requisitar('PATCH', '/oficina', superAdmin, corpo)).statusCode, 403);
      assert.equal((await requisitar('PATCH', '/oficina', undefined, corpo)).statusCode, 401);
      assert.notEqual(await lerFusoDoBanco(oficinaAId), 'America/Cuiaba');
    });

    it('o PATCH da oficina B não muda o fuso da A', async () => {
      await requisitar('PATCH', '/oficina', donoA, { fusoHorario: 'America/Recife' });

      const resposta = await requisitar('PATCH', '/oficina', donoB, { fusoHorario: 'America/Rio_Branco' });

      assert.equal(resposta.statusCode, 200, resposta.body);
      assert.equal(resposta.json().id, oficinaBId);
      assert.equal(await lerFusoDoBanco(oficinaAId), 'America/Recife');
      assert.equal(await lerFusoDoBanco(oficinaBId), 'America/Rio_Branco');
    });
  });

  describe('mensagens padrão (#34)', () => {
    it('GET devolve as três mensagens (null numa oficina nova) e botAtivo', async () => {
      const oficinaNovaId = await ambiente.criarOficina();
      const donoDaOficinaNova = await ambiente.criarUsuarioLogado('dono', oficinaNovaId);

      const oficina = (await requisitar('GET', '/oficina', donoDaOficinaNova)).json();

      assert.equal(oficina.mensagemBoasVindas, null);
      assert.equal(oficina.mensagemForaDoHorario, null);
      assert.equal(oficina.mensagemAtendimentoHumano, null);
      assert.equal(oficina.botAtivo, true);
    });

    it('PATCH grava as mensagens com trim, e null ou vazio volta ao padrão', async () => {
      const resposta = await requisitar('PATCH', '/oficina', donoA, {
        mensagemBoasVindas: '  Olá! 🚗 Como posso ajudar?  ',
        mensagemForaDoHorario: 'Estamos fechados agora.',
        mensagemAtendimentoHumano: 'Um mecânico já vai te responder.',
      });
      assert.equal(resposta.statusCode, 200, resposta.body);
      assert.equal(resposta.json().mensagemBoasVindas, 'Olá! 🚗 Como posso ajudar?');

      const oficina = (await requisitar('GET', '/oficina', mecanicoA)).json();
      assert.equal(oficina.mensagemForaDoHorario, 'Estamos fechados agora.');
      assert.equal(oficina.mensagemAtendimentoHumano, 'Um mecânico já vai te responder.');

      const voltaAoPadrao = await requisitar('PATCH', '/oficina', donoA, { mensagemForaDoHorario: null, mensagemAtendimentoHumano: '  ' });
      assert.equal(voltaAoPadrao.json().mensagemForaDoHorario, null);
      assert.equal(voltaAoPadrao.json().mensagemAtendimentoHumano, null);
      assert.equal(voltaAoPadrao.json().mensagemBoasVindas, 'Olá! 🚗 Como posso ajudar?');
    });

    it('mensagem com 1025 caracteres ou numérica responde 400 e nada muda', async () => {
      await requisitar('PATCH', '/oficina', donoA, { mensagemBoasVindas: 'Antes' });

      const longa = await requisitar('PATCH', '/oficina', donoA, { mensagemBoasVindas: 'x'.repeat(1025) });
      assert.equal(longa.statusCode, 400);
      assert.deepEqual(longa.json(), { mensagem: 'A mensagem de boas-vindas pode ter no máximo 1024 caracteres' });
      assert.equal((await requisitar('PATCH', '/oficina', donoA, { mensagemBoasVindas: 'x'.repeat(1024) })).statusCode, 200);
      await requisitar('PATCH', '/oficina', donoA, { mensagemBoasVindas: 'Antes' });

      const numerica = await requisitar('PATCH', '/oficina', donoA, { mensagemForaDoHorario: 123 });
      assert.equal(numerica.statusCode, 400);
      assert.equal(numerica.json().code, 'FST_ERR_VALIDATION');
      assert.equal((await requisitar('GET', '/oficina', donoA)).json().mensagemBoasVindas, 'Antes');
    });

    it('mecânico recebe 403 ao alterar as mensagens', async () => {
      assert.equal((await requisitar('PATCH', '/oficina', mecanicoA, { mensagemBoasVindas: 'Do mecânico' })).statusCode, 403);
    });
  });

  describe('aviso de fora do horário ligado ou desligado (#17)', () => {
    async function lerAvisoAtivoDoBanco(oficinaId: string): Promise<boolean> {
      const resultado = await ambiente.pool.query('SELECT aviso_fora_do_horario_ativo FROM oficina WHERE id = $1', [oficinaId]);
      return resultado.rows[0].aviso_fora_do_horario_ativo;
    }

    it('oficina nova vem com o aviso ligado; PATCH com false e true responde 200 e o GET devolve', async () => {
      const oficinaNovaId = await ambiente.criarOficina();
      const donoDaOficinaNova = await ambiente.criarUsuarioLogado('dono', oficinaNovaId);
      assert.equal((await requisitar('GET', '/oficina', donoDaOficinaNova)).json().avisoForaDoHorarioAtivo, true);

      const desliga = await requisitar('PATCH', '/oficina', donoA, { avisoForaDoHorarioAtivo: false });
      assert.equal(desliga.statusCode, 200, desliga.body);
      assert.equal(desliga.json().avisoForaDoHorarioAtivo, false);
      assert.equal((await requisitar('GET', '/oficina', mecanicoA)).json().avisoForaDoHorarioAtivo, false);

      const liga = await requisitar('PATCH', '/oficina', donoA, { avisoForaDoHorarioAtivo: true });
      assert.equal(liga.statusCode, 200, liga.body);
      assert.equal((await requisitar('GET', '/oficina', donoA)).json().avisoForaDoHorarioAtivo, true);
    });

    it('null ou "false" (texto) respondem 400 e nada muda', async () => {
      for (const valorInvalido of [null, 'false']) {
        const resposta = await requisitar('PATCH', '/oficina', donoA, { avisoForaDoHorarioAtivo: valorInvalido });
        assert.equal(resposta.statusCode, 400, JSON.stringify(valorInvalido));
      }
      assert.equal(await lerAvisoAtivoDoBanco(oficinaAId), true);
    });

    it('mecânico recebe 403 e nada muda', async () => {
      assert.equal((await requisitar('PATCH', '/oficina', mecanicoA, { avisoForaDoHorarioAtivo: false })).statusCode, 403);
      assert.equal(await lerAvisoAtivoDoBanco(oficinaAId), true);
    });

    it('o dono da B desliga o aviso só da B; o da A continua ligado', async () => {
      const resposta = await requisitar('PATCH', '/oficina', donoB, { avisoForaDoHorarioAtivo: false });
      assert.equal(resposta.statusCode, 200, resposta.body);
      assert.equal(resposta.json().id, oficinaBId);
      assert.equal(await lerAvisoAtivoDoBanco(oficinaBId), false);
      assert.equal(await lerAvisoAtivoDoBanco(oficinaAId), true);
      await requisitar('PATCH', '/oficina', donoB, { avisoForaDoHorarioAtivo: true });
    });
  });

  describe('limite de respostas do bot por conversa (#18)', () => {
    async function lerLimiteDoBanco(oficinaId: string): Promise<number> {
      const resultado = await ambiente.pool.query('SELECT limite_respostas_bot_por_conversa FROM oficina WHERE id = $1', [oficinaId]);
      return resultado.rows[0].limite_respostas_bot_por_conversa;
    }

    it('oficina nova vem com 30; PATCH com 5 e 100 responde 200 e o GET devolve', async () => {
      const oficinaNovaId = await ambiente.criarOficina();
      const donoDaOficinaNova = await ambiente.criarUsuarioLogado('dono', oficinaNovaId);
      assert.equal((await requisitar('GET', '/oficina', donoDaOficinaNova)).json().limiteRespostasBotPorConversa, 30);

      for (const limite of [5, 100]) {
        const resposta = await requisitar('PATCH', '/oficina', donoA, { limiteRespostasBotPorConversa: limite });
        assert.equal(resposta.statusCode, 200, resposta.body);
        assert.equal(resposta.json().limiteRespostasBotPorConversa, limite);
        assert.equal((await requisitar('GET', '/oficina', mecanicoA)).json().limiteRespostasBotPorConversa, limite);
      }
      await requisitar('PATCH', '/oficina', donoA, { limiteRespostasBotPorConversa: 30 });
    });

    it('4, 101, 7.5, "30" (texto) e null respondem 400 e nada muda', async () => {
      for (const valorInvalido of [4, 101, 7.5, '30', null]) {
        const resposta = await requisitar('PATCH', '/oficina', donoA, { limiteRespostasBotPorConversa: valorInvalido });
        assert.equal(resposta.statusCode, 400, JSON.stringify(valorInvalido));
      }
      assert.equal(await lerLimiteDoBanco(oficinaAId), 30);
    });

    it('mecânico recebe 403 e nada muda', async () => {
      assert.equal((await requisitar('PATCH', '/oficina', mecanicoA, { limiteRespostasBotPorConversa: 10 })).statusCode, 403);
      assert.equal(await lerLimiteDoBanco(oficinaAId), 30);
    });

    it('o dono da B muda o limite só da B; o da A continua 30', async () => {
      const resposta = await requisitar('PATCH', '/oficina', donoB, { limiteRespostasBotPorConversa: 12 });
      assert.equal(resposta.statusCode, 200, resposta.body);
      assert.equal(resposta.json().id, oficinaBId);
      assert.equal(await lerLimiteDoBanco(oficinaBId), 12);
      assert.equal(await lerLimiteDoBanco(oficinaAId), 30);
      await requisitar('PATCH', '/oficina', donoB, { limiteRespostasBotPorConversa: 30 });
    });
  });

  describe('PATCH /oficina/bot (#34)', () => {
    async function lerBotAtivoDoBanco(oficinaId: string): Promise<boolean> {
      const resultado = await ambiente.pool.query('SELECT bot_ativo FROM oficina WHERE id = $1', [oficinaId]);
      return resultado.rows[0].bot_ativo;
    }

    it('pausa e reativa o bot, respondendo os dados da oficina', async () => {
      const pausa = await requisitar('PATCH', '/oficina/bot', donoA, { botAtivo: false });
      assert.equal(pausa.statusCode, 200, pausa.body);
      assert.equal(pausa.json().id, oficinaAId);
      assert.equal(pausa.json().botAtivo, false);
      assert.equal((await requisitar('GET', '/oficina', mecanicoA)).json().botAtivo, false);

      const reativa = await requisitar('PATCH', '/oficina/bot', donoA, { botAtivo: true });
      assert.equal(reativa.statusCode, 200);
      assert.equal(reativa.json().botAtivo, true);
      assert.equal(await lerBotAtivoDoBanco(oficinaAId), true);
    });

    it('PATCH /oficina com botAtivo responde 400 e não pausa', async () => {
      const resposta = await requisitar('PATCH', '/oficina', donoA, { botAtivo: false });
      assert.equal(resposta.statusCode, 400);
      assert.equal(await lerBotAtivoDoBanco(oficinaAId), true);
    });

    it('corpo vazio, botAtivo null, "false" em texto ou campo extra respondem 400', async () => {
      for (const corpo of [{}, { botAtivo: null }, { botAtivo: 'false' }, { botAtivo: false, oficinaId: oficinaBId }]) {
        const resposta = await requisitar('PATCH', '/oficina/bot', donoA, corpo);
        assert.equal(resposta.statusCode, 400, `${JSON.stringify(corpo)}: ${resposta.body}`);
      }
      assert.equal(await lerBotAtivoDoBanco(oficinaAId), true);
    });

    it('mecânico e super_admin recebem 403, e sem login 401', async () => {
      const corpo = { botAtivo: false };
      assert.equal((await requisitar('PATCH', '/oficina/bot', mecanicoA, corpo)).statusCode, 403);
      assert.equal((await requisitar('PATCH', '/oficina/bot', superAdmin, corpo)).statusCode, 403);
      assert.equal((await requisitar('PATCH', '/oficina/bot', undefined, corpo)).statusCode, 401);
      assert.equal(await lerBotAtivoDoBanco(oficinaAId), true);
    });

    it('o dono da B não pausa o bot da A', async () => {
      const resposta = await requisitar('PATCH', '/oficina/bot', donoB, { botAtivo: false });
      try {
        assert.equal(resposta.statusCode, 200);
        assert.equal(resposta.json().id, oficinaBId);
        assert.equal(await lerBotAtivoDoBanco(oficinaBId), false);
        assert.equal(await lerBotAtivoDoBanco(oficinaAId), true);
      } finally {
        await requisitar('PATCH', '/oficina/bot', donoB, { botAtivo: true });
      }
    });
  });

  describe('GET /clientes/:id', () => {
    it('o dono A e o mecânico A leem o cliente da oficina A com os veículos', async () => {
      for (const usuario of [donoA, mecanicoA]) {
        const resposta = await requisitar('GET', `/clientes/${clienteAId}`, usuario);
        assert.equal(resposta.statusCode, 200);
        const cliente = resposta.json();
        assert.equal(cliente.id, clienteAId);
        assert.deepEqual(Object.keys(cliente).sort(), ['criadoEm', 'id', 'nome', 'telefoneWhatsapp', 'veiculos']);
        assert.equal(cliente.veiculos.length, 1);
        assert.deepEqual(Object.keys(cliente.veiculos[0]).sort(), ['ano', 'id', 'modelo', 'placa']);
      }
    });

    it('cliente da oficina B responde 404 com o mesmo corpo de um id inexistente', async () => {
      const respostaOutraOficina = await requisitar('GET', `/clientes/${clienteBId}`, donoA);
      const respostaInexistente = await requisitar('GET', `/clientes/${randomUUID()}`, donoA);

      assert.equal(respostaOutraOficina.statusCode, 404);
      assert.equal(respostaInexistente.statusCode, 404);
      assert.equal(respostaOutraOficina.body, respostaInexistente.body);
      assert.deepEqual(respostaOutraOficina.json(), CORPO_NAO_ENCONTRADO);
    });

    it('id que não é UUID responde 404 (e não 500)', async () => {
      for (const idInvalido of ['123', 'nao-e-uuid', `${clienteAId}x`]) {
        const resposta = await requisitar('GET', `/clientes/${idInvalido}`, donoA);
        assert.equal(resposta.statusCode, 404, `id ${idInvalido}`);
        assert.deepEqual(resposta.json(), CORPO_NAO_ENCONTRADO);
      }
    });

    it('super_admin recebe 403 e sem login recebe 401', async () => {
      assert.equal((await requisitar('GET', `/clientes/${clienteAId}`, superAdmin)).statusCode, 403);
      assert.equal((await requisitar('GET', `/clientes/${clienteAId}`)).statusCode, 401);
    });

    it('cliente anonimizado aparece com os dados pessoais nulos', async () => {
      const { clienteId } = await ambiente.criarClienteComVeiculo(oficinaAId);
      await ambiente.pool.query('UPDATE cliente SET anonimizado_em = now() WHERE id = $1', [clienteId]);

      const cliente = (await requisitar('GET', `/clientes/${clienteId}`, donoA)).json();
      assert.equal(cliente.nome, null);
      assert.equal(cliente.telefoneWhatsapp, null);
      assert.equal(cliente.veiculos[0].placa, null);
      assert.equal(cliente.veiculos[0].modelo, 'Gol');
    });
  });
});
