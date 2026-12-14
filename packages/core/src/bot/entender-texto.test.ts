import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  comecaComSaudacao,
  ehSaudacao,
  identificarOpcaoPorPalavraChave,
  PALAVRAS_CHAVE_DAS_INFORMACOES,
  PALAVRAS_CHAVE_DO_AGENDAMENTO,
  PALAVRAS_CHAVE_DO_ATENDENTE,
  PALAVRAS_CHAVE_DOS_PNEUS,
  PALAVRAS_CHAVE_DOS_PRECOS,
  type OpcaoDoMenuPorPalavraChave,
} from './entender-texto.ts';

const COM_PNEUS = { temPneusCadastrados: true };
const SEM_PNEUS = { temPneusCadastrados: false };

/** Cada palavra-chave como o cliente escreveria (acento e maiúsculas), na ordem das constantes. */
const PALAVRAS_COMO_O_CLIENTE_ESCREVE: { opcao: OpcaoDoMenuPorPalavraChave; normalizadas: readonly string[]; escritas: string[] }[] = [
  {
    opcao: 'atendente',
    normalizadas: PALAVRAS_CHAVE_DO_ATENDENTE,
    escritas: ['ATENDENTE', 'Falar com alguém', 'falar com UMA pessoa', 'Pessoa', 'Humano'],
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
      'ABRE',
      'Fecha',
      'Aberto',
      'Aberta',
      'Funciona',
      'Funcionamento',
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

    it('texto sem palavra-chave: null', () => {
      assert.equal(identificarOpcaoPorPalavraChave('meu carro está fazendo um barulho estranho', COM_PNEUS), null);
      assert.equal(identificarOpcaoPorPalavraChave('', COM_PNEUS), null);
    });
  });
});
