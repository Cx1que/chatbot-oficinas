export {
  marcarRespostaDecidida,
  registrarMensagemRecebida,
  type DadosMensagemRecebida,
  type ResultadoRegistroMensagem,
} from './mensagens/registrar-mensagem-recebida.ts';
export { atualizarStatusDeEntrega, type DadosStatusEntrega } from './mensagens/atualizar-status-entrega.ts';
export {
  janelaDeAtendimentoEstaAberta,
  registrarMensagemEnviada,
  type DadosMensagemEnviada,
  type ResultadoRegistroMensagemEnviada,
} from './mensagens/registrar-mensagem-enviada.ts';
export * from './autenticacao/index.ts';
export {
  alterarBotAtivo,
  atualizarDadosDaOficina,
  buscarDadosDaOficina,
  CAPACIDADE_MAXIMA_DE_ATENDIMENTOS,
  LIMITE_MAXIMO_DE_RESPOSTAS_DO_BOT,
  LIMITE_MINIMO_DE_RESPOSTAS_DO_BOT,
  CAPACIDADE_MINIMA_DE_ATENDIMENTOS,
  FUSO_HORARIO_PADRAO,
  FUSOS_HORARIOS_DO_BRASIL,
  NICHOS_DE_OFICINA,
  TAMANHO_MAXIMO_DA_MENSAGEM_PADRAO,
  validarCapacidadeDeAtendimentos,
  validarLimiteDeRespostasDoBot,
  validarFusoHorario,
  validarMensagemPadrao,
  validarNichos,
  type FusoHorarioDoBrasil,
  type AlteracoesDaOficina,
  type DadosDaOficina,
  type NichoOficina,
} from './oficina/dados-da-oficina.ts';
export { ErroDeConflito, ErroDeValidacao } from './erros.ts';
export {
  atualizarServico,
  criarServico,
  DURACAO_MAXIMA_EM_MINUTOS,
  DURACAO_MINIMA_EM_MINUTOS,
  listarCatalogoPadrao,
  listarServicos,
  TAMANHO_MAXIMO_DA_DESCRICAO_DO_SERVICO,
  TAMANHO_MAXIMO_DO_NOME_DO_SERVICO,
  TIPOS_DE_PRECO,
  type AlteracoesDoServico,
  type DadosDoNovoServico,
  type ServicoDaOficina,
  type ServicoDoCatalogo,
  type TipoPreco,
} from './servicos/servicos.ts';
export {
  alterarPneu,
  ARO_MAXIMO_DO_PNEU,
  ARO_MINIMO_DO_PNEU,
  criarPneu,
  excluirPneu,
  formatarMedidaDoPneu,
  LARGURA_MAXIMA_DO_PNEU,
  LARGURA_MINIMA_DO_PNEU,
  listarPneus,
  PERFIL_MAXIMO_DO_PNEU,
  PERFIL_MINIMO_DO_PNEU,
  TAMANHO_MAXIMO_DA_MARCA_DO_PNEU,
  validarDadosDoPneu,
  type AlteracoesDoPneu,
  type DadosDoNovoPneu,
  type FiltroDePneus,
  type PneuDaOficina,
  type PneuValidado,
} from './pneus/pneus.ts';
export {
  buscarHorariosDeFuncionamento,
  MAXIMO_DE_FAIXAS_POR_DIA,
  nomeDoDiaDaSemana,
  PADRAO_DE_HORARIO,
  QUANTIDADE_DE_DIAS_DA_SEMANA,
  substituirHorariosDeFuncionamento,
  validarSemanaDeFuncionamento,
  type DiaDeFuncionamento,
  type FaixaDeHorario,
  type SemanaDeFuncionamento,
} from './agenda/horarios-funcionamento.ts';
export {
  dataEHorarioNoFusoDaOficina,
  instanteNoFusoDaOficina,
  PADRAO_DE_DATA,
  type DataEHorarioDaOficina,
} from './agenda/fuso-horario.ts';
export {
  criarBloqueio,
  DURACAO_MAXIMA_DO_BLOQUEIO_EM_DIAS,
  excluirBloqueio,
  listarBloqueios,
  listarBloqueiosNoPeriodo,
  TAMANHO_MAXIMO_DO_MOTIVO_DO_BLOQUEIO,
  type BloqueioDaAgenda,
  type DadosDoNovoBloqueio,
  type OpcoesDaListaDeBloqueios,
} from './agenda/bloqueios.ts';
export {
  buscarClienteComVeiculos,
  type ClienteComVeiculos,
  type VeiculoDoCliente,
} from './clientes/buscar-cliente.ts';
export {
  ETAPA_MENU,
  IDS_DO_MENU,
  INTERVALO_PARA_RECOMECAR_A_CONVERSA_EM_HORAS,
  mensagemDeBoasVindasPadrao,
  montarMenu,
  responderMensagemDoBot,
  TEXTO_DA_OPCAO_EM_CONSTRUCAO,
  TEXTO_DO_BOTAO_DO_MENU,
  TEXTO_DO_MENU_SEM_BOAS_VINDAS,
  TEXTO_NAO_ENTENDI,
  type ContextoDaEtapa,
  type ConversaParaOBot,
  type EntradaDoBot,
  type MensagemParaOBot,
  type OficinaParaOBot,
  type RespostaDoBot,
} from './bot/responder-mensagem-do-bot.ts';
export { carregarDadosParaOBot, gravarEtapaDaConversa, type DadosParaOBot, type MensagemParaCarregarOBot } from './bot/dados-do-bot.ts';
export { grupoSoTemEncerramentos, montarMensagemDoGrupo } from './bot/agrupar-mensagens.ts';
export {
  decidirRespostaDoBot,
  TEXTO_DE_ENCAMINHAMENTO_PELO_LIMITE,
  type DecisaoDoBot,
  type LimiteDeRespostasDaConversa,
} from './bot/limite-de-respostas.ts';
export {
  buscarGrupoParaDecidir,
  marcarGrupoComoDecidido,
  travarDecisoesDaConversa,
  type GrupoParaDecidir,
  type MensagemPendenteDoGrupo,
} from './mensagens/grupo-de-mensagens-pendentes.ts';
export {
  descreverDuracaoDoServico,
  descreverPrecoDoServico,
  formatarPrecoEmReais,
  type PrecoDoServico,
} from './bot/formatacao.ts';
export {
  dividirServicosEmPaginas,
  ETAPA_DETALHE_DO_SERVICO,
  ETAPA_ESCOLHENDO_SERVICO,
  montarDescricaoDaLinhaDoServico,
  PREFIXO_DA_PAGINA_DE_SERVICOS,
  PREFIXO_DE_AGENDAR_SERVICO,
  PREFIXO_DO_SERVICO,
  TEXTO_DA_LISTA_DE_SERVICOS,
  TEXTO_SEM_SERVICOS,
  TEXTO_SERVICO_INDISPONIVEL,
  type ServicoParaOBot,
} from './bot/fluxo-precos.ts';
export {
  ETAPA_AGUARDANDO_MEDIDA_DO_PNEU,
  ETAPA_RESULTADO_DO_PNEU,
  ID_OUTRA_MEDIDA,
  interpretarMedidaDoPneu,
  MAXIMO_DE_PNEUS_NA_RESPOSTA,
  TEXTO_MEDIDA_NAO_ENTENDIDA,
  TEXTO_PEDIDO_DA_MEDIDA,
  TEXTO_SEM_PNEUS_CADASTRADOS,
  type MedidaDoPneu,
  type PneuParaOBot,
  type PneusDaMedidaPedida,
} from './bot/fluxo-pneus.ts';
export {
  comecaComSaudacao,
  EMOJIS_DE_ENCERRAMENTO,
  ehSaudacao,
  ehSoEncerramento,
  identificarOpcaoPorPalavraChave,
  normalizarTexto,
  PALAVRAS_CHAVE_DAS_INFORMACOES,
  PALAVRAS_CHAVE_DO_AGENDAMENTO,
  PALAVRAS_CHAVE_DO_ATENDENTE,
  PALAVRAS_CHAVE_DOS_PNEUS,
  PALAVRAS_CHAVE_DOS_PRECOS,
  PALAVRAS_DE_ENCERRAMENTO,
  SAUDACOES_QUE_REABREM_O_MENU,
  type OpcaoDoMenuPorPalavraChave,
} from './bot/entender-texto.ts';
export {
  agruparHorarioDaSemana,
  descreverSituacaoDeHoje,
  estaAbertaAgora,
  ETAPA_INFORMACOES,
  faixaEfetivaAtual,
  montarInformacoesDaOficina,
  montarLinkDoMapa,
  TEXTO_SEM_INFORMACOES,
  type InformacoesDaOficina,
} from './bot/fluxo-informacoes.ts';
export { faixasEfetivasDoDia, type FaixaEfetiva, type PeriodoBloqueado } from './agenda/faixas-efetivas.ts';
export {
  colocarAvisoNoComeco,
  descreverProximaAbertura,
  DIAS_PARA_PROCURAR_A_PROXIMA_ABERTURA,
  encontrarProximaAbertura,
  estaFechadaAgora,
  INTERVALO_PARA_REPETIR_O_AVISO_FORA_DO_HORARIO_EM_HORAS,
  montarAvisoForaDoHorario,
  podeDarOAvisoForaDoHorario,
  textoPadraoForaDoHorario,
  type ProximaAbertura,
} from './bot/fluxo-fora-do-horario.ts';
