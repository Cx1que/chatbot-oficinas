import type { FastifyInstance } from 'fastify';
import { assinaturaDoWebhookEhValida, type DadosJobWebhookWhatsapp } from '@oficinabot/whatsapp';
import { ESQUEMA_ROTA_RECEBER_WEBHOOK, ESQUEMA_ROTA_VERIFICAR_WEBHOOK } from '../esquemas/webhook-whatsapp.ts';

export interface OpcoesRotasWebhookWhatsapp {
  /** Token combinado com a Meta na configuração do webhook (verificação do GET). */
  tokenDeVerificacao: string;
  /** App Secret do app da Meta: chave do HMAC do X-Hub-Signature-256. */
  segredoDoApp: string;
  /** Coloca o webhook na fila. Não processa: quem processa é o worker. */
  enfileirarWebhook: (dadosJob: DadosJobWebhookWhatsapp) => Promise<void>;
}

interface ParametrosVerificacaoWebhook {
  'hub.mode'?: string;
  'hub.verify_token'?: string;
  'hub.challenge'?: string;
}

export async function rotasWebhookWhatsapp(app: FastifyInstance, opcoes: OpcoesRotasWebhookWhatsapp): Promise<void> {
  // A assinatura é calculada sobre o corpo exato que a Meta enviou, então aqui
  // o JSON chega como Buffer. Vale só dentro deste plugin; as outras rotas
  // continuam com o parser JSON padrão do Fastify.
  app.removeContentTypeParser('application/json');
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_requisicao, corpo, concluir) => {
    concluir(null, corpo);
  });

  app.get<{ Querystring: ParametrosVerificacaoWebhook }>('/webhooks/whatsapp', { schema: ESQUEMA_ROTA_VERIFICAR_WEBHOOK }, async (requisicao, resposta) => {
    const { 'hub.mode': modo, 'hub.verify_token': tokenRecebido, 'hub.challenge': desafio } = requisicao.query;

    if (modo === 'subscribe' && tokenRecebido === opcoes.tokenDeVerificacao && desafio) {
      return resposta.type('text/plain').send(desafio);
    }
    return resposta.code(403).send();
  });

  // Sem esquema de body: o corpo chega bruto (Buffer) para conferir a assinatura.
  app.post('/webhooks/whatsapp', { schema: ESQUEMA_ROTA_RECEBER_WEBHOOK }, async (requisicao, resposta) => {
    const corpoBruto = requisicao.body;
    const cabecalhoAssinatura = requisicao.headers['x-hub-signature-256'];

    if (
      !Buffer.isBuffer(corpoBruto) ||
      typeof cabecalhoAssinatura !== 'string' ||
      !assinaturaDoWebhookEhValida(corpoBruto, cabecalhoAssinatura, opcoes.segredoDoApp)
    ) {
      requisicao.log.warn('Webhook do WhatsApp com assinatura inválida');
      return resposta.code(401).send();
    }

    let payload: unknown;
    try {
      payload = JSON.parse(corpoBruto.toString('utf8'));
    } catch {
      return resposta.code(400).send();
    }

    // Só enfileira: o 200 sai sem esperar o processamento. Se o Redis falhar,
    // o erro vira 500 e a Meta reenvia o webhook mais tarde.
    await opcoes.enfileirarWebhook({ payload, recebidoEm: new Date().toISOString() });
    return resposta.code(200).send();
  });
}
