import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  comecaComSaudacao,
  EMOJIS_DE_ENCERRAMENTO,
  ehSaudacao,
  ehSoEncerramento,
  identificarOpcaoPorPalavraChave,
  PALAVRAS_CHAVE_DAS_INFORMACOES,
  PALAVRAS_CHAVE_DO_AGENDAMENTO,
  PALAVRAS_CHAVE_DO_ATENDENTE,
  PALAVRAS_CHAVE_DOS_PNEUS,
  PALAVRAS_CHAVE_DOS_PRECOS,
  PALAVRAS_DE_ENCERRAMENTO,
  type OpcaoDoMenuPorPalavraChave,
} from './entender-texto.ts';

const COM_PNEUS = { temPneusCadastrados: true };
const SEM_PNEUS = { temPneusCadastrados: false };

/** Cada palavra-chave como o cliente escreveria (acento e maiúsculas), na ordem das constantes. */
const PALAVRAS_COMO_O_CLIENTE_ESCREVE: { opcao: OpcaoDoMenuPorPalavraChave; normalizadas: readonly string[]; escritas: string[] }[] = [
  {
    opcao: 'atendente',
    normalizadas: PALAVRAS_CHAVE_DO_ATENDENTE,
    escritas: ['ATENDENTE', 'Falar com alguém', 'falar com UMA pessoa', 'Humano'],
  },
  { opcao: 'pneus', normalizadas: PALAVRAS_CHAVE_DOS_PNEUS, escritas: ['Pneu', 'PNEUS'] },
  {
    opcao: 'agendar',
    normalizadas: PALAVRAS_CHAVE_DO_AGENDAMENTO,
    escritas: ['Agendar', 'AGENDAMENTO', 'Marcar', 'horário livre', 'Horários livres', 'Vaga'],
  },
  {
    opcao: 'informacoes',
    normalizadas: PALAVRAS_CHAVE_DAS_INFORMACOES,
    escritas: [
      'Endereço',
      'Onde fica',
      'Localização',
      'Como chegar',
      'Que horas abre',
      'Que horas FECHA',
      'Horário de funcionamento',
      'Está aberto',
      'tá aberto',
      'Estão abertos',
      'ESTÁ ABERTA',
      'Tá aberta',
      'Pagamento',
      'PIX',
      'Cartão',
    ],
  },
  {
    opcao: 'precos',
    normalizadas: PALAVRAS_CHAVE_DOS_PRECOS,
    escritas: ['Preço', 'PREÇOS', 'Valor', 'Valores', 'Quanto custa', 'Quanto fica', 'Quanto é', 'Tabela', 'Serviço', 'Serviços', 'Orçamento'],
  },
];

