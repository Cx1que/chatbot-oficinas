import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { descreverDuracaoDoServico, descreverPrecoDoServico, formatarPrecoEmReais } from './formatacao.ts';

describe('formatação dos valores do bot (#11)', () => {
  it('formatarPrecoEmReais: centavos em reais, com ponto no milhar, vírgula e espaço normal', () => {
    assert.equal(formatarPrecoEmReais(0), 'R$ 0,00');
    assert.equal(formatarPrecoEmReais(50), 'R$ 0,50');
    assert.equal(formatarPrecoEmReais(8000), 'R$ 80,00');
    assert.equal(formatarPrecoEmReais(123456), 'R$ 1.234,56');
    assert.equal(formatarPrecoEmReais(100000000), 'R$ 1.000.000,00');
    assert.ok(!formatarPrecoEmReais(8000).includes(' '), 'não pode ter espaço não separável (NBSP)');
  });

  it('descreverPrecoDoServico: cada tipo de preço', () => {
    assert.equal(descreverPrecoDoServico({ tipoPreco: 'fixo', precoCentavos: 8000 }), 'R$ 80,00');
    assert.equal(descreverPrecoDoServico({ tipoPreco: 'a_partir_de', precoCentavos: 10000 }), 'A partir de R$ 100,00');
    assert.equal(descreverPrecoDoServico({ tipoPreco: 'sob_avaliacao', precoCentavos: null }), 'Sob avaliação');
  });

  it('descreverDuracaoDoServico: minutos, horas e horas com minutos; sem duração, null', () => {
    assert.equal(descreverDuracaoDoServico(15), 'cerca de 15 min');
    assert.equal(descreverDuracaoDoServico(60), 'cerca de 1 h');
    assert.equal(descreverDuracaoDoServico(90), 'cerca de 1 h 30 min');
    assert.equal(descreverDuracaoDoServico(125), 'cerca de 2 h 5 min');
    assert.equal(descreverDuracaoDoServico(null), null);
  });
});
