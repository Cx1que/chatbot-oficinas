import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { criarPoolDeConexoes, type PoolDeConexoes } from '@oficinabot/banco';
import { ErroDeValidacao } from '../erros.ts';
import {
  alterarBotAtivo,
  atualizarDadosDaOficina,
  buscarDadosDaOficina,
  FUSOS_HORARIOS_DO_BRASIL,
  validarCapacidadeDeAtendimentos,
  validarFusoHorario,
  validarMensagemPadrao,
  type AlteracoesDaOficina,
} from './dados-da-oficina.ts';

const MENSAGEM_DA_CAPACIDADE = /^A capacidade precisa ser um inteiro de 1 a 20 \(quantos carros a oficina atende ao mesmo tempo\)$/;

function esperarCapacidadeRecusada(capacidade: unknown): void {
  assert.throws(
    () => validarCapacidadeDeAtendimentos(capacidade),
    (erro: unknown) => {
      assert.ok(erro instanceof ErroDeValidacao, `esperava ErroDeValidacao para ${JSON.stringify(capacidade)}, veio ${String(erro)}`);
      assert.match(erro.message, MENSAGEM_DA_CAPACIDADE);
      return true;
    },
  );
}

describe('capacidade de atendimentos simultâneos (#30)', () => {
  it('aceita de 1 a 20', () => {
    assert.equal(validarCapacidadeDeAtendimentos(1), 1);
    assert.equal(validarCapacidadeDeAtendimentos(20), 20);
  });

  it('recusa 0, 21, fração, null e texto', () => {
    for (const capacidadeInvalida of [0, 21, -1, 1.5, null, '2', Number.NaN]) {
      esperarCapacidadeRecusada(capacidadeInvalida);
    }
  });
});

// Teste de integração: precisa do Postgres com as migrações aplicadas.
describe('alteração da capacidade no banco (#30)', { skip: !process.env.DATABASE_URL && 'DATABASE_URL não definida' }, () => {
  let pool: PoolDeConexoes;
  let oficinaId: string;

  before(async () => {
    pool = criarPoolDeConexoes(process.env.DATABASE_URL!);
    const oficina = await pool.query<{ id: string }>(`INSERT INTO oficina (nome, nichos) VALUES ('Capacidade (core)', '{mecanica}') RETURNING id`);
    oficinaId = oficina.rows[0]!.id;
  });

  after(async () => {
    await pool.query('DELETE FROM oficina WHERE id = $1', [oficinaId]);
    await pool.end();
  });

  it('grava a capacidade nova; campo ausente não muda', async () => {
    assert.equal((await atualizarDadosDaOficina(pool, oficinaId, { capacidadeAtendimentosSimultaneos: 3 }))?.capacidadeAtendimentosSimultaneos, 3);

    const depoisDeMudarOutroCampo = await atualizarDadosDaOficina(pool, oficinaId, { endereco: 'Rua A, 1' });

    assert.equal(depoisDeMudarOutroCampo?.capacidadeAtendimentosSimultaneos, 3);
  });

  it('capacidade inválida (inclusive null) lança ErroDeValidacao e não muda nada', async () => {
    await atualizarDadosDaOficina(pool, oficinaId, { capacidadeAtendimentosSimultaneos: 4 });

    for (const capacidadeInvalida of [0, 21, 1.5, null]) {
      const alteracoes = { nome: 'Não deveria gravar', capacidadeAtendimentosSimultaneos: capacidadeInvalida } as AlteracoesDaOficina;
      await assert.rejects(atualizarDadosDaOficina(pool, oficinaId, alteracoes), ErroDeValidacao);
    }

    const oficina = await buscarDadosDaOficina(pool, oficinaId);
    assert.equal(oficina?.capacidadeAtendimentosSimultaneos, 4);
    assert.equal(oficina?.nome, 'Capacidade (core)');
  });

  it('o banco recusa capacidade 0 gravada direto por SQL', async () => {
    await assert.rejects(
      pool.query('UPDATE oficina SET capacidade_atendimentos_simultaneos = 0 WHERE id = $1', [oficinaId]),
      (erro: { code?: string; constraint?: string }) => {
        assert.equal(erro.code, '23514'); // check_violation
        assert.equal(erro.constraint, 'oficina_capacidade_atendimentos_pelo_menos_um');
        return true;
      },
    );
  });
});

