import {
  CAPACIDADE_MAXIMA_DE_ATENDIMENTOS,
  CAPACIDADE_MINIMA_DE_ATENDIMENTOS,
  FUSO_HORARIO_PADRAO,
  FUSOS_HORARIOS_DO_BRASIL,
  LIMITE_MAXIMO_DE_RESPOSTAS_DO_BOT,
  LIMITE_MINIMO_DE_RESPOSTAS_DO_BOT,
  NICHOS_DE_OFICINA,
  TAMANHO_MAXIMO_DA_MENSAGEM_PADRAO,
} from '@oficinabot/core';
import { EXIGE_LOGIN, RESPOSTAS_DE_ERRO } from './comuns.ts';

const TAG = ['Oficina'];

const QUANDO_CADA_MENSAGEM_E_ENVIADA = {
  mensagemBoasVindas: 'Enviada quando o cliente começa uma conversa, junto com o menu.',
  mensagemForaDoHorario: 'Enviada quando o cliente escreve fora do horário de funcionamento.',
  mensagemAtendimentoHumano: 'Enviada quando a conversa passa para uma pessoa da oficina.',
} as const;

const SOBRE_O_AVISO_FORA_DO_HORARIO =
  'Se o bot avisa, fora do horário de funcionamento, que a oficina está fechada (padrão true). Ligado, o aviso (mensagemForaDoHorario ou o texto padrão) ' +
  'vai no começo da resposta, no máximo uma vez a cada 12h por conversa. Desligado (false), o bot responde fora do horário como no horário, sem aviso.';

const SOBRE_O_LIMITE_DE_RESPOSTAS_DO_BOT =
  `Quantas respostas o bot dá em uma conversa, de ${LIMITE_MINIMO_DE_RESPOSTAS_DO_BOT} a ${LIMITE_MAXIMO_DE_RESPOSTAS_DO_BOT} (padrão 30). A última avisa que alguém da oficina vai continuar o atendimento; ` +
  'depois dela o bot não responde mais nessa conversa. A contagem zera quando a conversa recomeça (mais de 12h sem mensagem do cliente).';

const SOBRE_AS_MENSAGENS_PADRAO =
  `As mensagens padrão (mensagemBoasVindas, mensagemForaDoHorario e mensagemAtendimentoHumano) são textos personalizados, até ${TAMANHO_MAXIMO_DA_MENSAGEM_PADRAO} caracteres (emoji conta como um); ` +
  'null ou texto vazio volta ao texto padrão do sistema.';

/** Campo de mensagem padrão no corpo do PATCH. O tamanho é conferido no core (mensagem em português). */
function campoDeMensagemPadrao(quandoEEnviada: string, exemplo: string) {
  return {
    type: ['string', 'null'],
    maxLength: 4096,
    description: `${quandoEEnviada} Até ${TAMANHO_MAXIMO_DA_MENSAGEM_PADRAO} caracteres (o core confere); null ou vazio: texto padrão do sistema.`,
    examples: [exemplo],
  } as const;
}

export const ESQUEMA_DADOS_DA_OFICINA = {
  type: 'object',
  description: 'Dados da oficina do usuário. Os campos de conexão com o WhatsApp não aparecem.',
  properties: {
    id: { type: 'string', description: 'UUID da oficina.' },
    nome: { type: 'string' },
    nichos: { type: 'array', items: { type: 'string', enum: NICHOS_DE_OFICINA }, description: 'Pelo menos um nicho.' },
    endereco: { type: ['string', 'null'] },
    formasPagamento: { type: ['string', 'null'], description: 'Texto livre, ex.: "Pix, cartão e dinheiro".' },
    capacidadeAtendimentosSimultaneos: { type: 'integer', description: 'Quantos carros a oficina atende ao mesmo tempo.' },
    fusoHorario: {
      type: 'string',
      enum: FUSOS_HORARIOS_DO_BRASIL,
      description: `Fuso horário IANA da oficina (padrão ${FUSO_HORARIO_PADRAO}). O horário de funcionamento é lido nesse fuso.`,
    },
    botAtivo: {
      type: 'boolean',
      description: 'Se o bot está respondendo os clientes. false: pausado (as mensagens continuam gravadas). Muda pelo PATCH /oficina/bot.',
    },
    mensagemBoasVindas: {
      type: ['string', 'null'],
      description: `${QUANDO_CADA_MENSAGEM_E_ENVIADA.mensagemBoasVindas} null: texto padrão do sistema.`,
    },
    mensagemForaDoHorario: {
      type: ['string', 'null'],
      description: `${QUANDO_CADA_MENSAGEM_E_ENVIADA.mensagemForaDoHorario} null: texto padrão do sistema.`,
    },
    mensagemAtendimentoHumano: {
      type: ['string', 'null'],
      description: `${QUANDO_CADA_MENSAGEM_E_ENVIADA.mensagemAtendimentoHumano} null: texto padrão do sistema.`,
    },
    avisoForaDoHorarioAtivo: { type: 'boolean', description: SOBRE_O_AVISO_FORA_DO_HORARIO },
    limiteRespostasBotPorConversa: { type: 'integer', description: SOBRE_O_LIMITE_DE_RESPOSTAS_DO_BOT },
  },
  examples: [
    {
      id: '2b8e4c1d-7a3f-4b9e-8c6d-1e2f3a4b5c6d',
      nome: 'Borracharia da Bia',
      nichos: ['borracharia', 'mecanica'],
      endereco: 'Rua das Flores, 120 - Centro',
      formasPagamento: 'Pix, cartão e dinheiro',
      capacidadeAtendimentosSimultaneos: 2,
      fusoHorario: 'America/Sao_Paulo',
      botAtivo: true,
      mensagemBoasVindas: 'Olá! Aqui é a Borracharia da Bia. Como posso ajudar?',
      mensagemForaDoHorario: null,
      mensagemAtendimentoHumano: null,
      avisoForaDoHorarioAtivo: true,
      limiteRespostasBotPorConversa: 30,
    },
  ],
} as const;

