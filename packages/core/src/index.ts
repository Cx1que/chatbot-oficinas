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
  atualizarDadosDaOficina,
  buscarDadosDaOficina,
  NICHOS_DE_OFICINA,
  validarNichos,
  type AlteracoesDaOficina,
  type DadosDaOficina,
  type NichoOficina,
} from './oficina/dados-da-oficina.ts';
export { ErroDeConflito } from './erros.ts';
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
  buscarClienteComVeiculos,
  type ClienteComVeiculos,
  type VeiculoDoCliente,
} from './clientes/buscar-cliente.ts';
