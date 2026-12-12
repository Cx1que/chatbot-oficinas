import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { criarAmbienteDeTeste, type AmbienteDeTeste, type UsuarioDeTeste } from '../testes/ambiente-de-teste.ts';

const CORPO_NAO_ENCONTRADO = { mensagem: 'Não encontrado' };

interface ServicoDoCatalogoNaResposta {
  id: string;
  nicho: 'mecanica' | 'borracharia';
  nome: string;
  descricao: string | null;
  tipoPrecoSugerido: string;
  duracaoEstimadaMinutosSugerida: number | null;
  servicoIdDaOficina: string | null;
}

// Teste de integração: precisa do Postgres com as migrações aplicadas (inclusive o catálogo padrão).
describe('catálogo de serviços (#24 a #27)', { skip: !process.env.DATABASE_URL && 'DATABASE_URL não definida' }, () => {
  let ambiente: AmbienteDeTeste;
  let oficinaBorrachariaId: string;
  let oficinaMistaId: string;
  let donoBorracharia: UsuarioDeTeste;
  let donoMista: UsuarioDeTeste;
  let mecanicoMista: UsuarioDeTeste;
  let superAdmin: UsuarioDeTeste;

  function requisitar(metodo: 'GET' | 'POST' | 'PATCH', url: string, usuario?: UsuarioDeTeste, corpo?: object) {
    return ambiente.app.inject({ method: metodo, url, cookies: usuario?.cookies ?? {}, ...(corpo ? { payload: corpo } : {}) });
  }

  async function catalogoDe(usuario: UsuarioDeTeste, consulta = ''): Promise<ServicoDoCatalogoNaResposta[]> {
    const resposta = await requisitar('GET', `/servicos-padrao${consulta}`, usuario);
    assert.equal(resposta.statusCode, 200);
    return resposta.json();
  }

  async function modeloDoCatalogo(nome: string): Promise<ServicoDoCatalogoNaResposta> {
    const modelo = (await catalogoDe(donoMista, '?todos=true')).find((servico) => servico.nome === nome);
    assert.ok(modelo, `modelo "${nome}" deveria estar no catálogo`);
    return modelo;
  }

  async function criarServicoProprio(usuario: UsuarioDeTeste, alteracoes: object = {}) {
    return requisitar('POST', '/servicos', usuario, {
      nome: `Serviço ${randomUUID().slice(0, 8)}`,
      tipoPreco: 'fixo',
      precoCentavos: 5000,
      ...alteracoes,
    });
  }

  before(async () => {
    ambiente = await criarAmbienteDeTeste();
    oficinaBorrachariaId = await ambiente.criarOficina({ nichos: ['borracharia'] });
    oficinaMistaId = await ambiente.criarOficina({ nichos: ['mecanica', 'borracharia'] });
    donoBorracharia = await ambiente.criarUsuarioLogado('dono', oficinaBorrachariaId);
    donoMista = await ambiente.criarUsuarioLogado('dono', oficinaMistaId);
    mecanicoMista = await ambiente.criarUsuarioLogado('mecanico', oficinaMistaId);
    superAdmin = await ambiente.criarUsuarioLogado('super_admin', null);
  });

  after(async () => {
    await ambiente.encerrar();
  });

  describe('nichos da oficina', () => {
    it('GET /oficina devolve a lista de nichos', async () => {
      assert.deepEqual((await requisitar('GET', '/oficina', donoMista)).json().nichos, ['mecanica', 'borracharia']);
      assert.deepEqual((await requisitar('GET', '/oficina', donoBorracharia)).json().nichos, ['borracharia']);
    });

    it('PATCH /oficina aceita lista válida e recusa vazia, repetida ou com valor inválido', async () => {
      const respostaValida = await requisitar('PATCH', '/oficina', donoBorracharia, { nichos: ['borracharia', 'mecanica'] });
      assert.equal(respostaValida.statusCode, 200);
      assert.deepEqual(respostaValida.json().nichos, ['borracharia', 'mecanica']);

      // Obs.: um texto solto ("mecanica") é aceito: o Fastify converte valor único em lista (coerceTypes: 'array').
      for (const nichosInvalidos of [[], ['mecanica', 'mecanica'], ['funilaria'], [123]]) {
        const resposta = await requisitar('PATCH', '/oficina', donoBorracharia, { nichos: nichosInvalidos });
        assert.equal(resposta.statusCode, 400, `deveria recusar ${JSON.stringify(nichosInvalidos)}`);
      }

      // Volta para só borracharia, como os outros testes esperam.
      await requisitar('PATCH', '/oficina', donoBorracharia, { nichos: ['borracharia'] });
      assert.deepEqual((await requisitar('GET', '/oficina', donoBorracharia)).json().nichos, ['borracharia']);
    });

    it('o banco recusa oficina sem nenhum nicho', async () => {
      await assert.rejects(
        ambiente.pool.query(`INSERT INTO oficina (nome, nichos) VALUES ('Sem nicho', '{}')`),
        /oficina_nichos_pelo_menos_um/,
      );
    });
  });

  describe('GET /servicos-padrao', () => {
    it('o catálogo gravado respeita os limites da lista do WhatsApp e não tem preço', async () => {
      const catalogoCompleto = await catalogoDe(donoMista, '?todos=true');
      assert.equal(catalogoCompleto.length >= 27, true);
      for (const modelo of catalogoCompleto) {
        assert.ok([...modelo.nome].length <= 24, `nome longo: ${modelo.nome}`);
        assert.ok(modelo.descricao && [...modelo.descricao].length <= 72, `descrição ausente ou longa: ${modelo.nome}`);
        assert.equal('precoCentavos' in modelo, false);
      }
    });

    it('oficina só de borracharia vê só borracharia; mista vê os dois; ?todos=true mostra tudo', async () => {
      const catalogoBorracharia = await catalogoDe(donoBorracharia);
      const catalogoMista = await catalogoDe(donoMista);
      const catalogoCompleto = await catalogoDe(donoBorracharia, '?todos=true');

      assert.deepEqual([...new Set(catalogoBorracharia.map((modelo) => modelo.nicho))], ['borracharia']);
      assert.deepEqual([...new Set(catalogoMista.map((modelo) => modelo.nicho))].sort(), ['borracharia', 'mecanica']);
      assert.deepEqual([...new Set(catalogoCompleto.map((modelo) => modelo.nicho))].sort(), ['borracharia', 'mecanica']);
      assert.ok(catalogoCompleto.length > catalogoBorracharia.length);
    });

    it('vem ordenado por nicho e nome, com os campos de sugestão', async () => {
      const catalogo = await catalogoDe(donoMista);
      const chavesDeOrdenacao = catalogo.map((modelo) => `${modelo.nicho === 'mecanica' ? 0 : 1}|${modelo.nome}`);
      assert.deepEqual(chavesDeOrdenacao, [...chavesDeOrdenacao].sort((primeira, segunda) => primeira.localeCompare(segunda, 'pt-BR')));
      assert.deepEqual(Object.keys(catalogo[0]!).sort(), [
        'descricao',
        'duracaoEstimadaMinutosSugerida',
        'id',
        'nicho',
        'nome',
        'servicoIdDaOficina',
        'tipoPrecoSugerido',
      ]);
    });

    it('o mecânico consulta; super_admin recebe 403 e sem login, 401', async () => {
      assert.equal((await requisitar('GET', '/servicos-padrao', mecanicoMista)).statusCode, 200);
      assert.equal((await requisitar('GET', '/servicos-padrao', superAdmin)).statusCode, 403);
      assert.equal((await requisitar('GET', '/servicos-padrao')).statusCode, 401);
    });
  });

  describe('POST /servicos: ativar do catálogo', () => {
    it('copia nome, descrição, tipo e duração do modelo e preenche servicoIdDaOficina', async () => {
      const modelo = await modeloDoCatalogo('Balanceamento');

      const resposta = await requisitar('POST', '/servicos', donoMista, { servicoPadraoId: modelo.id, precoCentavos: 4000 });

      assert.equal(resposta.statusCode, 201);
      const servico = resposta.json();
      assert.deepEqual(
        { ...servico, id: undefined },
        {
          id: undefined,
          nome: modelo.nome,
          descricao: modelo.descricao,
          tipoPreco: modelo.tipoPrecoSugerido,
          precoCentavos: 4000,
          duracaoEstimadaMinutos: modelo.duracaoEstimadaMinutosSugerida,
          ativo: true,
          servicoPadraoId: modelo.id,
        },
      );
      assert.equal((await modeloDoCatalogo('Balanceamento')).servicoIdDaOficina, servico.id);
    });

    it('os campos enviados substituem os do modelo', async () => {
      const modelo = await modeloDoCatalogo('Calibragem');
      const resposta = await requisitar('POST', '/servicos', donoMista, {
        servicoPadraoId: modelo.id,
        nome: 'Calibragem grátis',
        tipoPreco: 'a_partir_de',
        precoCentavos: 0,
        duracaoEstimadaMinutos: 5,
        descricao: null,
      });
      assert.equal(resposta.statusCode, 201);
      assert.equal(resposta.json().nome, 'Calibragem grátis');
      assert.equal(resposta.json().tipoPreco, 'a_partir_de');
      assert.equal(resposta.json().precoCentavos, 0);
      assert.equal(resposta.json().duracaoEstimadaMinutos, 5);
      assert.equal(resposta.json().descricao, null);
    });

    it('modelo fixo sem precoCentavos responde 400', async () => {
      const modelo = await modeloDoCatalogo('Rodízio de pneus');
      const resposta = await requisitar('POST', '/servicos', donoMista, { servicoPadraoId: modelo.id });
      assert.equal(resposta.statusCode, 400);
      assert.match(resposta.json().mensagem, /"fixo" exige precoCentavos/);
    });

    it('ativar o mesmo modelo duas vezes responde 409', async () => {
      const modelo = await modeloDoCatalogo('Troca de válvula');
      assert.equal((await requisitar('POST', '/servicos', donoMista, { servicoPadraoId: modelo.id, precoCentavos: 1500 })).statusCode, 201);
      const segunda = await requisitar('POST', '/servicos', donoMista, { servicoPadraoId: modelo.id, precoCentavos: 1500, nome: 'Outro nome' });
      assert.equal(segunda.statusCode, 409);
      assert.match(segunda.json().mensagem, /já foi ativado/);
    });

    it('modelo de outro nicho é aceito (caso do "ver todos")', async () => {
      const modeloDeMecanica = await modeloDoCatalogo('Troca de velas');
      const resposta = await requisitar('POST', '/servicos', donoBorracharia, { servicoPadraoId: modeloDeMecanica.id, precoCentavos: 8000 });
      assert.equal(resposta.statusCode, 201);
    });

    it('modelo inexistente ou id inválido responde 400 com mensagem clara', async () => {
      for (const servicoPadraoId of [randomUUID(), 'nao-e-uuid']) {
        const resposta = await requisitar('POST', '/servicos', donoMista, { servicoPadraoId, precoCentavos: 100 });
        assert.equal(resposta.statusCode, 400);
        assert.match(resposta.json().mensagem, /Serviço do catálogo não encontrado/);
      }
    });
  });

  describe('POST /servicos: serviço próprio e regras', () => {
    it('cria sem servicoPadraoId e responde 201', async () => {
      const resposta = await criarServicoProprio(donoMista, { nome: 'Lavagem de motor', duracaoEstimadaMinutos: 45 });
      assert.equal(resposta.statusCode, 201);
      assert.equal(resposta.json().servicoPadraoId, null);
      assert.equal(resposta.json().nome, 'Lavagem de motor');
    });

    it('nome com mais de 24 caracteres responde 400 (emoji conta como um)', async () => {
      const resposta = await criarServicoProprio(donoMista, { nome: 'a'.repeat(25) });
      assert.equal(resposta.statusCode, 400);
      assert.match(resposta.json().mensagem, /de 1 a 24 caracteres \(tem 25\)/);
      assert.equal((await criarServicoProprio(donoMista, { nome: `${'🔧'.repeat(20)}ok` })).statusCode, 201);
    });

    it('nome repetido na oficina, inclusive com outra caixa, responde 409', async () => {
      assert.equal((await criarServicoProprio(donoMista, { nome: 'Polimento' })).statusCode, 201);
      const repetido = await criarServicoProprio(donoMista, { nome: '  POLIMENTO ' });
      assert.equal(repetido.statusCode, 409);
      assert.match(repetido.json().mensagem, /Já existe um serviço com o nome/);
      // Outra oficina pode ter o mesmo nome.
      assert.equal((await criarServicoProprio(donoBorracharia, { nome: 'Polimento' })).statusCode, 201);
    });

    it('sob_avaliacao com preço e fixo sem preço respondem 400', async () => {
      const sobAvaliacaoComPreco = await criarServicoProprio(donoMista, { tipoPreco: 'sob_avaliacao', precoCentavos: 1000 });
      assert.equal(sobAvaliacaoComPreco.statusCode, 400);
      assert.match(sobAvaliacaoComPreco.json().mensagem, /sob avaliação" não tem preço/);

      const fixoSemPreco = await criarServicoProprio(donoMista, { precoCentavos: undefined });
      assert.equal(fixoSemPreco.statusCode, 400);

      assert.equal((await criarServicoProprio(donoMista, { tipoPreco: 'sob_avaliacao', precoCentavos: null })).statusCode, 201);
    });

    it('recusa corpo sem nome e tipo, duração fora da faixa e campos não permitidos', async () => {
      assert.equal((await requisitar('POST', '/servicos', donoMista, { precoCentavos: 100 })).statusCode, 400);
      assert.equal((await criarServicoProprio(donoMista, { duracaoEstimadaMinutos: 4 })).statusCode, 400);
      assert.equal((await criarServicoProprio(donoMista, { duracaoEstimadaMinutos: 1441 })).statusCode, 400);
      assert.equal((await criarServicoProprio(donoMista, { oficinaId: oficinaBorrachariaId })).statusCode, 400);
      assert.equal((await criarServicoProprio(donoMista, { ativo: false })).statusCode, 400);
    });
  });

  describe('PATCH /servicos/:id', () => {
    it('mudar para sob_avaliacao apaga o preço; voltar para fixo sem preço responde 400; com preço funciona', async () => {
      const servicoId = (await criarServicoProprio(donoMista, { precoCentavos: 9000 })).json().id;

      const paraSobAvaliacao = await requisitar('PATCH', `/servicos/${servicoId}`, donoMista, { tipoPreco: 'sob_avaliacao' });
      assert.equal(paraSobAvaliacao.statusCode, 200);
      assert.equal(paraSobAvaliacao.json().precoCentavos, null);

      const paraFixoSemPreco = await requisitar('PATCH', `/servicos/${servicoId}`, donoMista, { tipoPreco: 'fixo' });
      assert.equal(paraFixoSemPreco.statusCode, 400);

      const paraFixoComPreco = await requisitar('PATCH', `/servicos/${servicoId}`, donoMista, { tipoPreco: 'fixo', precoCentavos: 7000 });
      assert.equal(paraFixoComPreco.statusCode, 200);
      assert.equal(paraFixoComPreco.json().precoCentavos, 7000);

      const precoEmSobAvaliacao = await requisitar('PATCH', `/servicos/${servicoId}`, donoMista, { tipoPreco: 'sob_avaliacao', precoCentavos: 100 });
      assert.equal(precoEmSobAvaliacao.statusCode, 400);
    });

    it('campo ausente não muda; altera nome, descrição e duração', async () => {
      const criado = (await criarServicoProprio(donoMista, { descricao: 'Descrição original', duracaoEstimadaMinutos: 30 })).json();
      const resposta = await requisitar('PATCH', `/servicos/${criado.id}`, donoMista, { duracaoEstimadaMinutos: 60 });
      assert.deepEqual(resposta.json(), { ...criado, duracaoEstimadaMinutos: 60 });
    });

    it('desativar e reativar; GET /servicos?ativo=true não traz o desativado', async () => {
      const servicoId = (await criarServicoProprio(donoMista)).json().id;

      assert.equal((await requisitar('PATCH', `/servicos/${servicoId}`, donoMista, { ativo: false })).json().ativo, false);
      const ativos = (await requisitar('GET', '/servicos?ativo=true', donoMista)).json() as { id: string }[];
      const inativos = (await requisitar('GET', '/servicos?ativo=false', donoMista)).json() as { id: string }[];
      assert.equal(ativos.some((servico) => servico.id === servicoId), false);
      assert.equal(inativos.some((servico) => servico.id === servicoId), true);

      assert.equal((await requisitar('PATCH', `/servicos/${servicoId}`, donoMista, { ativo: true })).json().ativo, true);
      const ativosDepois = (await requisitar('GET', '/servicos?ativo=true', donoMista)).json() as { id: string }[];
      assert.equal(ativosDepois.some((servico) => servico.id === servicoId), true);
    });

    it('nome repetido responde 409 e corpo vazio ou com campo não permitido, 400', async () => {
      const servicoId = (await criarServicoProprio(donoMista)).json().id;
      assert.equal((await requisitar('PATCH', `/servicos/${servicoId}`, donoMista, { nome: 'polimento' })).statusCode, 409);
      assert.equal((await requisitar('PATCH', `/servicos/${servicoId}`, donoMista, {})).statusCode, 400);
      assert.equal((await requisitar('PATCH', `/servicos/${servicoId}`, donoMista, { oficinaId: oficinaBorrachariaId })).statusCode, 400);
    });
  });

  describe('isolamento e perfis', () => {
    it('o dono da A recebe 404 ao alterar serviço da B, igual a um id inexistente, e o serviço da B não muda', async () => {
      const servicoDaBorracharia = (await criarServicoProprio(donoBorracharia, { nome: 'Exclusivo da B' })).json();

      const respostaOutraOficina = await requisitar('PATCH', `/servicos/${servicoDaBorracharia.id}`, donoMista, { precoCentavos: 1 });
      const respostaInexistente = await requisitar('PATCH', `/servicos/${randomUUID()}`, donoMista, { precoCentavos: 1 });
      const respostaIdInvalido = await requisitar('PATCH', '/servicos/nao-e-uuid', donoMista, { precoCentavos: 1 });

      for (const resposta of [respostaOutraOficina, respostaInexistente, respostaIdInvalido]) {
        assert.equal(resposta.statusCode, 404);
        assert.deepEqual(resposta.json(), CORPO_NAO_ENCONTRADO);
      }
      assert.equal(respostaOutraOficina.body, respostaInexistente.body);
      const servicosDaBorracharia = (await requisitar('GET', '/servicos', donoBorracharia)).json() as { id: string; precoCentavos: number }[];
      assert.equal(servicosDaBorracharia.find((servico) => servico.id === servicoDaBorracharia.id)?.precoCentavos, 5000);
    });

    it('GET /servicos só traz os serviços da própria oficina, ordenados por nome', async () => {
      const servicosDaMista = (await requisitar('GET', '/servicos', donoMista)).json() as { nome: string }[];
      assert.equal(servicosDaMista.some((servico) => servico.nome === 'Exclusivo da B'), false);
      // Ordem por nome sem diferenciar maiúsculas (a posição exata de emojis depende da collation do banco).
      const nomes = servicosDaMista.map((servico) => servico.nome);
      assert.ok(nomes.indexOf('Balanceamento') < nomes.indexOf('Calibragem grátis'));
      assert.ok(nomes.indexOf('Calibragem grátis') < nomes.indexOf('Lavagem de motor'));
      assert.ok(nomes.indexOf('Lavagem de motor') < nomes.indexOf('Polimento'));
      assert.deepEqual(Object.keys((servicosDaMista[0] ?? {}) as object).sort(), [
        'ativo',
        'descricao',
        'duracaoEstimadaMinutos',
        'id',
        'nome',
        'precoCentavos',
        'servicoPadraoId',
        'tipoPreco',
      ]);
    });

    it('mecânico consulta (200) mas recebe 403 no POST e no PATCH; super_admin, 403; sem login, 401', async () => {
      const servicoId = (await criarServicoProprio(donoMista)).json().id;

      assert.equal((await requisitar('GET', '/servicos', mecanicoMista)).statusCode, 200);
      assert.equal((await criarServicoProprio(mecanicoMista)).statusCode, 403);
      assert.equal((await requisitar('PATCH', `/servicos/${servicoId}`, mecanicoMista, { precoCentavos: 1 })).statusCode, 403);
      assert.equal((await requisitar('GET', '/servicos', superAdmin)).statusCode, 403);
      assert.equal((await criarServicoProprio(superAdmin)).statusCode, 403);
      assert.equal((await requisitar('GET', '/servicos')).statusCode, 401);
      assert.equal((await requisitar('PATCH', `/servicos/${servicoId}`, undefined, { precoCentavos: 1 })).statusCode, 401);
    });
  });
});
