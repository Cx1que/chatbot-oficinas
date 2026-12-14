// Entendimento simples do texto livre (issues #10 e #97), sem LLM: saudações e palavras-chave
// das opções do menu. O entendimento livre (frases que não casam aqui, áudio) fica para o LLM da V2.

/** Minúsculas, sem acentos, sem espaços e pontuação nas pontas, espaços internos únicos. */
export function normalizarTexto(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/^[\s\p{P}]+|[\s\p{P}]+$/gu, '')
    .replace(/\s+/g, ' ');
}

/**
 * Saudações que reabrem o menu, já normalizadas (minúsculas, sem acento). Além delas, "oi"
 * com letras repetidas ("oii", "oiii", "oie").
 */
export const SAUDACOES_QUE_REABREM_O_MENU = ['oi', 'ola', 'opa', 'e ai', 'eai', 'bom dia', 'boa tarde', 'boa noite', 'menu', 'inicio'] as const;

const PADRAO_DA_SAUDACAO = `(?:oi+e?|${SAUDACOES_QUE_REABREM_O_MENU.filter((saudacao) => saudacao !== 'oi').join('|')})`;
const PADRAO_SO_SAUDACAO = new RegExp(`^${PADRAO_DA_SAUDACAO}$`, 'u');
/** Saudação seguida de espaço ou pontuação: "oi, tudo bem", "boa tarde pessoal" (mas não "oito"). */
const PADRAO_COMECA_COM_SAUDACAO = new RegExp(`^${PADRAO_DA_SAUDACAO}(?=[\\s\\p{P}])`, 'u');

/** A mensagem é só uma saudação ("Oi!", "Bom dia", "oiii"). */
export function ehSaudacao(texto: string): boolean {
  return PADRAO_SO_SAUDACAO.test(normalizarTexto(texto));
}

/** A mensagem começa com uma saudação seguida de espaço ou pontuação ("Oi, tudo bem?"). */
export function comecaComSaudacao(texto: string): boolean {
  return PADRAO_COMECA_COM_SAUDACAO.test(normalizarTexto(texto));
}

// Palavras-chave de cada opção do menu, já normalizadas. Casam só como palavras inteiras.
export const PALAVRAS_CHAVE_DO_ATENDENTE = ['atendente', 'falar com alguem', 'falar com uma pessoa', 'humano'] as const;
export const PALAVRAS_CHAVE_DOS_PNEUS = ['pneu', 'pneus'] as const;
export const PALAVRAS_CHAVE_DO_AGENDAMENTO = ['agendar', 'agendamento', 'marcar', 'horario livre', 'horarios livres', 'vaga'] as const;
export const PALAVRAS_CHAVE_DAS_INFORMACOES = [
  'endereco',
  'onde fica',
  'localizacao',
  'como chegar',
  'que horas abre',
  'que horas fecha',
  'horario de funcionamento',
  'esta aberto',
  'ta aberto',
  'estao abertos',
  'esta aberta',
  'ta aberta',
  'pagamento',
  'pix',
  'cartao',
] as const;
export const PALAVRAS_CHAVE_DOS_PRECOS = [
  'preco',
  'precos',
  'valor',
  'valores',
  'quanto custa',
  'quanto fica',
  'quanto e',
  'tabela',
  'servico',
  'servicos',
  'orcamento',
] as const;

/** Opção do menu (as chaves de IDS_DO_MENU) que uma palavra-chave pode abrir. */
export type OpcaoDoMenuPorPalavraChave = 'atendente' | 'pneus' | 'agendar' | 'informacoes' | 'precos';

/** Na ordem de prioridade: com mais de uma opção no texto, vale a primeira. */
const PALAVRAS_CHAVE_POR_OPCAO: readonly { opcao: OpcaoDoMenuPorPalavraChave; padroes: RegExp[] }[] = [
  { opcao: 'atendente', padroes: PALAVRAS_CHAVE_DO_ATENDENTE.map(montarPadraoDePalavraInteira) },
  { opcao: 'pneus', padroes: PALAVRAS_CHAVE_DOS_PNEUS.map(montarPadraoDePalavraInteira) },
  { opcao: 'agendar', padroes: PALAVRAS_CHAVE_DO_AGENDAMENTO.map(montarPadraoDePalavraInteira) },
  { opcao: 'informacoes', padroes: PALAVRAS_CHAVE_DAS_INFORMACOES.map(montarPadraoDePalavraInteira) },
  { opcao: 'precos', padroes: PALAVRAS_CHAVE_DOS_PRECOS.map(montarPadraoDePalavraInteira) },
];

/**
 * A opção do menu pedida por palavra-chave, ou null. Compara palavras inteiras no texto
 * normalizado ("pneu" não casa com "pneumatico"). Pneus só valem se a oficina tiver pneus
 * cadastrados. Prioridade: atendente, pneus, agendar, informações, preços.
 */
export function identificarOpcaoPorPalavraChave(
  texto: string,
  oficina: { temPneusCadastrados: boolean },
): OpcaoDoMenuPorPalavraChave | null {
  const textoNormalizado = normalizarTexto(texto);
  for (const { opcao, padroes } of PALAVRAS_CHAVE_POR_OPCAO) {
    if (opcao === 'pneus' && !oficina.temPneusCadastrados) {
      continue;
    }
    if (padroes.some((padrao) => padrao.test(textoNormalizado))) {
      return opcao;
    }
  }
  return null;
}

function montarPadraoDePalavraInteira(palavraOuFrase: string): RegExp {
  return new RegExp(`(?<![\\p{L}\\p{N}])${palavraOuFrase.replace(/ /g, '\\s+')}(?![\\p{L}\\p{N}])`, 'u');
}
