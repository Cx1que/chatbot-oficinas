import { LIMITES_DO_WHATSAPP, type ConteudoDaMensagem, type LinhaDaLista } from '@oficinabot/whatsapp';
import type { TipoPreco } from '../servicos/servicos.ts';
import { descreverDuracaoDoServico, descreverPrecoDoServico } from './formatacao.ts';

// Fluxo de preços e serviços (issue #11): peças puras usadas por responder-mensagem-do-bot.ts.
// Preço e duração vêm sempre do cadastro da oficina, lido do banco a cada mensagem.

export const ETAPA_ESCOLHENDO_SERVICO = 'escolhendo_servico';
export const ETAPA_DETALHE_DO_SERVICO = 'detalhe_do_servico';

/** Ids que valem em qualquer etapa, como os "menu:*". */
export const PREFIXO_DO_SERVICO = 'servico:';
export const PREFIXO_DA_PAGINA_DE_SERVICOS = 'servicos:pagina:';
export const PREFIXO_DE_AGENDAR_SERVICO = 'agendar:servico:';

export const TEXTO_DA_LISTA_DE_SERVICOS = 'Estes são os nossos serviços. Toque em um para ver os detalhes:';
export const TEXTO_SERVICO_INDISPONIVEL = 'Esse serviço não está mais disponível.';
export const TEXTO_SEM_SERVICOS =
  'No momento não temos a tabela de preços por aqui. Fale com um atendente ou escolha outra opção:';
export const TEXTO_PRECO_SOB_AVALIACAO = 'Preço sob avaliação: precisamos ver o carro para dizer o valor.';
export const TEXTO_DO_BOTAO_DA_LISTA_DE_SERVICOS = 'Ver serviços';
export const TITULO_DA_LINHA_VER_MAIS = 'Ver mais serviços';
const TITULO_DA_SECAO_DE_SERVICOS = 'Serviços';
const SEPARADOR_DA_DURACAO = ' · ';

/** Serviço ativo da oficina, como o bot recebe (ordenado por nome). */
export interface ServicoParaOBot {
  id: string;
  nome: string;
  descricao: string | null;
  tipoPreco: TipoPreco;
  precoCentavos: number | null;
  duracaoEstimadaMinutos: number | null;
}

/**
 * Até 10 serviços: uma página só. Mais de 10: páginas de 9 serviços + a linha "Ver mais",
 * e a última página pode ter até 10 (sem a linha "Ver mais").
 */
export function dividirServicosEmPaginas(servicos: readonly ServicoParaOBot[]): ServicoParaOBot[][] {
  const paginas: ServicoParaOBot[][] = [];
  let restantes = [...servicos];
  while (restantes.length > LIMITES_DO_WHATSAPP.linhasNoTotal) {
    paginas.push(restantes.slice(0, LIMITES_DO_WHATSAPP.linhasNoTotal - 1));
    restantes = restantes.slice(LIMITES_DO_WHATSAPP.linhasNoTotal - 1);
  }
  paginas.push(restantes);
  return paginas;
}

/** Preço + " · " + duração; se passar de 72 caracteres, só o preço. */
export function montarDescricaoDaLinhaDoServico(servico: ServicoParaOBot): string {
  const preco = descreverPrecoDoServico(servico);
  const duracao = descreverDuracaoDoServico(servico.duracaoEstimadaMinutos);
  if (duracao === null) {
    return preco;
  }
  const precoComDuracao = `${preco}${SEPARADOR_DA_DURACAO}${duracao}`;
  return [...precoComDuracao].length <= LIMITES_DO_WHATSAPP.descricaoDaLinha ? precoComDuracao : preco;
}

/** Lê o número de "servicos:pagina:<n>"; null se não for um inteiro positivo. */
export function lerNumeroDaPagina(idDaOpcao: string): number | null {
  const textoDoNumero = idDaOpcao.slice(PREFIXO_DA_PAGINA_DE_SERVICOS.length);
  return /^[1-9]\d*$/.test(textoDoNumero) ? Number(textoDoNumero) : null;
}

/**
 * Lista de uma página de serviços (precisa de pelo menos um serviço). Página inexistente
 * (ou null) vira a última válida.
 */
export function montarListaDeServicos(
  servicos: readonly ServicoParaOBot[],
  numeroDaPaginaPedida: number | null,
  corpo: string,
): ConteudoDaMensagem {
  const paginas = dividirServicosEmPaginas(servicos);
  const numeroDaPagina =
    numeroDaPaginaPedida !== null && numeroDaPaginaPedida >= 1 && numeroDaPaginaPedida <= paginas.length
      ? numeroDaPaginaPedida
      : paginas.length;
  const linhas: LinhaDaLista[] = paginas[numeroDaPagina - 1]!.map((servico) => ({
    id: `${PREFIXO_DO_SERVICO}${servico.id}`,
    titulo: servico.nome,
    descricao: montarDescricaoDaLinhaDoServico(servico),
  }));
  if (numeroDaPagina < paginas.length) {
    linhas.push({
      id: `${PREFIXO_DA_PAGINA_DE_SERVICOS}${numeroDaPagina + 1}`,
      titulo: TITULO_DA_LINHA_VER_MAIS,
      descricao: `Página ${numeroDaPagina + 1} de ${paginas.length}`,
    });
  }
  return {
    tipo: 'lista',
    corpo,
    textoDoBotao: TEXTO_DO_BOTAO_DA_LISTA_DE_SERVICOS,
    secoes: [{ titulo: TITULO_DA_SECAO_DE_SERVICOS, linhas }],
  };
}

/** Detalhe do serviço com os botões Agendar, Ver serviços e Menu. */
export function montarDetalheDoServico(
  servico: ServicoParaOBot,
  idsDosBotoes: { verServicos: string; menu: string },
): ConteudoDaMensagem {
  const sobAvaliacao = servico.tipoPreco === 'sob_avaliacao';
  const duracao = descreverDuracaoDoServico(servico.duracaoEstimadaMinutos);
  const partesDoCorpo = [
    `*${servico.nome}*`,
    ...(servico.descricao ? [servico.descricao] : []),
    '',
    `💰 ${sobAvaliacao ? TEXTO_PRECO_SOB_AVALIACAO : descreverPrecoDoServico(servico)}`,
    ...(duracao !== null ? [`⏱️ ${duracao}`] : []),
  ];
  return {
    tipo: 'botoes',
    corpo: partesDoCorpo.join('\n'),
    botoes: [
      { id: `${PREFIXO_DE_AGENDAR_SERVICO}${servico.id}`, titulo: sobAvaliacao ? 'Agendar avaliação' : 'Agendar' },
      { id: idsDosBotoes.verServicos, titulo: 'Ver serviços' },
      { id: idsDosBotoes.menu, titulo: 'Menu' },
    ],
  };
}