describe('entendimento do texto livre (#97)', () => {
  describe('saudações', () => {
    it('só a saudação: oi (com letras repetidas), olá, opa, e aí, bom dia, boa tarde, boa noite, menu, início', () => {
      for (const saudacao of ['Oi', 'oii', 'OIII', 'oie', 'Olá!', 'opa', 'E aí!', 'eaí', 'Bom dia', 'boa tarde!!', 'Boa noite.', 'MENU', 'Início']) {
        assert.equal(ehSaudacao(saudacao), true, saudacao);
      }
    });

    it('começa com saudação seguida de espaço ou pontuação', () => {
      for (const mensagem of ['Oi, tudo bem?', 'oiii tudo certo', 'Boa tarde pessoal', 'E aí, beleza?', 'Opa! Bom?', 'Bom dia, alguém aí?']) {
        assert.equal(comecaComSaudacao(mensagem), true, mensagem);
        assert.equal(ehSaudacao(mensagem), false, mensagem);
      }
    });

    it('"oito", "boato" e saudação no meio não são saudação', () => {
      for (const mensagem of ['oito', 'boato', 'olaria', 'opaco', 'menus', 'tudo bem, oi', 'inicioo']) {
        assert.equal(ehSaudacao(mensagem), false, mensagem);
        assert.equal(comecaComSaudacao(mensagem), false, mensagem);
      }
    });
  });

  describe('palavras-chave', () => {
    it('cada palavra de cada opção, com acento e maiúsculas, dentro de uma frase', () => {
      for (const { opcao, normalizadas, escritas } of PALAVRAS_COMO_O_CLIENTE_ESCREVE) {
        assert.equal(escritas.length, normalizadas.length, `todas as palavras de ${opcao} precisam estar no teste`);
        for (const palavra of escritas) {
          assert.equal(identificarOpcaoPorPalavraChave(palavra, COM_PNEUS), opcao, palavra);
          assert.equal(identificarOpcaoPorPalavraChave(`me diz, ${palavra}?`, COM_PNEUS), opcao, `me diz, ${palavra}?`);
        }
      }
    });

    it('prioridade: atendente, pneus, agendar, informações, preços', () => {
      assert.equal(identificarOpcaoPorPalavraChave('quanto custa pneu', COM_PNEUS), 'pneus');
      assert.equal(identificarOpcaoPorPalavraChave('quero falar com atendente sobre o preço', COM_PNEUS), 'atendente');
      assert.equal(identificarOpcaoPorPalavraChave('quero marcar, qual o valor?', COM_PNEUS), 'agendar');
      assert.equal(identificarOpcaoPorPalavraChave('aceita pix no orçamento?', COM_PNEUS), 'informacoes');
    });

    it('só palavras inteiras: "pneumatico" e "abrestou" não casam', () => {
      assert.equal(identificarOpcaoPorPalavraChave('pneumático', COM_PNEUS), null);
      assert.equal(identificarOpcaoPorPalavraChave('abrestou', COM_PNEUS), null);
      assert.equal(identificarOpcaoPorPalavraChave('valorizar', COM_PNEUS), null);
      assert.equal(identificarOpcaoPorPalavraChave('vagabundo', COM_PNEUS), null);
    });

    it('oficina sem pneus cadastrados: "pneu" não leva a pneus (segue para a próxima opção)', () => {
      assert.equal(identificarOpcaoPorPalavraChave('pneu', SEM_PNEUS), null);
      assert.equal(identificarOpcaoPorPalavraChave('quanto custa pneu', SEM_PNEUS), 'precos');
    });

    it('problema ou contexto do cliente não é pedido de informação nem de atendente', () => {
      for (const mensagem of ['o ar condicionado nao funciona', 'a porta nao fecha', 'o capo nao abre', 'uma pessoa me indicou voces']) {
        assert.equal(identificarOpcaoPorPalavraChave(mensagem, COM_PNEUS), null, mensagem);
      }
    });

    it('"que horas fecha?" e "vocês estão abertos?" casam com informações', () => {
      assert.equal(identificarOpcaoPorPalavraChave('que horas fecha?', COM_PNEUS), 'informacoes');
      assert.equal(identificarOpcaoPorPalavraChave('vocês estão abertos?', COM_PNEUS), 'informacoes');
    });

    it('texto sem palavra-chave: null', () => {
      assert.equal(identificarOpcaoPorPalavraChave('meu carro está fazendo um barulho estranho', COM_PNEUS), null);
      assert.equal(identificarOpcaoPorPalavraChave('', COM_PNEUS), null);
    });
  });
});

describe('ehSoEncerramento (#18)', () => {
  it('cada palavra e cada emoji sozinhos, com maiúsculas e acentos como o cliente escreve', () => {
    for (const palavra of PALAVRAS_DE_ENCERRAMENTO) {
      assert.equal(ehSoEncerramento(palavra), true, palavra);
      assert.equal(ehSoEncerramento(palavra.toUpperCase()), true, palavra.toUpperCase());
    }
    for (const emoji of EMOJIS_DE_ENCERRAMENTO) {
      assert.equal(ehSoEncerramento(emoji), true, emoji);
    }
    assert.equal(ehSoEncerramento('Obrigadá'), true);
  });

  it('combinações, pontuação, repetições, emoji sem o seletor de variação e com tom de pele', () => {
    for (const texto of [
      'ok, obrigado!!',
      'valeu 👍',
      'valeu👍',
      'Ok ok',
      'okkk',
      'valeuuu!',
      'blz, tmj',
      'show... perfeito!',
      'Certo. Combinado 🙏',
      '👍👍👍',
      '❤',
      '👍🏽',
      'obrigada 😊🙂',
      '  vlw  ',
      'ok?',
    ]) {
      assert.equal(ehSoEncerramento(texto), true, texto);
    }
  });

  it('qualquer outro conteúdo pede resposta', () => {
    for (const texto of [
      'ok, e o pneu 175/65 R14?',
      'obrigado, quanto custa o alinhamento?',
      'oi',
      'valeu, até amanhã',
      'show de bola',
      '😂',
      'okay google',
      'topzera',
      '',
      '!!!',
      '175/65 R14',
    ]) {
      assert.equal(ehSoEncerramento(texto), false, JSON.stringify(texto));
    }
  });
});
