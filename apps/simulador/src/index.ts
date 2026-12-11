import { lerConfiguracaoDoSimulador } from './configuracao.ts';
import { construirSimulador } from './servidor.ts';

const configuracao = lerConfiguracaoDoSimulador();
const simulador = construirSimulador(configuracao);

async function encerrar(): Promise<void> {
  await simulador.close();
}

process.once('SIGINT', () => void encerrar());
process.once('SIGTERM', () => void encerrar());

// Só a própria máquina: o simulador é ferramenta de desenvolvimento.
await simulador.listen({ host: '127.0.0.1', port: configuracao.porta });
simulador.log.info(`Simulador do WhatsApp: abra http://127.0.0.1:${configuracao.porta} (webhook: ${configuracao.urlDoWebhook})`);
