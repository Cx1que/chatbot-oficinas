import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { criarCanalHttpDaCloudApi, ErroDeEnvioDoWhatsapp } from './canal-http-cloud-api.ts';
import { ErroDeLimiteDoWhatsapp } from './montar-corpo-de-envio.ts';

const TOKEN = 'token-secreto-de-teste';
const DESTINO = { phoneNumberId: 'PHONE_ID_1', telefoneWhatsapp: '5511988887777' };

interface RequisicaoRecebida {
  metodo: string;
  caminho: string;
  cabecalhos: IncomingHttpHeaders;
  corpo: unknown;
}

describe('criarCanalHttpDaCloudApi contra um servidor falso', () => {
  let servidorFalso: Server;
  let urlBase: string;
  let requisicoesRecebidas: RequisicaoRecebida[];
  let proximaResposta: { status: number; corpo: string };

  before(async () => {
    servidorFalso = createServer((requisicao, resposta) => {
      let corpoBruto = '';
      requisicao.on('data', (pedaco) => (corpoBruto += pedaco));
      requisicao.on('end', () => {
        requisicoesRecebidas.push({
          metodo: requisicao.method ?? '',
          caminho: requisicao.url ?? '',
          cabecalhos: requisicao.headers,
          corpo: JSON.parse(corpoBruto),
        });
        resposta.writeHead(proximaResposta.status, { 'content-type': 'application/json' }).end(proximaResposta.corpo);
      });
    });
    await new Promise<void>((resolver) => servidorFalso.listen(0, '127.0.0.1', resolver));
    urlBase = `http://127.0.0.1:${(servidorFalso.address() as AddressInfo).port}/v23.0/`;
  });

  after(() => new Promise<void>((resolver) => servidorFalso.close(() => resolver())));

  beforeEach(() => {
    requisicoesRecebidas = [];
    proximaResposta = {
      status: 200,
      corpo: JSON.stringify({ messaging_product: 'whatsapp', contacts: [{ input: DESTINO.telefoneWhatsapp, wa_id: DESTINO.telefoneWhatsapp }], messages: [{ id: 'wamid.TESTE123' }] }),
    };
  });

  it('faz POST em {urlBase}/{phoneNumberId}/messages com Bearer e o corpo da Cloud API, e lê messages[0].id', async () => {
    const canal = criarCanalHttpDaCloudApi({ urlBase, tokenDeAcesso: TOKEN });

    const resultado = await canal.enviarTexto(DESTINO, 'Olá!');

    assert.deepEqual(resultado, { whatsappMessageId: 'wamid.TESTE123' });
    assert.equal(requisicoesRecebidas.length, 1);
    const [requisicao] = requisicoesRecebidas as [RequisicaoRecebida];
    assert.equal(requisicao.metodo, 'POST');
    assert.equal(requisicao.caminho, '/v23.0/PHONE_ID_1/messages'); // a barra final da urlBase não duplica
    assert.equal(requisicao.cabecalhos.authorization, `Bearer ${TOKEN}`);
    assert.equal(requisicao.cabecalhos['content-type'], 'application/json');
    assert.deepEqual(requisicao.corpo, {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: DESTINO.telefoneWhatsapp,
      type: 'text',
      text: { body: 'Olá!' },
    });
  });

  it('envia botões e lista com o type interactive', async () => {
    const canal = criarCanalHttpDaCloudApi({ urlBase, tokenDeAcesso: TOKEN });
    await canal.enviarBotoes(DESTINO, { corpo: 'Escolha', botoes: [{ id: 'a', titulo: 'A' }] });
    await canal.enviarLista(DESTINO, { corpo: 'Serviços', textoDoBotao: 'Ver', secoes: [{ titulo: 'S', linhas: [{ id: 'l', titulo: 'L' }] }] });

    const tiposInterativos = requisicoesRecebidas.map((requisicao) => (requisicao.corpo as { interactive: { type: string } }).interactive.type);
    assert.deepEqual(tiposInterativos, ['button', 'list']);
  });

  it('erro HTTP vira ErroDeEnvioDoWhatsapp com o status e a mensagem da Meta, sem o token', async () => {
    proximaResposta = {
      status: 401,
      corpo: JSON.stringify({ error: { message: 'Invalid OAuth access token.', type: 'OAuthException', code: 190 } }),
    };
    const canal = criarCanalHttpDaCloudApi({ urlBase, tokenDeAcesso: TOKEN });

    await assert.rejects(canal.enviarTexto(DESTINO, 'Olá!'), (erro: unknown) => {
      assert.ok(erro instanceof ErroDeEnvioDoWhatsapp);
      assert.equal(erro.statusHttp, 401);
      assert.match(erro.message, /HTTP 401: Invalid OAuth access token\./);
      assert.equal(erro.message.includes(TOKEN), false);
      return true;
    });
  });

  it('resposta 200 sem messages[0].id também é erro', async () => {
    proximaResposta = { status: 200, corpo: JSON.stringify({ messaging_product: 'whatsapp' }) };
    const canal = criarCanalHttpDaCloudApi({ urlBase, tokenDeAcesso: TOKEN });
    await assert.rejects(canal.enviarTexto(DESTINO, 'Olá!'), /resposta sem messages\[0\]\.id/);
  });

  it('conteúdo fora dos limites é recusado antes de qualquer requisição', async () => {
    const canal = criarCanalHttpDaCloudApi({ urlBase, tokenDeAcesso: TOKEN });
    await assert.rejects(
      canal.enviarBotoes(DESTINO, { corpo: 'x', botoes: [{ id: 'a', titulo: 'a'.repeat(21) }] }),
      ErroDeLimiteDoWhatsapp,
    );
    assert.equal(requisicoesRecebidas.length, 0);
  });
});
