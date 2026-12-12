import type { TipoPreco } from '../servicos/servicos.ts';

// Formatação dos valores que o bot mostra (issue #11). Funções puras: os valores
// vêm sempre do cadastro da oficina, lidos do banco na hora da resposta.

/** 8000 → "R$ 80,00"; 123456 → "R$ 1.234,56". Espaço normal (não NBSP) depois do "R$". */
export function formatarPrecoEmReais(centavos: number): string {
  const reais = Math.floor(centavos / 100);
  const centavosRestantes = centavos % 100;
  const reaisComSeparadorDeMilhar = String(reais).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `R$ ${reaisComSeparadorDeMilhar},${String(centavosRestantes).padStart(2, '0')}`;
}

export interface PrecoDoServico {
  tipoPreco: TipoPreco;
  precoCentavos: number | null;
}

/** fixo → "R$ 80,00"; a_partir_de → "A partir de R$ 100,00"; sob_avaliacao → "Sob avaliação". */
export function descreverPrecoDoServico(servico: PrecoDoServico): string {
  // O banco exige preço em fixo e a_partir_de; o null aqui só existe no tipo.
  if (servico.tipoPreco === 'sob_avaliacao' || servico.precoCentavos === null) {
    return 'Sob avaliação';
  }
  const preco = formatarPrecoEmReais(servico.precoCentavos);
  return servico.tipoPreco === 'a_partir_de' ? `A partir de ${preco}` : preco;
}

/** 40 → "cerca de 40 min"; 60 → "cerca de 1 h"; 90 → "cerca de 1 h 30 min"; null → null. */
export function descreverDuracaoDoServico(duracaoEstimadaMinutos: number | null): string | null {
  if (duracaoEstimadaMinutos === null) {
    return null;
  }
  if (duracaoEstimadaMinutos < 60) {
    return `cerca de ${duracaoEstimadaMinutos} min`;
  }
  const horas = Math.floor(duracaoEstimadaMinutos / 60);
  const minutosRestantes = duracaoEstimadaMinutos % 60;
  return minutosRestantes === 0 ? `cerca de ${horas} h` : `cerca de ${horas} h ${minutosRestantes} min`;
}
