import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { LIMITES_DO_WHATSAPP, montarCorpoDeBotoes, montarCorpoDeLista, type ConteudoDaMensagem } from '@oficinabot/whatsapp';
import {
  ETAPA_DETALHE_DO_SERVICO,
  ETAPA_ESCOLHENDO_SERVICO,
  montarDescricaoDaLinhaDoServico,
  TEXTO_DA_LISTA_DE_SERVICOS,
  TEXTO_SEM_SERVICOS,
  TEXTO_SERVICO_INDISPONIVEL,
  type ServicoParaOBot,
} from './fluxo-precos.ts';
import { ETAPA_AGENDANDO_DIA, textoEscolhaODia } from './fluxo-agendamento.ts';
import {
  ETAPA_MENU,
  IDS_DO_MENU,
  responderMensagemDoBot,
  TEXTO_DO_MENU_SEM_BOAS_VINDAS,
  type ConversaParaOBot,
  type OficinaParaOBot,
  type RespostaDoBot,
} from './responder-mensagem-do-bot.ts';

/** Oficina sem endereço, formas de pagamento nem horário cadastrados (#15). */
const INFORMACOES_SEM_CADASTRO = { endereco: null, formasPagamento: null, fusoHorario: 'America/Sao_Paulo', semana: { dias: [] }, bloqueiosDosProximosDias: [] };

/** Instante fixo das mensagens dos testes (o recomeço da #97 compara com a mensagem anterior). */
const RECEBIDA_EM = new Date('2026-12-14T12:00:00Z');

const CONVERSA_NO_MENU: ConversaParaOBot = { etapaAtual: ETAPA_MENU, contextoEtapa: {}, mensagemAnteriorDoClienteEm: null, avisoForaDoHorarioEm: null };
const CONVERSA_EM_OUTRA_ETAPA: ConversaParaOBot = { etapaAtual: 'escolhendo_horario', contextoEtapa: { servicoId: 'qualquer' }, mensagemAnteriorDoClienteEm: null, avisoForaDoHorarioEm: null };
const IDS_DO_MENU_SEM_PNEUS = [IDS_DO_MENU.precos, IDS_DO_MENU.agendar, IDS_DO_MENU.informacoes, IDS_DO_MENU.atendente];

function idDoServico(numero: number): string {
  return `00000000-0000-4000-8000-${String(numero).padStart(12, '0')}`;
}

/** Serviços "Serviço 01", "Serviço 02"... já em ordem de nome, como vêm do banco. */
function gerarServicos(quantidade: number): ServicoParaOBot[] {
  return Array.from({ length: quantidade }, (_valor, posicao) => ({
    id: idDoServico(posicao + 1),
    nome: `Serviço ${String(posicao + 1).padStart(2, '0')}`,
    descricao: null,
    tipoPreco: 'fixo' as const,
    precoCentavos: 5000 + posicao * 100,
    duracaoEstimadaMinutos: 30,
  }));
}

function oficinaCom(servicosAtivos: ServicoParaOBot[]): OficinaParaOBot {
  return { nome: 'Oficina do Zé', mensagemBoasVindas: null, mensagemForaDoHorario: null, avisoForaDoHorarioAtivo: true, temPneusCadastrados: false, servicosAtivos, pneusDaMedidaPedida: null, informacoes: INFORMACOES_SEM_CADASTRO, agendamento: null };
}

function clicar(idDaOpcaoEscolhida: string, servicosAtivos: ServicoParaOBot[], conversa = CONVERSA_NO_MENU): RespostaDoBot {
  return responderMensagemDoBot({
    mensagem: { tipo: 'interactive', conteudoTexto: 'Opção', idDaOpcaoEscolhida, recebidaEm: RECEBIDA_EM },
    conversa,
    oficina: oficinaCom(servicosAtivos),
  });
}

function exigirLista(conteudo: ConteudoDaMensagem) {
  if (conteudo.tipo !== 'lista') {
    throw new Error(`esperava uma lista, veio ${conteudo.tipo}`);
  }
  return conteudo;
}

function exigirBotoes(conteudo: ConteudoDaMensagem) {
  if (conteudo.tipo !== 'botoes') {
    throw new Error(`esperava botões, veio ${conteudo.tipo}`);
  }
  return conteudo;
}

