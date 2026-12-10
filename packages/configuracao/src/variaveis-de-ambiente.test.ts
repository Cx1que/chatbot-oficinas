import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { lerInteiroOpcional, lerVariavelObrigatoria } from './variaveis-de-ambiente.ts';

// Nome que nenhum app usa: o teste não interfere no .env carregado pelo pnpm testar.
const VARIAVEL_DE_TESTE = 'OFICINABOT_TESTE_VARIAVEL_DE_AMBIENTE';

let valorOriginal: string | undefined;

beforeEach(() => {
  valorOriginal = process.env[VARIAVEL_DE_TESTE];
});

afterEach(() => {
  if (valorOriginal === undefined) {
    delete process.env[VARIAVEL_DE_TESTE];
  } else {
    process.env[VARIAVEL_DE_TESTE] = valorOriginal;
  }
});

describe('lerVariavelObrigatoria', () => {
  it('devolve o valor quando a variável está preenchida', () => {
    process.env[VARIAVEL_DE_TESTE] = 'redis://localhost:6379';
    assert.equal(lerVariavelObrigatoria(VARIAVEL_DE_TESTE), 'redis://localhost:6379');
  });

  for (const [descricao, valor] of [
    ['ausente', undefined],
    ['vazia', ''],
  ] as const) {
    it(`lança erro quando a variável está ${descricao}`, () => {
      if (valor === undefined) {
        delete process.env[VARIAVEL_DE_TESTE];
      } else {
        process.env[VARIAVEL_DE_TESTE] = valor;
      }
      assert.throws(() => lerVariavelObrigatoria(VARIAVEL_DE_TESTE), {
        message: `Variável de ambiente ${VARIAVEL_DE_TESTE} não definida (veja o .env.example)`,
      });
    });
  }
});

describe('lerInteiroOpcional', () => {
  it('usa o padrão quando a variável não está definida', () => {
    delete process.env[VARIAVEL_DE_TESTE];
    assert.equal(lerInteiroOpcional(VARIAVEL_DE_TESTE, 7, 1), 7);
  });

  it('usa o padrão quando a variável está vazia', () => {
    process.env[VARIAVEL_DE_TESTE] = '';
    assert.equal(lerInteiroOpcional(VARIAVEL_DE_TESTE, 7, 1), 7);
  });

  it('usa o padrão quando a variável só tem espaços', () => {
    process.env[VARIAVEL_DE_TESTE] = '   ';
    assert.equal(lerInteiroOpcional(VARIAVEL_DE_TESTE, 7, 1), 7);
  });

  it('usa o valor quando é um inteiro dentro do intervalo, incluindo os limites', () => {
    for (const [valorTexto, valorEsperado] of [['1', 1], ['4000', 4000], ['65535', 65535]] as const) {
      process.env[VARIAVEL_DE_TESTE] = valorTexto;
      assert.equal(lerInteiroOpcional(VARIAVEL_DE_TESTE, 7, 1, 65535), valorEsperado);
    }
  });

  for (const valorInvalido of ['abc', '0', '-1', '3.5', '70000']) {
    it(`com mínimo e máximo, lança erro para "${valorInvalido}"`, () => {
      process.env[VARIAVEL_DE_TESTE] = valorInvalido;
      assert.throws(() => lerInteiroOpcional(VARIAVEL_DE_TESTE, 7, 1, 65535), {
        message: `Variável de ambiente ${VARIAVEL_DE_TESTE} inválida: "${valorInvalido}". Use um inteiro de 1 a 65535 (veja o .env.example)`,
      });
    });
  }

  for (const valorInvalido of ['abc', '0', '-1', '3.5']) {
    it(`só com mínimo, lança erro para "${valorInvalido}"`, () => {
      process.env[VARIAVEL_DE_TESTE] = valorInvalido;
      assert.throws(() => lerInteiroOpcional(VARIAVEL_DE_TESTE, 7, 1), {
        message: `Variável de ambiente ${VARIAVEL_DE_TESTE} inválida: "${valorInvalido}". Use um inteiro maior ou igual a 1 (veja o .env.example)`,
      });
    });
  }
});
