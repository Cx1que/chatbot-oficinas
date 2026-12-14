import { LIMITES_DO_WHATSAPP, type ConteudoDaMensagem } from '@oficinabot/whatsapp';
import {
  ARO_MAXIMO_DO_PNEU,
  ARO_MINIMO_DO_PNEU,
  formatarMedidaDoPneu,
  LARGURA_MAXIMA_DO_PNEU,
  LARGURA_MINIMA_DO_PNEU,
  PERFIL_MAXIMO_DO_PNEU,
  PERFIL_MINIMO_DO_PNEU,
} from '../pneus/pneus.ts';
import { formatarPrecoEmReais } from './formatacao.ts';

// Consulta de pneu por medida (issue #12): peças puras usadas por responder-mensagem-do-bot.ts.
// Preço e quantidade vêm sempre do cadastro, lido do banco na hora (só os pneus da medida pedida).

export const ETAPA_AGUARDANDO_MEDIDA_DO_PNEU = 'aguardando_medida_do_pneu';
export const ETAPA_RESULTADO_DO_PNEU = 'resultado_do_pneu';

/** "Outra medida": pede a medida de novo. Vale em qualquer etapa. */
export const ID_OUTRA_MEDIDA = 'pneus:outra';

export const TEXTO_PEDIDO_DA_MEDIDA = 'Qual a medida do pneu? 🛞 Ela fica escrita na lateral, ex.: 175/65 R14';
export const TEXTO_SEM_PNEUS_CADASTRADOS = 'No momento não temos pneus para consulta por aqui.';
export const TEXTO_MEDIDA_NAO_ENTENDIDA = 'Não consegui entender a medida 😅 Digite como está na lateral do pneu, ex.: 175/65 R14';
/** No máximo 10 pneus listados; o resto vira "e mais X opções". */
export const MAXIMO_DE_PNEUS_NA_RESPOSTA = 10;

export interface MedidaDoPneu {
  largura: number;
  perfil: number;
  aro: number;
}

/** Pneu da medida pedida, como o bot recebe. */
export interface PneuParaOBot {
  marca: string | null;
  precoCentavos: number;
  quantidade: number;
}

/** Pneus cadastrados (inclusive zerados) da medida que o cliente digitou. */
export interface PneusDaMedidaPedida {
  medida: MedidaDoPneu;
  pneus: PneuParaOBot[];
}

export interface IdsDosBotoesDoPneu {
  atendente: string;
  menu: string;
}

// Largura, perfil e aro com um separador entre eles: "/", "-", "." ou espaço; antes do aro
// também "R" ou "ZR" (com ou sem separador). Lookahead para testar a partir de cada posição
// e ficar com a primeira medida dentro das faixas do cadastro.
const PADRAO_DA_MEDIDA = /(?<!\d)(?=(\d{2,3})(?:\s*[\/.\-]\s*|\s+)(\d{2,3})(?:\s*[\/.\-]\s*(?:z?r\s*)?|\s*z?r\s*|\s+)(\d{2})(?!\d))/gi;

/**
 * Primeira medida válida no texto, ou null. Aceita "175/65 R14", "175/65R14", "175 65 14",
 * "175-65-14", "175.65.14", "175/65 ZR14", com texto em volta e índice de carga no fim, e
 * medidas de moto ("90/90-18"). Fora das faixas do cadastro de pneus, não é medida.
 */
export function interpretarMedidaDoPneu(texto: string): MedidaDoPneu | null {
  for (const encontrada of texto.matchAll(PADRAO_DA_MEDIDA)) {
    const medida = { largura: Number(encontrada[1]), perfil: Number(encontrada[2]), aro: Number(encontrada[3]) };
    if (
      medida.largura >= LARGURA_MINIMA_DO_PNEU &&
      medida.largura <= LARGURA_MAXIMA_DO_PNEU &&
      medida.perfil >= PERFIL_MINIMO_DO_PNEU &&
      medida.perfil <= PERFIL_MAXIMO_DO_PNEU &&
      medida.aro >= ARO_MINIMO_DO_PNEU &&
      medida.aro <= ARO_MAXIMO_DO_PNEU
    ) {
      return medida;
    }
  }
  return null;
}

