// PROVISÓRIO, só para desenvolvimento (WORKER_RESPOSTA_ECO=1).
// Será substituído pelo menu do bot na issue #10: apagar este arquivo e o seu uso
// em responder-mensagem.ts quando o menu existir.
//
// Serve para testar o caminho de volta (fila de envio, CanalDeMensagens,
// simulador, gravação da saída e status de entrega) antes dos fluxos reais.

import type { ConteudoDaMensagem, EventoMensagemRecebida } from '@oficinabot/whatsapp';

export function montarRespostaEco(mensagemRecebida: EventoMensagemRecebida): ConteudoDaMensagem {
  if (mensagemRecebida.idDaOpcaoEscolhida !== null) {
    return {
      tipo: 'texto',
      texto: `Você escolheu: ${mensagemRecebida.conteudoTexto ?? ''} (id: ${mensagemRecebida.idDaOpcaoEscolhida})`,
    };
  }

  const textoRecebido = mensagemRecebida.conteudoTexto?.trim() ?? '';
  switch (textoRecebido.toLowerCase()) {
    case 'botoes':
    case 'botões':
      return {
        tipo: 'botoes',
        corpo: 'Exemplo de botões. Escolha uma opção:',
        botoes: [
          { id: 'eco-agendar', titulo: 'Agendar horário' },
          { id: 'eco-precos', titulo: 'Ver preços' },
          { id: 'eco-atendente', titulo: 'Falar com alguém' },
        ],
      };
    case 'lista':
      return {
        tipo: 'lista',
        corpo: 'Exemplo de lista. Toque no botão para ver os serviços:',
        textoDoBotao: 'Ver serviços',
        secoes: [
          {
            titulo: 'Borracharia',
            linhas: [
              { id: 'eco-conserto-pneu', titulo: 'Conserto de pneu', descricao: 'Remendo a frio ou a quente' },
              { id: 'eco-calibragem', titulo: 'Calibragem' },
            ],
          },
          {
            titulo: 'Mecânica',
            linhas: [
              { id: 'eco-alinhamento', titulo: 'Alinhamento', descricao: 'Com balanceamento' },
              { id: 'eco-troca-oleo', titulo: 'Troca de óleo' },
            ],
          },
        ],
      };
    default:
      return {
        tipo: 'texto',
        texto: textoRecebido ? `Recebi: ${textoRecebido}` : `Recebi uma mensagem do tipo ${mensagemRecebida.tipo}`,
      };
  }
}