export const ESQUEMA_ROTA_LER_OFICINA = {
  summary: 'Dados da oficina do usuário logado',
  description:
    'Dono e mecânico. A oficina vem do login, nunca da URL. Inclui o fuso horário (fusoHorario), em que o horário de funcionamento é lido, ' +
    `se o bot está ativo (botAtivo), as mensagens padrão, se o aviso de fora do horário está ligado (avisoForaDoHorarioAtivo) e o limite de respostas do bot por conversa (limiteRespostasBotPorConversa). ${SOBRE_AS_MENSAGENS_PADRAO} super_admin recebe 403.`,
  tags: TAG,
  security: EXIGE_LOGIN,
  response: {
    200: ESQUEMA_DADOS_DA_OFICINA,
    401: RESPOSTAS_DE_ERRO.naoAutenticado,
    403: RESPOSTAS_DE_ERRO.semPermissao,
    404: RESPOSTAS_DE_ERRO.naoEncontrado,
  },
} as const;

export const ESQUEMA_ROTA_ALTERAR_OFICINA = {
  summary: 'Altera os dados da oficina: nome, nichos, endereço, pagamento, capacidade, fuso horário, mensagens padrão, aviso de fora do horário e limite de respostas do bot',
  description:
    'Só o dono. Campo ausente não muda; null apaga endereço ou formas de pagamento. Nome não pode ficar vazio. Nichos: 1 ou mais, sem repetição. ' +
    `capacidadeAtendimentosSimultaneos é quantos carros a oficina atende ao mesmo tempo, um inteiro de ${CAPACIDADE_MINIMA_DE_ATENDIMENTOS} a ${CAPACIDADE_MAXIMA_DE_ATENDIMENTOS} (null, texto ou fração respondem 400): ` +
    'um horário fica livre para agendar enquanto os agendamentos que se cruzam com ele forem menos que a capacidade. Diminuir a capacidade não cancela agendamentos já feitos. ' +
    `fusoHorario é o fuso IANA da oficina, um dos fusos do Brasil (padrão ${FUSO_HORARIO_PADRAO}; fora da lista ou null respondem 400): o horário de funcionamento é lido nesse fuso. ` +
    'Mudar o fuso não altera agendamentos e bloqueios já gravados, que são instantes. ' +
    `${SOBRE_AS_MENSAGENS_PADRAO} ` +
    `avisoForaDoHorarioAtivo: ${SOBRE_O_AVISO_FORA_DO_HORARIO} null ou texto (ex.: "false") respondem 400. ` +
    `limiteRespostasBotPorConversa: ${SOBRE_O_LIMITE_DE_RESPOSTAS_DO_BOT} null, texto (ex.: "30") ou fração respondem 400. ` +
    'Para pausar ou reativar o bot, use o PATCH /oficina/bot: botAtivo aqui responde 400, para não pausar sem querer. ' +
    'Qualquer outro campo (ex.: oficinaId, ativa) responde 400.',
  tags: TAG,
  security: EXIGE_LOGIN,
  // additionalProperties: false recusa (400) qualquer campo fora destes, como
  // oficinaId, ativa ou whatsapp_phone_number_id. Ver ajv em app.ts.
  body: {
    type: 'object',
    additionalProperties: false,
    minProperties: 1,
    properties: {
      nome: { type: 'string', minLength: 1, maxLength: 200, description: 'Nome da oficina.', examples: ['Borracharia da Bia'] },
      // 1 ou mais nichos válidos, sem repetição (o core confere de novo).
      nichos: {
        type: 'array',
        minItems: 1,
        uniqueItems: true,
        items: { type: 'string', enum: NICHOS_DE_OFICINA },
        description: 'Nichos em que a oficina atua; define o catálogo padrão sugerido.',
        examples: [['borracharia', 'mecanica']],
      },
      endereco: { type: ['string', 'null'], maxLength: 500, description: 'null apaga.', examples: ['Rua das Flores, 120 - Centro'] },
      formasPagamento: { type: ['string', 'null'], maxLength: 500, description: 'null apaga.', examples: ['Pix, cartão e dinheiro'] },
      capacidadeAtendimentosSimultaneos: {
        type: 'integer',
        minimum: CAPACIDADE_MINIMA_DE_ATENDIMENTOS,
        maximum: CAPACIDADE_MAXIMA_DE_ATENDIMENTOS,
        description: `Quantos carros a oficina atende ao mesmo tempo, de ${CAPACIDADE_MINIMA_DE_ATENDIMENTOS} a ${CAPACIDADE_MAXIMA_DE_ATENDIMENTOS}. Não pode ser null.`,
        examples: [2],
      },
      fusoHorario: {
        type: 'string',
        enum: FUSOS_HORARIOS_DO_BRASIL,
        description: 'Fuso horário IANA da oficina; só fusos do Brasil. Não pode ser null.',
        examples: ['America/Manaus'],
      },
      mensagemBoasVindas: campoDeMensagemPadrao(QUANDO_CADA_MENSAGEM_E_ENVIADA.mensagemBoasVindas, 'Olá! Aqui é a Borracharia da Bia. Como posso ajudar?'),
      mensagemForaDoHorario: campoDeMensagemPadrao(
        QUANDO_CADA_MENSAGEM_E_ENVIADA.mensagemForaDoHorario,
        'Estamos fechados agora. Respondemos assim que abrirmos!',
      ),
      mensagemAtendimentoHumano: campoDeMensagemPadrao(
        QUANDO_CADA_MENSAGEM_E_ENVIADA.mensagemAtendimentoHumano,
        'Um mecânico já vai continuar o atendimento.',
      ),
      avisoForaDoHorarioAtivo: {
        type: 'boolean',
        description: 'true liga e false desliga o aviso de fora do horário. Desligado, o bot responde fora do horário como no horário, sem aviso. Não pode ser null.',
        examples: [false],
      },
      limiteRespostasBotPorConversa: {
        type: 'integer',
        minimum: LIMITE_MINIMO_DE_RESPOSTAS_DO_BOT,
        maximum: LIMITE_MAXIMO_DE_RESPOSTAS_DO_BOT,
        description: `Respostas do bot por conversa, de ${LIMITE_MINIMO_DE_RESPOSTAS_DO_BOT} a ${LIMITE_MAXIMO_DE_RESPOSTAS_DO_BOT}; a última avisa que alguém da oficina vai continuar. Não pode ser null.`,
        examples: [40],
      },
    },
  },
  response: {
    200: { ...ESQUEMA_DADOS_DA_OFICINA, description: 'Dados atualizados.' },
    400: RESPOSTAS_DE_ERRO.validacao(
      `Campo não permitido (inclusive botAtivo), corpo vazio, nome vazio, nichos inválidos, capacidade fora de ${CAPACIDADE_MINIMA_DE_ATENDIMENTOS} a ${CAPACIDADE_MAXIMA_DE_ATENDIMENTOS}, ` +
        `fuso que não é do Brasil, mensagem padrão com mais de ${TAMANHO_MAXIMO_DA_MENSAGEM_PADRAO} caracteres , avisoForaDoHorarioAtivo que não é booleano ou limiteRespostasBotPorConversa fora de ${LIMITE_MINIMO_DE_RESPOSTAS_DO_BOT} a ${LIMITE_MAXIMO_DE_RESPOSTAS_DO_BOT}.`,
    ),
    401: RESPOSTAS_DE_ERRO.naoAutenticado,
    403: RESPOSTAS_DE_ERRO.semPermissao,
    404: RESPOSTAS_DE_ERRO.naoEncontrado,
  },
} as const;