describe('fuso horário da oficina (#89)', () => {
  it('aceita os 16 fusos do Brasil', () => {
    assert.equal(FUSOS_HORARIOS_DO_BRASIL.length, 16);
    for (const fusoHorario of FUSOS_HORARIOS_DO_BRASIL) {
      assert.equal(validarFusoHorario(fusoHorario), fusoHorario);
    }
  });

  it('todos os 16 são fusos que o Intl do Node conhece', () => {
    for (const fusoHorario of FUSOS_HORARIOS_DO_BRASIL) {
      assert.doesNotThrow(() => new Intl.DateTimeFormat('pt-BR', { timeZone: fusoHorario }), fusoHorario);
      assert.ok(Intl.supportedValuesOf('timeZone').includes(fusoHorario), `${fusoHorario} não está na lista do Intl`);
    }
  });

  it('recusa fuso de fora do Brasil, UTC, vazio, null e escrita diferente', () => {
    for (const fusoInvalido of ['America/New_York', 'UTC', '', null, 'america/sao_paulo', 123]) {
      assert.throws(
        () => validarFusoHorario(fusoInvalido),
        (erro: unknown) => {
          assert.ok(erro instanceof ErroDeValidacao, `esperava ErroDeValidacao para ${JSON.stringify(fusoInvalido)}`);
          assert.equal(erro.message, 'Fuso horário inválido: use um fuso do Brasil, ex.: America/Sao_Paulo ou America/Manaus');
          return true;
        },
      );
    }
  });
});

// Teste de integração: precisa do Postgres com as migrações aplicadas.
describe('alteração do fuso horário no banco (#89)', { skip: !process.env.DATABASE_URL && 'DATABASE_URL não definida' }, () => {
  let pool: PoolDeConexoes;
  let oficinaId: string;

  before(async () => {
    pool = criarPoolDeConexoes(process.env.DATABASE_URL!);
    const oficina = await pool.query<{ id: string }>(`INSERT INTO oficina (nome, nichos) VALUES ('Fuso (core)', '{mecanica}') RETURNING id`);
    oficinaId = oficina.rows[0]!.id;
  });

  after(async () => {
    await pool.query('DELETE FROM oficina WHERE id = $1', [oficinaId]);
    await pool.end();
  });

  it('oficina nova vem com America/Sao_Paulo', async () => {
    assert.equal((await buscarDadosDaOficina(pool, oficinaId))?.fusoHorario, 'America/Sao_Paulo');
  });

  it('grava o fuso novo; campo ausente não muda', async () => {
    assert.equal((await atualizarDadosDaOficina(pool, oficinaId, { fusoHorario: 'America/Manaus' }))?.fusoHorario, 'America/Manaus');

    const depoisDeMudarOutroCampo = await atualizarDadosDaOficina(pool, oficinaId, { endereco: 'Rua B, 2' });

    assert.equal(depoisDeMudarOutroCampo?.fusoHorario, 'America/Manaus');
  });

  it('fuso inválido lança ErroDeValidacao e não grava nada, nem os outros campos', async () => {
    await atualizarDadosDaOficina(pool, oficinaId, { fusoHorario: 'America/Recife', nome: 'Fuso (core)' });

    for (const fusoInvalido of ['America/New_York', null]) {
      const alteracoes = { nome: 'Não deveria gravar', capacidadeAtendimentosSimultaneos: 9, fusoHorario: fusoInvalido } as AlteracoesDaOficina;
      await assert.rejects(atualizarDadosDaOficina(pool, oficinaId, alteracoes), ErroDeValidacao);
    }

    const oficina = await buscarDadosDaOficina(pool, oficinaId);
    assert.equal(oficina?.fusoHorario, 'America/Recife');
    assert.equal(oficina?.nome, 'Fuso (core)');
    assert.equal(oficina?.capacidadeAtendimentosSimultaneos, 1);
  });
});

describe('mensagens padrão da oficina (#34)', () => {
  it('aceita até 1024 caracteres, com trim; emoji conta como um', () => {
    assert.equal(validarMensagemPadrao('mensagem de boas-vindas', '  Olá!  '), 'Olá!');
    assert.equal(validarMensagemPadrao('mensagem de boas-vindas', 'x'.repeat(1024))?.length, 1024);
    const comEmoji = '🚗'.repeat(1024);
    assert.equal(validarMensagemPadrao('mensagem de boas-vindas', comEmoji), comEmoji);
  });

  it('null e texto só com espaços voltam ao padrão (null)', () => {
    assert.equal(validarMensagemPadrao('mensagem de boas-vindas', null), null);
    assert.equal(validarMensagemPadrao('mensagem de boas-vindas', '   '), null);
    assert.equal(validarMensagemPadrao('mensagem de boas-vindas', ''), null);
  });

  it('recusa 1025 caracteres e o que não é texto, citando a mensagem', () => {
    assert.throws(
      () => validarMensagemPadrao('mensagem de fora do horário', 'x'.repeat(1025)),
      (erro: unknown) => erro instanceof ErroDeValidacao && erro.message === 'A mensagem de fora do horário pode ter no máximo 1024 caracteres',
    );
    assert.throws(
      () => validarMensagemPadrao('mensagem de fora do horário', '🚗'.repeat(1025)),
      (erro: unknown) => erro instanceof ErroDeValidacao && /no máximo 1024 caracteres/.test(erro.message),
    );
    assert.throws(
      () => validarMensagemPadrao('mensagem de atendimento humano', 123),
      (erro: unknown) => erro instanceof ErroDeValidacao && /^A mensagem de atendimento humano precisa ser um texto/.test(erro.message),
    );
  });
});

