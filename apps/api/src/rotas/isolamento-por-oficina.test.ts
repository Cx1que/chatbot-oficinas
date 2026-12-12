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
        'botAtivo',
        'capacidadeAtendimentosSimultaneos',
        'endereco',
        'formasPagamento',
        'id',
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
