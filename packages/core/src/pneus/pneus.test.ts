import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ErroDeValidacao } from '../autenticacao/criar-usuario.ts';
import { formatarMedidaDoPneu, validarDadosDoPneu } from './pneus.ts';

const PNEU_VALIDO = { largura: 175, perfil: 65, aro: 14, marca: 'Pirelli', precoCentavos: 35000, quantidade: 4 };

function esperarErro(alteracoes: Partial<Record<keyof typeof PNEU_VALIDO, unknown>>, trechoDaMensagem: RegExp): void {
  assert.throws(
    () => validarDadosDoPneu({ ...PNEU_VALIDO, ...alteracoes } as Parameters<typeof validarDadosDoPneu>[0]),
    (erro: unknown) => {
      assert.ok(erro instanceof ErroDeValidacao, `esperava ErroDeValidacao, veio ${String(erro)}`);
      assert.match(erro.message, trechoDaMensagem);
      return true;
    },
  );
}

function aceita(alteracoes: Partial<Record<keyof typeof PNEU_VALIDO, unknown>>) {
  return validarDadosDoPneu({ ...PNEU_VALIDO, ...alteracoes } as Parameters<typeof validarDadosDoPneu>[0]);
}

describe('regras do pneu', () => {
  it('largura de 70 a 400', () => {
    esperarErro({ largura: 69 }, /largura do pneu precisa ser um inteiro de 70 a 400/);
    assert.equal(aceita({ largura: 70 }).largura, 70);
    assert.equal(aceita({ largura: 400 }).largura, 400);
    esperarErro({ largura: 401 }, /de 70 a 400/);
    esperarErro({ largura: 175.5 }, /de 70 a 400/);
    esperarErro({ largura: undefined }, /de 70 a 400/);
  });

  it('perfil de 20 a 100', () => {
    esperarErro({ perfil: 19 }, /perfil do pneu precisa ser um inteiro de 20 a 100/);
    assert.equal(aceita({ perfil: 20 }).perfil, 20);
    assert.equal(aceita({ perfil: 100 }).perfil, 100);
    esperarErro({ perfil: 101 }, /de 20 a 100/);
  });

  it('aro de 10 a 26', () => {
    esperarErro({ aro: 9 }, /aro do pneu precisa ser um inteiro de 10 a 26/);
    assert.equal(aceita({ aro: 10 }).aro, 10);
    assert.equal(aceita({ aro: 26 }).aro, 26);
    esperarErro({ aro: 27 }, /de 10 a 26/);
  });

  it('marca: trim, vazia vira null e até 30 caracteres (emoji conta como um)', () => {
    assert.equal(aceita({ marca: '  Goodyear  ' }).marca, 'Goodyear');
    assert.equal(aceita({ marca: '   ' }).marca, null);
    assert.equal(aceita({ marca: '' }).marca, null);
    assert.equal(aceita({ marca: null }).marca, null);
    assert.equal(aceita({ marca: undefined }).marca, null);
    assert.equal(aceita({ marca: 'a'.repeat(30) }).marca, 'a'.repeat(30));
    assert.equal(aceita({ marca: '🛞'.repeat(30) }).marca, '🛞'.repeat(30));
    esperarErro({ marca: 'a'.repeat(31) }, /até 30 caracteres \(tem 31\)/);
  });

  it('preço obrigatório, inteiro e maior ou igual a 0', () => {
    assert.equal(aceita({ precoCentavos: 0 }).precoCentavos, 0);
    esperarErro({ precoCentavos: -1 }, /precoCentavos: preço por unidade/);
    esperarErro({ precoCentavos: undefined }, /Informe precoCentavos/);
    esperarErro({ precoCentavos: 10.5 }, /Informe precoCentavos/);
  });

  it('quantidade inteira e maior ou igual a 0', () => {
    assert.equal(aceita({ quantidade: 0 }).quantidade, 0);
    esperarErro({ quantidade: -1 }, /quantidade precisa ser um inteiro maior ou igual a 0/);
    esperarErro({ quantidade: 1.5 }, /quantidade precisa ser um inteiro/);
  });
});

describe('formatarMedidaDoPneu', () => {
  it('monta "largura/perfil Raro"', () => {
    assert.equal(formatarMedidaDoPneu(175, 65, 14), '175/65 R14');
    assert.equal(formatarMedidaDoPneu(205, 55, 16), '205/55 R16');
    assert.equal(formatarMedidaDoPneu(70, 100, 10), '70/100 R10');
  });
});
