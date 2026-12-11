import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { gerarHashDeSenha, senhaConfere } from './senha.ts';

describe('hash de senha (scrypt)', () => {
  it('a senha certa confere e a errada não', async () => {
    const hashGuardado = await gerarHashDeSenha('senha-correta-123');
    assert.equal(await senhaConfere('senha-correta-123', hashGuardado), true);
    assert.equal(await senhaConfere('senha-errada-123', hashGuardado), false);
  });

  it('dois hashes da mesma senha são diferentes (salt aleatório) e ambos conferem', async () => {
    const primeiroHash = await gerarHashDeSenha('mesma-senha-123');
    const segundoHash = await gerarHashDeSenha('mesma-senha-123');
    assert.notEqual(primeiroHash, segundoHash);
    assert.equal(await senhaConfere('mesma-senha-123', primeiroHash), true);
    assert.equal(await senhaConfere('mesma-senha-123', segundoHash), true);
  });

  it('guarda o algoritmo, os parâmetros e o salt junto do hash', async () => {
    const hashGuardado = await gerarHashDeSenha('qualquer-senha-123');
    assert.match(hashGuardado, /^scrypt\$32768\$8\$1\$[A-Za-z0-9+/]+=*\$[A-Za-z0-9+/]+=*$/);
  });

  it('hash em formato desconhecido ou com parâmetros inválidos nunca confere', async () => {
    assert.equal(await senhaConfere('qualquer', 'texto-qualquer'), false);
    assert.equal(await senhaConfere('qualquer', 'bcrypt$10$abc$def$ghi$jkl'), false);
    assert.equal(await senhaConfere('qualquer', 'scrypt$1000$8$1$c2FsdA==$aGFzaA=='), false); // N não é potência de 2
  });
});
