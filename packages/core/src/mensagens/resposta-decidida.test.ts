import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { criarPoolDeConexoes, type PoolDeConexoes } from '@oficinabot/banco';
import { marcarRespostaDecidida, registrarMensagemRecebida, type DadosMensagemRecebida } from './registrar-mensagem-recebida.ts';

// Teste de integração: precisa do Postgres do docker-compose com as migrações aplicadas.
describe('decisão de resposta (#80)', { skip: !process.env.DATABASE_URL && 'DATABASE_URL não definida' }, () => {
  const phoneNumberId = `teste-decisao-${randomUUID()}`;
  let pool: PoolDeConexoes;
  let oficinaId: string;
  let outraOficinaId: string;

  function mensagemDeTeste(whatsappMessageId: string): DadosMensagemRecebida {
    return {
      phoneNumberId,
      telefoneWhatsapp: '5511933332222',
      nomePerfil: 'Cliente Decisão',
      whatsappMessageId,
      tipo: 'text',
      conteudoTexto: 'Oi',
      recebidaEm: new Date(),
    };
  }

  before(async () => {
    pool = criarPoolDeConexoes(process.env.DATABASE_URL!);
    const oficinas = await pool.query<{ id: string; whatsapp_phone_number_id: string | null }>(
      `INSERT INTO oficina (nome, nichos, whatsapp_phone_number_id) VALUES ('Decisão A', '{mecanica}', $1), ('Decisão B', '{mecanica}', NULL)
       RETURNING id, whatsapp_phone_number_id`,
      [phoneNumberId],
    );
    oficinaId = oficinas.rows.find((oficina) => oficina.whatsapp_phone_number_id)!.id;
    outraOficinaId = oficinas.rows.find((oficina) => !oficina.whatsapp_phone_number_id)!.id;
  });

  after(async () => {
    for (const tabela of ['mensagem', 'conversa', 'cliente']) {
      await pool.query(`DELETE FROM ${tabela} WHERE oficina_id = ANY($1)`, [[oficinaId, outraOficinaId]]);
    }
    await pool.query('DELETE FROM oficina WHERE id = ANY($1)', [[oficinaId, outraOficinaId]]);
    await pool.end();
  });

  it('duplicada devolve os dados para responder e respostaPendente até a decisão ser marcada', async () => {
    const mensagem = mensagemDeTeste(`wamid.${randomUUID()}`);
    const registrada = await registrarMensagemRecebida(pool, mensagem);
    assert.ok(registrada.situacao === 'registrada');

    const duplicadaAntes = await registrarMensagemRecebida(pool, mensagem);
    assert.deepEqual(duplicadaAntes, {
      situacao: 'duplicada',
      respostaPendente: true,
      oficinaId: registrada.oficinaId,
      clienteId: registrada.clienteId,
      conversaId: registrada.conversaId,
      mensagemId: registrada.mensagemId,
    });

    assert.equal(await marcarRespostaDecidida(pool, registrada.oficinaId, registrada.mensagemId), true);
    const duplicadaDepois = await registrarMensagemRecebida(pool, mensagem);
    assert.ok(duplicadaDepois.situacao === 'duplicada');
    assert.equal(duplicadaDepois.respostaPendente, false);
  });

  it('marcarRespostaDecidida filtra pela oficina e não marca duas vezes', async () => {
    const registrada = await registrarMensagemRecebida(pool, mensagemDeTeste(`wamid.${randomUUID()}`));
    assert.ok(registrada.situacao === 'registrada');

    assert.equal(await marcarRespostaDecidida(pool, outraOficinaId, registrada.mensagemId), false);
    const naoMarcada = await pool.query('SELECT resposta_decidida_em FROM mensagem WHERE id = $1', [registrada.mensagemId]);
    assert.equal(naoMarcada.rows[0].resposta_decidida_em, null);

    assert.equal(await marcarRespostaDecidida(pool, oficinaId, registrada.mensagemId), true);
    assert.equal(await marcarRespostaDecidida(pool, oficinaId, registrada.mensagemId), false);
  });
});