// Teste de integração: precisa do Postgres com as migrações aplicadas.
describe('mensagens padrão e pausa do bot no banco (#34)', { skip: !process.env.DATABASE_URL && 'DATABASE_URL não definida' }, () => {
  let pool: PoolDeConexoes;
  let oficinaId: string;

  before(async () => {
    pool = criarPoolDeConexoes(process.env.DATABASE_URL!);
    const oficina = await pool.query<{ id: string }>(`INSERT INTO oficina (nome, nichos) VALUES ('Mensagens (core)', '{mecanica}') RETURNING id`);
    oficinaId = oficina.rows[0]!.id;
  });

  after(async () => {
    await pool.query('DELETE FROM oficina WHERE id = $1', [oficinaId]);
    await pool.end();
  });

  it('oficina nova vem com as três mensagens null e o bot ativo', async () => {
    const oficina = await buscarDadosDaOficina(pool, oficinaId);
    assert.equal(oficina?.mensagemBoasVindas, null);
    assert.equal(oficina?.mensagemForaDoHorario, null);
    assert.equal(oficina?.mensagemAtendimentoHumano, null);
    assert.equal(oficina?.botAtivo, true);
  });

  it('grava as três com trim; campo ausente não muda', async () => {
    const alterada = await atualizarDadosDaOficina(pool, oficinaId, {
      mensagemBoasVindas: '  Olá! Sou o assistente da oficina.  ',
      mensagemForaDoHorario: 'Estamos fechados agora.',
      mensagemAtendimentoHumano: 'Um mecânico já vai te responder.',
    });
    assert.equal(alterada?.mensagemBoasVindas, 'Olá! Sou o assistente da oficina.');

    const depoisDeMudarSoUma = await atualizarDadosDaOficina(pool, oficinaId, { mensagemForaDoHorario: 'Voltamos amanhã às 8h.' });

    assert.equal(depoisDeMudarSoUma?.mensagemBoasVindas, 'Olá! Sou o assistente da oficina.');
    assert.equal(depoisDeMudarSoUma?.mensagemForaDoHorario, 'Voltamos amanhã às 8h.');
    assert.equal(depoisDeMudarSoUma?.mensagemAtendimentoHumano, 'Um mecânico já vai te responder.');
  });

  it('null e "   " voltam ao padrão (null no banco)', async () => {
    const alterada = await atualizarDadosDaOficina(pool, oficinaId, { mensagemBoasVindas: null, mensagemAtendimentoHumano: '   ' });

    assert.equal(alterada?.mensagemBoasVindas, null);
    assert.equal(alterada?.mensagemAtendimentoHumano, null);
    const noBanco = await pool.query('SELECT mensagem_boas_vindas, mensagem_atendimento_humano FROM oficina WHERE id = $1', [oficinaId]);
    assert.deepEqual(noBanco.rows[0], { mensagem_boas_vindas: null, mensagem_atendimento_humano: null });
  });

  it('mensagem inválida não grava nada, nem os outros campos', async () => {
    await atualizarDadosDaOficina(pool, oficinaId, { mensagemBoasVindas: 'Antes', nome: 'Mensagens (core)' });

    await assert.rejects(
      atualizarDadosDaOficina(pool, oficinaId, { nome: 'Não deveria gravar', mensagemForaDoHorario: 'Novo', mensagemBoasVindas: 'x'.repeat(1025) }),
      (erro: unknown) => erro instanceof ErroDeValidacao && erro.message === 'A mensagem de boas-vindas pode ter no máximo 1024 caracteres',
    );

    const oficina = await buscarDadosDaOficina(pool, oficinaId);
    assert.equal(oficina?.nome, 'Mensagens (core)');
    assert.equal(oficina?.mensagemBoasVindas, 'Antes');
    assert.equal(oficina?.mensagemForaDoHorario, 'Voltamos amanhã às 8h.');
  });

  it('alterarBotAtivo pausa e reativa; oficina inexistente devolve null', async () => {
    assert.equal((await alterarBotAtivo(pool, oficinaId, false))?.botAtivo, false);
    assert.equal((await buscarDadosDaOficina(pool, oficinaId))?.botAtivo, false);
    assert.equal((await alterarBotAtivo(pool, oficinaId, true))?.botAtivo, true);
    assert.equal(await alterarBotAtivo(pool, '00000000-0000-4000-8000-000000000000', false), null);
  });
});

