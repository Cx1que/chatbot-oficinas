import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { criarAmbienteDeTeste, SENHA_DE_TESTE, type AmbienteDeTeste, type UsuarioDeTeste } from './testes/ambiente-de-teste.ts';

// Issue #91: o corpo (JSON) não tem conversão de tipos; a query e a URL, que chegam como
// texto, continuam convertendo. O formato do erro de validação é o do Fastify.

function semanaFechada() {
  return { dias: [0, 1, 2, 3, 4, 5, 6].map((diaSemana) => ({ diaSemana, faixas: [] as object[] })) };
}

// Teste de integração: precisa do Postgres com as migrações aplicadas.
describe('conversão de tipos na validação (#91)', { skip: !process.env.DATABASE_URL && 'DATABASE_URL não definida' }, () => {
  let ambiente: AmbienteDeTeste;
  let oficinaId: string;
  let dono: UsuarioDeTeste;
  let servicoId: string;

  function requisitar(metodo: 'GET' | 'POST' | 'PATCH' | 'PUT', url: string, usuario?: UsuarioDeTeste, corpo?: object) {
    return ambiente.app.inject({ method: metodo, url, cookies: usuario?.cookies ?? {}, ...(corpo ? { payload: corpo } : {}) });
  }

  /** 400 no formato do Fastify, com o motivo da validação do esquema. */
  async function esperarErroDoEsquema(
    metodo: 'GET' | 'POST' | 'PATCH' | 'PUT',
    url: string,
    corpo: object | undefined,
    trechoDaMensagem: RegExp,
    usuario: UsuarioDeTeste | undefined = dono,
  ) {
    const resposta = await requisitar(metodo, url, usuario, corpo);
    assert.equal(resposta.statusCode, 400, `${metodo} ${url} ${JSON.stringify(corpo)}: ${resposta.body}`);
    const erro = resposta.json();
    assert.equal(erro.statusCode, 400);
    assert.equal(erro.code, 'FST_ERR_VALIDATION');
    assert.equal(erro.error, 'Bad Request');
    assert.match(erro.message, trechoDaMensagem);
  }

  before(async () => {
    ambiente = await criarAmbienteDeTeste();
    oficinaId = await ambiente.criarOficina({ nichos: ['borracharia'] });
    dono = await ambiente.criarUsuarioLogado('dono', oficinaId);

    const servico = await requisitar('POST', '/servicos', dono, { nome: `Serviço ${randomUUID().slice(0, 8)}`, tipoPreco: 'fixo', precoCentavos: 5000 });
    assert.equal(servico.statusCode, 201, servico.body);
    servicoId = servico.json().id;
    const pneu = await requisitar('POST', '/pneus', dono, { largura: 175, perfil: 65, aro: 14, precoCentavos: 35000 });
    assert.equal(pneu.statusCode, 201, pneu.body);
    const outroPneu = await requisitar('POST', '/pneus', dono, { largura: 205, perfil: 55, aro: 16, precoCentavos: 52000 });
    assert.equal(outroPneu.statusCode, 201, outroPneu.body);
  });

  after(async () => {
    await ambiente.encerrar();
  });

  describe('corpo: sem conversão', () => {
    it('número em texto responde 400', async () => {
      await esperarErroDoEsquema('POST', '/pneus', { largura: 175, perfil: 65, aro: 15, precoCentavos: '35000' }, /precoCentavos must be integer/);
      await esperarErroDoEsquema('PATCH', `/servicos/${servicoId}`, { precoCentavos: '4000' }, /precoCentavos must be integer/);
      const semanaComDiaEmTexto = semanaFechada();
      (semanaComDiaEmTexto.dias[1] as { diaSemana: unknown }).diaSemana = '1';
      await esperarErroDoEsquema('PUT', '/oficina/horarios-funcionamento', semanaComDiaEmTexto, /diaSemana must be integer/);
      await esperarErroDoEsquema('PATCH', '/oficina', { capacidadeAtendimentosSimultaneos: '2' }, /capacidadeAtendimentosSimultaneos must be integer/);

      const pneus = await ambiente.pool.query('SELECT 1 FROM pneu_estoque WHERE oficina_id = $1 AND aro = 15', [oficinaId]);
      assert.equal(pneus.rowCount, 0);
      assert.equal((await requisitar('GET', '/oficina', dono)).json().capacidadeAtendimentosSimultaneos, 1);
    });

    it('null num campo boolean responde 400 e o serviço continua ativo', async () => {
      await esperarErroDoEsquema('PATCH', `/servicos/${servicoId}`, { ativo: null }, /ativo must be boolean/);

      const servico = await ambiente.pool.query('SELECT ativo, preco_centavos FROM servico WHERE id = $1', [servicoId]);
      assert.deepEqual(servico.rows[0], { ativo: true, preco_centavos: 5000 });
    });

    it('número num campo de texto responde 400', async () => {
      await esperarErroDoEsquema('POST', '/pneus', { largura: 185, perfil: 60, aro: 15, marca: 123, precoCentavos: 40000 }, /marca must be string,null/);
    });

    it('login com e-mail ou senha numéricos responde 400', async () => {
      await esperarErroDoEsquema('POST', '/auth/login', { email: 12345, senha: SENHA_DE_TESTE }, /email must be string/, undefined);
      await esperarErroDoEsquema('POST', '/auth/login', { email: dono.email, senha: 1234567890 }, /senha must be string/, undefined);
    });
  });

  describe('query: continua convertendo', () => {
    it('GET /pneus?aro=14 filtra pelo aro; ?aro=abc responde 400', async () => {
      const resposta = await requisitar('GET', '/pneus?aro=14', dono);
      assert.equal(resposta.statusCode, 200, resposta.body);
      assert.deepEqual(resposta.json().map((pneu: { medida: string }) => pneu.medida), ['175/65 R14']);

      await esperarErroDoEsquema('GET', '/pneus?aro=abc', undefined, /aro must be integer/);
    });

    it('GET /servicos?ativo=true devolve só os ativos', async () => {
      const desativado = await requisitar('POST', '/servicos', dono, { nome: `Desativado ${randomUUID().slice(0, 8)}`, tipoPreco: 'sob_avaliacao' });
      assert.equal(desativado.statusCode, 201, desativado.body);
      assert.equal((await requisitar('PATCH', `/servicos/${desativado.json().id}`, dono, { ativo: false })).statusCode, 200);

      const resposta = await requisitar('GET', '/servicos?ativo=true', dono);

      assert.equal(resposta.statusCode, 200, resposta.body);
      const servicos: { id: string; ativo: boolean }[] = resposta.json();
      assert.ok(servicos.some((servico) => servico.id === servicoId));
      assert.ok(servicos.every((servico) => servico.ativo));
    });

    it('GET /servicos-padrao?todos=true inclui os modelos dos outros nichos', async () => {
      const soDoNicho: { nicho: string }[] = (await requisitar('GET', '/servicos-padrao', dono)).json();
      const resposta = await requisitar('GET', '/servicos-padrao?todos=true', dono);

      assert.equal(resposta.statusCode, 200, resposta.body);
      const todos: { nicho: string }[] = resposta.json();
      assert.ok(soDoNicho.every((modelo) => modelo.nicho === 'borracharia'));
      assert.ok(todos.some((modelo) => modelo.nicho === 'mecanica'), 'deveria trazer os modelos de mecânica');
    });
  });
});