export function mesmaMedida(primeira: MedidaDoPneu, segunda: MedidaDoPneu): boolean {
  return primeira.largura === segunda.largura && primeira.perfil === segunda.perfil && primeira.aro === segunda.aro;
}

/** Pedido da medida, com o botão Menu. */
export function montarPedidoDaMedida(idDoMenu: string): ConteudoDaMensagem {
  return { tipo: 'botoes', corpo: TEXTO_PEDIDO_DA_MEDIDA, botoes: [{ id: idDoMenu, titulo: 'Menu' }] };
}

/** Texto que não é medida, na etapa de pedido da medida. */
export function montarMedidaNaoEntendida(ids: IdsDosBotoesDoPneu): ConteudoDaMensagem {
  return {
    tipo: 'botoes',
    corpo: TEXTO_MEDIDA_NAO_ENTENDIDA,
    botoes: [
      { id: ids.atendente, titulo: 'Falar com atendente' },
      { id: ids.menu, titulo: 'Menu' },
    ],
  };
}

/**
 * Resultado da consulta: só os pneus com estoque (quantidade > 0), por preço crescente e
 * depois marca, até 10 linhas e com o corpo dentro do limite do WhatsApp.
 */
export function montarResultadoDoPneu(pneusDaMedida: PneusDaMedidaPedida, ids: IdsDosBotoesDoPneu): ConteudoDaMensagem {
  const { largura, perfil, aro } = pneusDaMedida.medida;
  const medidaFormatada = formatarMedidaDoPneu(largura, perfil, aro);
  const pneusEmEstoque = pneusDaMedida.pneus
    .filter((pneu) => pneu.quantidade > 0)
    .sort((primeiro, segundo) => primeiro.precoCentavos - segundo.precoCentavos || nomeDaMarca(primeiro).localeCompare(nomeDaMarca(segundo), 'pt-BR'));

  const botoes = [
    { id: ids.atendente, titulo: 'Falar com atendente' },
    { id: ID_OUTRA_MEDIDA, titulo: 'Outra medida' },
    { id: ids.menu, titulo: 'Menu' },
  ];
  if (pneusEmEstoque.length === 0) {
    return { tipo: 'botoes', corpo: `No momento não temos o pneu ${medidaFormatada} em estoque.`, botoes };
  }

  const linhasDosPneus = pneusEmEstoque.map(
    (pneu) => `• ${nomeDaMarca(pneu)}: ${formatarPrecoEmReais(pneu.precoCentavos)} (${pneu.quantidade} em estoque)`,
  );
  let quantidadeListada = Math.min(linhasDosPneus.length, MAXIMO_DE_PNEUS_NA_RESPOSTA);
  let corpo = montarCorpoDoResultado(medidaFormatada, linhasDosPneus, quantidadeListada);
  while ([...corpo].length > LIMITES_DO_WHATSAPP.corpoComBotoes && quantidadeListada > 0) {
    quantidadeListada -= 1;
    corpo = montarCorpoDoResultado(medidaFormatada, linhasDosPneus, quantidadeListada);
  }
  return { tipo: 'botoes', corpo, botoes };
}

function montarCorpoDoResultado(medidaFormatada: string, linhasDosPneus: string[], quantidadeListada: number): string {
  const quantidadeNaoListada = linhasDosPneus.length - quantidadeListada;
  const partes = [`Temos o pneu ${medidaFormatada}:`, ...linhasDosPneus.slice(0, quantidadeListada)];
  if (quantidadeNaoListada > 0) {
    const opcoes = quantidadeNaoListada === 1 ? '1 opção' : `${quantidadeNaoListada} opções`;
    partes.push(`e mais ${opcoes}. Fale com um atendente para ver todas.`);
  }
  return partes.join('\n');
}

function nomeDaMarca(pneu: PneuParaOBot): string {
  return pneu.marca ?? 'Sem marca';
}