describe('aviso de fora do horário ligado ou desligado no banco (#17)', { skip: !process.env.DATABASE_URL && 'DATABASE_URL não definida' }, () => {
  let pool: PoolDeConexoes;
  let oficinaId: string;

  before(async () => {
    pool = criarPoolDeConexoes(process.env.DATABASE_URL!);
    const oficina = await pool.query<{ id: string }>(`INSERT INTO oficina (nome, nichos) VALUES ('Aviso (core)', '{mecanica}') RETURNING id`);
    oficinaId = oficina.rows[0]!.id;
  });

  after(async () => {
    await pool.query('DELETE FROM oficina WHERE id = $1', [oficinaId]);
    await pool.end();
  });

  it('oficina nova vem com o aviso ligado; desliga e liga; campo ausente não muda', async () => {
    assert.equal((await buscarDadosDaOficina(pool, oficinaId))?.avisoForaDoHorarioAtivo, true);
    assert.equal((await atualizarDadosDaOficina(pool, oficinaId, { avisoForaDoHorarioAtivo: false }))?.avisoForaDoHorarioAtivo, false);
    assert.equal((await atualizarDadosDaOficina(pool, oficinaId, { nome: 'Aviso (core)' }))?.avisoForaDoHorarioAtivo, false);
    assert.equal((await atualizarDadosDaOficina(pool, oficinaId, { avisoForaDoHorarioAtivo: true }))?.avisoForaDoHorarioAtivo, true);
  });

  it('null ou texto lança ErroDeValidacao e não muda nada', async () => {
    for (const valorInvalido of [null, 'false']) {
      await assert.rejects(
        atualizarDadosDaOficina(pool, oficinaId, { nome: 'Não deveria gravar', avisoForaDoHorarioAtivo: valorInvalido as unknown as boolean }),
        (erro: unknown) => erro instanceof ErroDeValidacao && erro.message === 'avisoForaDoHorarioAtivo precisa ser true ou false',
      );
    }
    const oficina = await buscarDadosDaOficina(pool, oficinaId);
    assert.equal(oficina?.nome, 'Aviso (core)');
    assert.equal(oficina?.avisoForaDoHorarioAtivo, true);
  });

  it('limite de respostas do bot (#18): padrão 30; 5 e 100 gravam; campo ausente não muda', async () => {
    assert.equal((await buscarDadosDaOficina(pool, oficinaId))?.limiteRespostasBotPorConversa, 30);
    assert.equal((await atualizarDadosDaOficina(pool, oficinaId, { limiteRespostasBotPorConversa: 5 }))?.limiteRespostasBotPorConversa, 5);
    assert.equal((await atualizarDadosDaOficina(pool, oficinaId, { nome: 'Aviso (core)' }))?.limiteRespostasBotPorConversa, 5);
    assert.equal((await atualizarDadosDaOficina(pool, oficinaId, { limiteRespostasBotPorConversa: 100 }))?.limiteRespostasBotPorConversa, 100);
    await atualizarDadosDaOficina(pool, oficinaId, { limiteRespostasBotPorConversa: 30 });
  });

  it('limite de respostas do bot (#18): 4, 101, 7.5, texto e null lançam ErroDeValidacao e não mudam nada', async () => {
    for (const valorInvalido of [4, 101, 7.5, '30', null]) {
      await assert.rejects(
        atualizarDadosDaOficina(pool, oficinaId, { nome: 'Não deveria gravar', limiteRespostasBotPorConversa: valorInvalido as unknown as number }),
        (erro: unknown) =>
          erro instanceof ErroDeValidacao && erro.message === 'O limite de respostas do bot por conversa precisa ser um inteiro de 5 a 100',
        JSON.stringify(valorInvalido),
      );
    }
    const oficina = await buscarDadosDaOficina(pool, oficinaId);
    assert.equal(oficina?.nome, 'Aviso (core)');
    assert.equal(oficina?.limiteRespostasBotPorConversa, 30);
  });
});