function linhasDa(resposta: RespostaDoBot) {
  return exigirLista(resposta.conteudo).secoes.flatMap((secao) => secao.linhas);
}

function idsDasLinhas(resposta: RespostaDoBot): string[] {
  return linhasDa(resposta).map((linha) => linha.id);
}

function idsDosServicos(...numeros: number[]): string[] {
  return numeros.map((numero) => `servico:${idDoServico(numero)}`);
}

function intervalo(primeiro: number, ultimo: number): number[] {
  return Array.from({ length: ultimo - primeiro + 1 }, (_valor, posicao) => primeiro + posicao);
}

describe('bot: preços e serviços (#11)', () => {
  describe('lista de serviços', () => {
    it('sem serviços ativos: aviso com o menu, na etapa "menu"', () => {
      const resposta = clicar(IDS_DO_MENU.precos, []);
      const lista = exigirLista(resposta.conteudo);
      assert.equal(lista.corpo, 'No momento não temos a tabela de preços por aqui. Fale com um atendente ou escolha outra opção:');
      assert.equal(lista.corpo, TEXTO_SEM_SERVICOS);
      assert.deepEqual(idsDasLinhas(resposta), IDS_DO_MENU_SEM_PNEUS);
      assert.equal(resposta.novaEtapa, ETAPA_MENU);
    });

    it('3 serviços: lista com nome, preço + duração e id "servico:<uuid>", na etapa "escolhendo_servico"', () => {
      const servicos: ServicoParaOBot[] = [
        { id: idDoServico(1), nome: 'Alinhamento', descricao: 'Com balanceamento', tipoPreco: 'fixo', precoCentavos: 8000, duracaoEstimadaMinutos: 40 },
        { id: idDoServico(2), nome: 'Freios', descricao: null, tipoPreco: 'a_partir_de', precoCentavos: 10000, duracaoEstimadaMinutos: 90 },
        { id: idDoServico(3), nome: 'Funilaria', descricao: null, tipoPreco: 'sob_avaliacao', precoCentavos: null, duracaoEstimadaMinutos: null },
      ];
      const resposta = clicar(IDS_DO_MENU.precos, servicos);
      const lista = exigirLista(resposta.conteudo);

      assert.equal(lista.corpo, 'Estes são os nossos serviços. Toque em um para ver os detalhes:');
      assert.equal(lista.textoDoBotao, 'Ver serviços');
      assert.deepEqual(linhasDa(resposta), [
        { id: `servico:${idDoServico(1)}`, titulo: 'Alinhamento', descricao: 'R$ 80,00 · cerca de 40 min' },
        { id: `servico:${idDoServico(2)}`, titulo: 'Freios', descricao: 'A partir de R$ 100,00 · cerca de 1 h 30 min' },
        { id: `servico:${idDoServico(3)}`, titulo: 'Funilaria', descricao: 'Sob avaliação' },
      ]);
      assert.equal(resposta.novaEtapa, ETAPA_ESCOLHENDO_SERVICO);
      assert.deepEqual(resposta.novoContexto, {});
    });

    it('10 serviços: todos na lista, sem "Ver mais"', () => {
      const resposta = clicar(IDS_DO_MENU.precos, gerarServicos(10));
      assert.deepEqual(idsDasLinhas(resposta), idsDosServicos(...intervalo(1, 10)));
    });

    it('11 serviços: página 1 com 9 + "Ver mais serviços"; página 2 com os 2 restantes', () => {
      const servicos = gerarServicos(11);
      const pagina1 = clicar(IDS_DO_MENU.precos, servicos);
      const pagina2 = clicar('servicos:pagina:2', servicos);

      assert.deepEqual(idsDasLinhas(pagina1), [...idsDosServicos(...intervalo(1, 9)), 'servicos:pagina:2']);
      assert.equal(linhasDa(pagina1).at(-1)!.titulo, 'Ver mais serviços');
      assert.deepEqual(idsDasLinhas(pagina2), idsDosServicos(10, 11));
      assert.equal(exigirLista(pagina2.conteudo).corpo, TEXTO_DA_LISTA_DE_SERVICOS);
      assert.equal(pagina2.novaEtapa, ETAPA_ESCOLHENDO_SERVICO);
    });

    it('25 serviços: páginas 1 e 2 com 9 + "Ver mais", página 3 com os 7 restantes', () => {
      const servicos = gerarServicos(25);
      assert.deepEqual(idsDasLinhas(clicar(IDS_DO_MENU.precos, servicos)), [...idsDosServicos(...intervalo(1, 9)), 'servicos:pagina:2']);
      assert.deepEqual(idsDasLinhas(clicar('servicos:pagina:1', servicos)), [...idsDosServicos(...intervalo(1, 9)), 'servicos:pagina:2']);
      assert.deepEqual(idsDasLinhas(clicar('servicos:pagina:2', servicos)), [...idsDosServicos(...intervalo(10, 18)), 'servicos:pagina:3']);
      assert.deepEqual(idsDasLinhas(clicar('servicos:pagina:3', servicos)), idsDosServicos(...intervalo(19, 25)));
    });

    it('a última página pode ter 10 serviços (19 serviços: 9 + "Ver mais", depois 10)', () => {
      const servicos = gerarServicos(19);
      assert.deepEqual(idsDasLinhas(clicar('servicos:pagina:2', servicos)), idsDosServicos(...intervalo(10, 19)));
    });

    it('página inexistente (ou id malformado) mostra a última página válida', () => {
      const servicos = gerarServicos(25);
      const ultimaPagina = idsDosServicos(...intervalo(19, 25));
      for (const idDaPagina of ['servicos:pagina:4', 'servicos:pagina:99', 'servicos:pagina:0', 'servicos:pagina:-1', 'servicos:pagina:abc', 'servicos:pagina:']) {
        assert.deepEqual(idsDasLinhas(clicar(idDaPagina, servicos)), ultimaPagina, idDaPagina);
      }
      assert.deepEqual(idsDasLinhas(clicar('servicos:pagina:3', gerarServicos(3))), idsDosServicos(1, 2, 3));
    });

    it('página pedida sem serviços ativos: aviso com o menu', () => {
      const resposta = clicar('servicos:pagina:2', []);
      assert.equal(exigirLista(resposta.conteudo).corpo, TEXTO_SEM_SERVICOS);
      assert.equal(resposta.novaEtapa, ETAPA_MENU);
    });

    it('descrição que passaria de 72 caracteres corta a duração e mantém o preço', () => {
      const servicoComValoresEnormes: ServicoParaOBot = {
        ...gerarServicos(1)[0]!,
        tipoPreco: 'a_partir_de',
        precoCentavos: 1e17,
        duracaoEstimadaMinutos: 1e20 + 59,
      };
      const descricao = montarDescricaoDaLinhaDoServico(servicoComValoresEnormes);
      assert.equal(descricao, 'A partir de R$ 1.000.000.000.000.000,00');
      assert.ok([...descricao].length <= LIMITES_DO_WHATSAPP.descricaoDaLinha);
    });

    it('todos os títulos, descrições e ids das páginas respeitam LIMITES_DO_WHATSAPP', () => {
      const servicosNoLimite: ServicoParaOBot[] = gerarServicos(25).map((servico, posicao) => ({
        ...servico,
        nome: `Serviço longo número ${String(posicao + 1).padStart(2, '0')}`.slice(0, LIMITES_DO_WHATSAPP.tituloDaLinha),
        tipoPreco: 'a_partir_de',
        precoCentavos: 2_147_483_647,
        duracaoEstimadaMinutos: 1439,
      }));
      for (const idDaPagina of ['servicos:pagina:1', 'servicos:pagina:2', 'servicos:pagina:3']) {
        const resposta = clicar(idDaPagina, servicosNoLimite);
        const lista = exigirLista(resposta.conteudo);
        const linhas = linhasDa(resposta);
        assert.ok(linhas.length <= LIMITES_DO_WHATSAPP.linhasNoTotal);
        assert.ok([...lista.textoDoBotao].length <= LIMITES_DO_WHATSAPP.textoDoBotaoDaLista);
        for (const linha of linhas) {
          assert.ok([...linha.titulo].length <= LIMITES_DO_WHATSAPP.tituloDaLinha, linha.titulo);
          assert.ok([...(linha.descricao ?? '')].length <= LIMITES_DO_WHATSAPP.descricaoDaLinha, linha.descricao);
          assert.ok(linha.id.length <= LIMITES_DO_WHATSAPP.idDaLinha, linha.id);
        }
        assert.doesNotThrow(() => montarCorpoDeLista('5511999998888', lista));
      }
    });
  });

  describe('detalhe do serviço', () => {
    it('fixo com descrição e duração: nome em negrito, preço, duração e os três botões', () => {
      const servico: ServicoParaOBot = {
        id: idDoServico(7),
        nome: 'Troca de óleo',
        descricao: 'Óleo e filtro inclusos',
        tipoPreco: 'fixo',
        precoCentavos: 8000,
        duracaoEstimadaMinutos: 40,
      };
      const resposta = clicar(`servico:${servico.id}`, [servico], { etapaAtual: ETAPA_ESCOLHENDO_SERVICO, contextoEtapa: {}, mensagemAnteriorDoClienteEm: null, avisoForaDoHorarioEm: null });
      const mensagem = exigirBotoes(resposta.conteudo);

      assert.equal(mensagem.corpo, '*Troca de óleo*\nÓleo e filtro inclusos\n\n💰 R$ 80,00\n⏱️ cerca de 40 min');
      assert.deepEqual(mensagem.botoes, [
        { id: `agendar:servico:${servico.id}`, titulo: 'Agendar' },
        { id: 'menu:precos', titulo: 'Ver serviços' },
        { id: 'menu:inicio', titulo: 'Menu' },
      ]);
      assert.equal(resposta.novaEtapa, ETAPA_DETALHE_DO_SERVICO);
      assert.deepEqual(resposta.novoContexto, { servicoId: servico.id });
    });

    it('a partir de, sem descrição e sem duração', () => {
      const servico: ServicoParaOBot = { id: idDoServico(8), nome: 'Freios', descricao: null, tipoPreco: 'a_partir_de', precoCentavos: 10000, duracaoEstimadaMinutos: null };
      const mensagem = exigirBotoes(clicar(`servico:${servico.id}`, [servico]).conteudo);
      assert.equal(mensagem.corpo, '*Freios*\n\n💰 A partir de R$ 100,00');
      assert.equal(mensagem.botoes[0]!.titulo, 'Agendar');
    });

    it('sob avaliação: texto do preço sob avaliação e botão "Agendar avaliação"', () => {
      const servico: ServicoParaOBot = { id: idDoServico(9), nome: 'Funilaria', descricao: 'Amassados leves', tipoPreco: 'sob_avaliacao', precoCentavos: null, duracaoEstimadaMinutos: 60 };
      const mensagem = exigirBotoes(clicar(`servico:${servico.id}`, [servico]).conteudo);
      assert.equal(
        mensagem.corpo,
        '*Funilaria*\nAmassados leves\n\n💰 Preço sob avaliação: precisamos ver o carro para dizer o valor.\n⏱️ cerca de 1 h',
      );
      assert.deepEqual(mensagem.botoes[0], { id: `agendar:servico:${servico.id}`, titulo: 'Agendar avaliação' });
    });

    it('com nome e descrição no limite, o corpo e os botões respeitam LIMITES_DO_WHATSAPP', () => {
      const servico: ServicoParaOBot = {
        id: idDoServico(10),
        nome: 'N'.repeat(LIMITES_DO_WHATSAPP.tituloDaLinha),
        descricao: 'D'.repeat(LIMITES_DO_WHATSAPP.descricaoDaLinha),
        tipoPreco: 'sob_avaliacao',
        precoCentavos: null,
        duracaoEstimadaMinutos: 1439,
      };
      const mensagem = exigirBotoes(clicar(`servico:${servico.id}`, [servico]).conteudo);
      assert.ok([...mensagem.corpo].length <= LIMITES_DO_WHATSAPP.corpoComBotoes);
      assert.ok(mensagem.botoes.length <= LIMITES_DO_WHATSAPP.quantidadeDeBotoes);
      for (const botao of mensagem.botoes) {
        assert.ok([...botao.titulo].length <= LIMITES_DO_WHATSAPP.tituloDoBotao, botao.titulo);
      }
      assert.doesNotThrow(() => montarCorpoDeBotoes('5511999998888', mensagem));
    });
  });

  describe('serviço indisponível', () => {
    it('id que não está entre os ativos ou inválido: aviso + a lista atual, numa mensagem só', () => {
      const servicos = gerarServicos(3);
      for (const idDaOpcao of [`servico:${idDoServico(99)}`, 'servico:nao-e-uuid', 'servico:']) {
        const resposta = clicar(idDaOpcao, servicos);
        const lista = exigirLista(resposta.conteudo);
        assert.equal(lista.corpo, `Esse serviço não está mais disponível.\n\n${TEXTO_DA_LISTA_DE_SERVICOS}`, idDaOpcao);
        assert.ok(lista.corpo.startsWith(TEXTO_SERVICO_INDISPONIVEL));
        assert.deepEqual(idsDasLinhas(resposta), idsDosServicos(1, 2, 3));
        assert.equal(resposta.novaEtapa, ETAPA_ESCOLHENDO_SERVICO);
      }
    });

    it('sem nenhum serviço ativo: aviso de tabela de preços com o menu', () => {
      const resposta = clicar(`servico:${idDoServico(1)}`, []);
      assert.equal(exigirLista(resposta.conteudo).corpo, TEXTO_SEM_SERVICOS);
      assert.equal(resposta.novaEtapa, ETAPA_MENU);
    });
  });

  describe('ids em qualquer etapa', () => {
    it('clique numa lista antiga de serviços, em outra etapa, abre o detalhe', () => {
      const resposta = clicar(`servico:${idDoServico(2)}`, gerarServicos(3), CONVERSA_EM_OUTRA_ETAPA);
      assert.equal(resposta.novaEtapa, ETAPA_DETALHE_DO_SERVICO);
      assert.deepEqual(resposta.novoContexto, { servicoId: idDoServico(2) });
      assert.ok(exigirBotoes(resposta.conteudo).corpo.startsWith('*Serviço 02*'));
    });

    it('"Ver serviços" (menu:precos) e "Ver mais" funcionam em outra etapa', () => {
      assert.equal(clicar(IDS_DO_MENU.precos, gerarServicos(3), CONVERSA_EM_OUTRA_ETAPA).novaEtapa, ETAPA_ESCOLHENDO_SERVICO);
      assert.deepEqual(idsDasLinhas(clicar('servicos:pagina:2', gerarServicos(11), CONVERSA_EM_OUTRA_ETAPA)), idsDosServicos(10, 11));
    });

    it('menu:inicio: o menu com "Como posso ajudar?", sem repetir as boas-vindas', () => {
      const resposta = clicar(IDS_DO_MENU.inicio, gerarServicos(3), { etapaAtual: ETAPA_DETALHE_DO_SERVICO, contextoEtapa: { servicoId: idDoServico(1) }, mensagemAnteriorDoClienteEm: null, avisoForaDoHorarioEm: null });
      assert.equal(exigirLista(resposta.conteudo).corpo, 'Como posso ajudar?');
      assert.equal(exigirLista(resposta.conteudo).corpo, TEXTO_DO_MENU_SEM_BOAS_VINDAS);
      assert.deepEqual(idsDasLinhas(resposta), IDS_DO_MENU_SEM_PNEUS);
      assert.equal(resposta.novaEtapa, ETAPA_MENU);
      assert.deepEqual(resposta.novoContexto, {});
    });

    it('agendar:servico:<uuid> ("Agendar" no detalhe): abre a escolha do dia do agendamento (#13)', () => {
      const inicio = new Date('2026-12-15T11:00:00.000Z');
      const resposta = responderMensagemDoBot({
        mensagem: { tipo: 'interactive', conteudoTexto: 'Agendar', idDaOpcaoEscolhida: `agendar:servico:${idDoServico(1)}`, recebidaEm: RECEBIDA_EM },
        conversa: { etapaAtual: ETAPA_DETALHE_DO_SERVICO, contextoEtapa: {}, mensagemAnteriorDoClienteEm: null, avisoForaDoHorarioEm: null },
        oficina: {
          ...oficinaCom(gerarServicos(3)),
          agendamento: {
            servicoId: idDoServico(1),
            dias: [{ data: '2026-12-15', diaSemana: 2, horarios: [{ horario: '08:00', inicio, fim: new Date(inicio.getTime() + 30 * 60 * 1000) }] }],
            confirmacao: null,
          },
        },
      });
      assert.equal(exigirLista(resposta.conteudo).corpo, textoEscolhaODia('Serviço 01'));
      assert.deepEqual(idsDasLinhas(resposta), [`agendar:dia:${idDoServico(1)}:2026-12-15`]);
      assert.equal(resposta.novaEtapa, ETAPA_AGENDANDO_DIA);
    });
  });
});