export const ESQUEMA_ROTA_ALTERAR_BOT_ATIVO = {
  summary: 'Pausa ou reativa o bot da oficina',
  description:
    'Só o dono. botAtivo false pausa o bot da oficina inteira: as mensagens dos clientes continuam gravadas e aparecem no painel, mas o bot não responde. ' +
    'Uma resposta que já estava na fila de envio antes da pausa ainda é enviada. true reativa: as próximas mensagens voltam a ser respondidas ' +
    '(as recebidas durante a pausa não são respondidas depois). Responde os dados da oficina. Corpo vazio, botAtivo null, texto ou qualquer outro campo responde 400.',
  tags: TAG,
  security: EXIGE_LOGIN,
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['botAtivo'],
    properties: {
      botAtivo: { type: 'boolean', description: 'false pausa o bot; true reativa.', examples: [false] },
    },
    examples: [{ botAtivo: false }, { botAtivo: true }],
  },
  response: {
    200: { ...ESQUEMA_DADOS_DA_OFICINA, description: 'Dados da oficina, com o botAtivo novo.' },
    400: RESPOSTAS_DE_ERRO.validacao('botAtivo ausente, que não é booleano, ou campo não permitido.'),
    401: RESPOSTAS_DE_ERRO.naoAutenticado,
    403: RESPOSTAS_DE_ERRO.semPermissao,
    404: RESPOSTAS_DE_ERRO.naoEncontrado,
  },
} as const;
