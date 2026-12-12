import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as esperar } from 'node:timers/promises';
import { criarAmbienteDeTeste, type AmbienteDeTeste, type UsuarioDeTeste } from '../testes/ambiente-de-teste.ts';

const CORPO_NAO_ENCONTRADO = { mensagem: 'Não encontrado' };

interface PneuNaResposta {
  id: string;
  largura: number;
  perfil: number;
  aro: number;
  medida: string;
  marca: string | null;
  precoCentavos: number;
  quantidade: number;
  atualizadoEm: string;
}

// Teste de integração: precisa do Postgres com as migrações aplicadas.
describe('estoque de pneus (#28)', { skip: !process.env.DATABASE_URL && 'DATABASE_URL não definida' }, () => {
  let ambiente: AmbienteDeTeste;
  let oficinaAId: string;
  let oficinaBId: string;
  let donoA: UsuarioDeTeste;
  let donoB: UsuarioDeTeste;
  let mecanicoA: UsuarioDeTeste;
  let superAdmin: UsuarioDeTeste;

  function requisitar(metodo: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, usuario?: UsuarioDeTeste, corpo?: object) {
    return ambiente.app.inject({ method: metodo, url, cookies: usuario?.cookies ?? {}, ...(corpo ? { payload: corpo } : {}) });
  }

  async function cadastrar(usuario: UsuarioDeTeste, dados: object): Promise<PneuNaResposta> {
    const resposta = await requisitar('POST', '/pneus', usuario, dados);
    assert.equal(resposta.statusCode, 201, resposta.body);
    return resposta.json();
  }

  async function listar(usuario: UsuarioDeTeste, consulta = ''): Promise<PneuNaResposta[]> {
    const resposta = await requisitar('GET', `/pneus${consulta}`, usuario);
    assert.equal(resposta.statusCode, 200, resposta.body);
    return resposta.json();
  }

  before(async () => {
    ambiente = await criarAmbienteDeTeste();
    oficinaAId = await ambiente.criarOficina({ nichos: ['borracharia'] });
    oficinaBId = await ambiente.criarOficina({ nichos: ['borracharia'] });
    donoA = await ambiente.criarUsuarioLogado('dono', oficinaAId);
    donoB = await ambiente.criarUsuarioLogado('dono', oficinaBId);
    mecanicoA = await ambiente.criarUsuarioLogado('mecanico', oficinaAId);
    superAdmin = await ambiente.criarUsuarioLogado('super_admin', null);
  });

  after(async () => {
    await ambiente.encerrar();
  });

  describe('CRUD', () => {
    it('POST cadastra com todos os campos e responde 201 com a medida formatada', async () => {
      const resposta = await requisitar('POST', '/pneus', donoA, { largura: 175, perfil: 65, aro: 14, marca: '  Pirelli ', precoCentavos: 35000, quantidade: 4 });

      assert.equal(resposta.statusCode, 201);
      const pneu = resposta.json();
      assert.deepEqual(Object.keys(pneu).sort(), ['aro', 'atualizadoEm', 'id', 'largura', 'marca', 'medida', 'perfil', 'precoCentavos', 'quantidade']);
      assert.deepEqual(
        { ...pneu, id: undefined, atualizadoEm: undefined },
        { id: undefined, atualizadoEm: undefined, largura: 175, perfil: 65, aro: 14, medida: '175/65 R14', marca: 'Pirelli', precoCentavos: 35000, quantidade: 4 },
      );
      assert.match(pneu.atualizadoEm, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    });

    it('quantidade começa em 0 e marca vazia vira null', async () => {
      const pneu = await cadastrar(donoA, { largura: 185, perfil: 60, aro: 15, marca: '', precoCentavos: 40000 });
      assert.equal(pneu.quantidade, 0);
      assert.equal(pneu.marca, null);
    });

    it('PATCH altera só os campos enviados e atualiza atualizadoEm', async () => {
      const criado = await cadastrar(donoA, { largura: 195, perfil: 55, aro: 15, marca: 'Goodyear', precoCentavos: 45000, quantidade: 2 });
      await esperar(10);

      const resposta = await requisitar('PATCH', `/pneus/${criado.id}`, donoA, { quantidade: 7, precoCentavos: 43000 });

      assert.equal(resposta.statusCode, 200);
      const alterado = resposta.json();
      assert.deepEqual({ ...alterado, atualizadoEm: undefined }, { ...criado, quantidade: 7, precoCentavos: 43000, atualizadoEm: undefined });
      assert.ok(new Date(alterado.atualizadoEm) > new Date(criado.atualizadoEm), 'atualizadoEm deveria avançar');
    });

    it('PATCH com marca null tira a marca; corpo vazio responde 400', async () => {
      const criado = await cadastrar(donoA, { largura: 165, perfil: 70, aro: 13, marca: 'Firestone', precoCentavos: 30000 });
      assert.equal((await requisitar('PATCH', `/pneus/${criado.id}`, donoA, { marca: null })).json().marca, null);
      assert.equal((await requisitar('PATCH', `/pneus/${criado.id}`, donoA, {})).statusCode, 400);
    });

    it('DELETE exclui de verdade e responde 204; depois, 404', async () => {
      const criado = await cadastrar(donoA, { largura: 215, perfil: 50, aro: 17, precoCentavos: 60000 });

      const resposta = await requisitar('DELETE', `/pneus/${criado.id}`, donoA);
      assert.equal(resposta.statusCode, 204);
      assert.equal(resposta.body, '');
      const noBanco = await ambiente.pool.query('SELECT 1 FROM pneu_estoque WHERE id = $1', [criado.id]);
      assert.equal(noBanco.rowCount, 0);
      assert.equal((await requisitar('DELETE', `/pneus/${criado.id}`, donoA)).statusCode, 404);
    });

    it('regra violada no core responde 400 com { mensagem }', async () => {
      const resposta = await requisitar('POST', '/pneus', donoA, { largura: 69, perfil: 65, aro: 14, precoCentavos: 100 });
      assert.equal(resposta.statusCode, 400);
      assert.match(resposta.json().mensagem, /largura do pneu precisa ser um inteiro de 70 a 400/);
      assert.equal((await requisitar('POST', '/pneus', donoA, { largura: 175, perfil: 65, aro: 14 })).statusCode, 400); // sem preço
    });
  });

  describe('GET /pneus: filtros', () => {
    before(async () => {
      for (const dados of [
        { largura: 175, perfil: 70, aro: 14, marca: 'Michelin', precoCentavos: 38000, quantidade: 0 },
        { largura: 175, perfil: 65, aro: 15, marca: 'Pirelli', precoCentavos: 39000, quantidade: 1 },
        { largura: 205, perfil: 65, aro: 14, marca: 'Pirelli', precoCentavos: 50000, quantidade: 3 },
      ]) {
        await cadastrar(donoA, dados);
      }
    });

    it('sem filtro lista tudo, inclusive pneus com quantidade 0, ordenado por largura, perfil, aro e marca', async () => {
      const pneus = await listar(donoA);
      assert.ok(pneus.some((pneu) => pneu.quantidade === 0 && pneu.marca === 'Michelin'));
      const chaves = pneus.map((pneu) => [pneu.largura, pneu.perfil, pneu.aro]);
      const ordenadas = [...chaves].sort((primeira, segunda) => primeira[0]! - segunda[0]! || primeira[1]! - segunda[1]! || primeira[2]! - segunda[2]!);
      assert.deepEqual(chaves, ordenadas);
    });

    it('filtros isolados e combinados fazem busca exata', async () => {
      const medidas = async (consulta: string) => (await listar(donoA, consulta)).map((pneu) => `${pneu.medida} ${pneu.marca ?? '-'}`);

      assert.deepEqual(await medidas('?largura=205'), ['205/65 R14 Pirelli']);
      assert.ok((await medidas('?largura=175')).every((medida) => medida.startsWith('175/')));
      assert.ok((await medidas('?perfil=65')).every((medida) => medida.includes('/65 ')));
      assert.ok((await medidas('?aro=14')).every((medida) => medida.includes(' R14 ')));
      assert.deepEqual(await medidas('?largura=175&perfil=65&aro=14'), ['175/65 R14 Pirelli']);
      assert.deepEqual(await medidas('?largura=175&aro=15'), ['175/65 R15 Pirelli']);
      assert.deepEqual(await medidas('?largura=999'), []);
    });

    it('query que não é inteiro responde 400', async () => {
      for (const consulta of ['?largura=abc', '?perfil=6.5', '?aro=quatorze']) {
        assert.equal((await requisitar('GET', `/pneus${consulta}`, donoA)).statusCode, 400, consulta);
      }
    });
  });

  describe('duplicata de medida e marca', () => {
    it('mesma medida com a marca em outra caixa responde 409 explicando o pneu', async () => {
      await cadastrar(donoA, { largura: 225, perfil: 45, aro: 18, marca: 'Bridgestone', precoCentavos: 80000 });
      const resposta = await requisitar('POST', '/pneus', donoA, { largura: 225, perfil: 45, aro: 18, marca: 'BRIDGESTONE', precoCentavos: 1 });
      assert.equal(resposta.statusCode, 409);
      assert.deepEqual(resposta.json(), { mensagem: 'Já existe o pneu 225/45 R18 da marca "BRIDGESTONE" nesta oficina' });
    });

    it('mesma medida sem marca duas vezes responde 409; com marca diferente, pode', async () => {
      await cadastrar(donoA, { largura: 235, perfil: 60, aro: 16, precoCentavos: 70000 });
      const semMarcaDeNovo = await requisitar('POST', '/pneus', donoA, { largura: 235, perfil: 60, aro: 16, marca: '  ', precoCentavos: 1 });
      assert.equal(semMarcaDeNovo.statusCode, 409);
      assert.equal(semMarcaDeNovo.json().mensagem, 'Já existe o pneu 235/60 R16 sem marca nesta oficina');
      await cadastrar(donoA, { largura: 235, perfil: 60, aro: 16, marca: 'Dunlop', precoCentavos: 70000 });
    });

    it('PATCH para uma medida e marca que já existem responde 409 e nada muda', async () => {
      await cadastrar(donoA, { largura: 245, perfil: 40, aro: 19, marca: 'Continental', precoCentavos: 90000 });
      const outro = await cadastrar(donoA, { largura: 245, perfil: 40, aro: 20, marca: 'Continental', precoCentavos: 95000 });

      const resposta = await requisitar('PATCH', `/pneus/${outro.id}`, donoA, { aro: 19, marca: 'continental' });

      assert.equal(resposta.statusCode, 409);
      assert.match(resposta.json().mensagem, /245\/40 R19 da marca "continental"/);
      const relido = (await listar(donoA, '?largura=245&aro=20'))[0];
      assert.equal(relido?.id, outro.id);
    });
  });

  describe('permissões e corpo', () => {
    it('mecânico consulta (200) mas recebe 403 ao cadastrar, alterar e excluir', async () => {
      const pneu = await cadastrar(donoA, { largura: 155, perfil: 80, aro: 13, precoCentavos: 25000 });
      assert.equal((await requisitar('GET', '/pneus', mecanicoA)).statusCode, 200);
      assert.equal((await requisitar('POST', '/pneus', mecanicoA, { largura: 155, perfil: 70, aro: 13, precoCentavos: 1 })).statusCode, 403);
      assert.equal((await requisitar('PATCH', `/pneus/${pneu.id}`, mecanicoA, { quantidade: 1 })).statusCode, 403);
      assert.equal((await requisitar('DELETE', `/pneus/${pneu.id}`, mecanicoA)).statusCode, 403);
    });

    it('super_admin recebe 403 em todas; sem login, 401', async () => {
      const pneuId = randomUUID();
      assert.equal((await requisitar('GET', '/pneus', superAdmin)).statusCode, 403);
      assert.equal((await requisitar('POST', '/pneus', superAdmin, { largura: 175, perfil: 65, aro: 14, precoCentavos: 1 })).statusCode, 403);
      assert.equal((await requisitar('PATCH', `/pneus/${pneuId}`, superAdmin, { quantidade: 1 })).statusCode, 403);
      assert.equal((await requisitar('DELETE', `/pneus/${pneuId}`, superAdmin)).statusCode, 403);
      assert.equal((await requisitar('GET', '/pneus')).statusCode, 401);
      assert.equal((await requisitar('DELETE', `/pneus/${pneuId}`)).statusCode, 401);
    });

    it('oficinaId, id ou outro campo extra no corpo responde 400', async () => {
      const pneu = await cadastrar(donoA, { largura: 145, perfil: 80, aro: 12, precoCentavos: 20000 });
      const base = { largura: 145, perfil: 70, aro: 12, precoCentavos: 1 };
      assert.equal((await requisitar('POST', '/pneus', donoA, { ...base, oficinaId: oficinaBId })).statusCode, 400);
      assert.equal((await requisitar('POST', '/pneus', donoA, { ...base, id: randomUUID() })).statusCode, 400);
      assert.equal((await requisitar('PATCH', `/pneus/${pneu.id}`, donoA, { estoqueMinimo: 2 })).statusCode, 400);
    });

    it('id inválido ou inexistente responde 404', async () => {
      for (const pneuId of ['abc', randomUUID()]) {
        const respostaPatch = await requisitar('PATCH', `/pneus/${pneuId}`, donoA, { quantidade: 1 });
        const respostaDelete = await requisitar('DELETE', `/pneus/${pneuId}`, donoA);
        assert.equal(respostaPatch.statusCode, 404);
        assert.deepEqual(respostaPatch.json(), CORPO_NAO_ENCONTRADO);
        assert.equal(respostaDelete.statusCode, 404);
        assert.deepEqual(respostaDelete.json(), CORPO_NAO_ENCONTRADO);
      }
    });
  });

  describe('isolamento por oficina', () => {
    it('a oficina B não lista, não altera e não apaga pneu da A (404 igual a inexistente)', async () => {
      const pneuDaA = await cadastrar(donoA, { largura: 265, perfil: 70, aro: 16, marca: 'Yokohama', precoCentavos: 85000, quantidade: 2 });

      assert.equal((await listar(donoB)).some((pneu) => pneu.id === pneuDaA.id), false);
      const respostaPatch = await requisitar('PATCH', `/pneus/${pneuDaA.id}`, donoB, { quantidade: 99 });
      const respostaDelete = await requisitar('DELETE', `/pneus/${pneuDaA.id}`, donoB);
      const respostaInexistente = await requisitar('PATCH', `/pneus/${randomUUID()}`, donoB, { quantidade: 99 });
      assert.equal(respostaPatch.statusCode, 404);
      assert.equal(respostaDelete.statusCode, 404);
      assert.equal(respostaPatch.body, respostaInexistente.body);

      const pneuDaANoBanco = (await listar(donoA, '?largura=265')).find((pneu) => pneu.id === pneuDaA.id);
      assert.deepEqual(pneuDaANoBanco, pneuDaA);
    });

    it('a mesma medida e marca pode existir nas duas oficinas', async () => {
      const dados = { largura: 275, perfil: 55, aro: 20, marca: 'Toyo', precoCentavos: 99000 };
      await cadastrar(donoA, dados);
      await cadastrar(donoB, dados);
    });
  });
});
