import type { Queue } from 'bullmq';
import { executarEmTransacao, type PoolDeConexoes } from '@oficinabot/banco';
import {
  buscarDadosDaOficina,
  buscarGrupoParaDecidir,
  carregarDadosParaOBot,
  confirmarAgendamentoDoBot,
  decidirRespostaDoBot,
  gravarEtapaDaConversa,
  grupoSoTemEncerramentos,
  interpretarIdDeAgendamento,
  limitePermiteRespostaDoFluxo,
  marcarGrupoComoDecidido,
  montarMensagemDoGrupo,
  travarDecisoesDaConversa,
  type MensagemParaCarregarOBot,
  type MensagemParaOBot,
} from '@oficinabot/core';
import {
  gerarIdDoJobDeResposta,
  type DadosJobDecisaoResposta,
  type DadosJobEnvioWhatsapp,
  type EventoMensagemRecebida,
} from '@oficinabot/whatsapp';

/** Mensagem que acabou de ser gravada (registrarMensagemRecebida devolveu "registrada"). */
export interface MensagemRegistrada {
  evento: EventoMensagemRecebida;
  oficinaId: string;
  conversaId: string;
  mensagemId: string;
}

export const OPCOES_PADRAO_DO_JOB_DE_ENVIO = {
  attempts: 5,
  backoff: { type: 'exponential', delay: 5_000 },
  // Guardado por um dia: enquanto o job existe, o jobId impede uma segunda resposta
  // para a mesma mensagem recebida.
  removeOnComplete: { age: 24 * 60 * 60 },
  removeOnFail: { age: 7 * 24 * 60 * 60 },
} as const;

/**
 * respondeu: enfileirou a resposta ao grupo. aguardando_a_mais_nova: uma pendente mais nova
 * responde por esta. ja_decidida: um grupo anterior (ou uma repetição) já decidiu. bot_pausado e
 * so_encerramentos ("ok", "obrigado", figurinha, reação) e limite_atingido (respostas do bot na conversa):
 * marcou o grupo sem responder.
 */
export type ResultadoDaDecisao = 'respondeu' | 'aguardando_a_mais_nova' | 'ja_decidida' | 'bot_pausado' | 'so_encerramentos' | 'limite_atingido';

/** Decide a resposta agendada por uma mensagem recebida (o job da fila decisao-resposta). */
export type DecidirResposta = (dadosDaDecisao: DadosJobDecisaoResposta) => Promise<ResultadoDaDecisao>;

/**
 * Decisão da resposta ao grupo de mensagens picadas (#18). Numa transação, com as decisões da
 * conversa serializadas: monta o grupo (as pendentes até a mais nova), relê a pausa do bot (#34),
 * junta o grupo numa entrada, decide com a função pura do core, enfileira o envio com o jobId
 * "resposta-<id da mais nova>", grava a etapa e só então marca a decisão de todo o grupo.
 *
 * Se o processo cair depois de enfileirar e antes do COMMIT, nada fica gravado: a repetição do
 * job monta o mesmo grupo e decide de novo, e o jobId determinístico descarta o segundo envio.
 * A mensagem só fica decidida com a resposta já enfileirada (ou decidido não responder).
 *
 * "Confirmar" do agendamento (#13): o agendamento é gravado ANTES do bot, na transação própria de
 * confirmarAgendamentoDoBot (fora desta), ligado à mensagem do clique (mensagem_confirmacao_id
 * UNIQUE), e o resultado vai para o bot como dado. A repetição do job acha o agendamento por essa
 * mensagem e chega à mesma resposta, sem gravar outro. Só grava se o limite de respostas deixa
 * o fluxo responder: o cliente sempre fica sabendo do agendamento feito.
 */
export function criarDecidirResposta(opcoes: { pool: PoolDeConexoes; filaDeEnvio: Queue<DadosJobEnvioWhatsapp> }): DecidirResposta {
  return async (dadosDaDecisao) => {
    const { oficinaId, conversaId, mensagemId } = dadosDaDecisao;
    return executarEmTransacao(opcoes.pool, async (conexao) => {
      await travarDecisoesDaConversa(conexao, oficinaId, conversaId);
      const grupo = await buscarGrupoParaDecidir(conexao, oficinaId, conversaId, mensagemId);
      if (grupo.situacao !== 'mais_nova') {
        return grupo.situacao;
      }
      const idsDasMensagensDoGrupo = grupo.mensagens.map((mensagem) => mensagem.id);
      if (idsDasMensagensDoGrupo.at(-1) !== mensagemId) {
        throw new Error(`A mensagem ${mensagemId} deveria ser a última do grupo da conversa ${conversaId}`);
      }

      // Pausa do bot (#34) relida na hora da decisão: pausado, o grupo fica decidido sem resposta.
      const oficina = await buscarDadosDaOficina(opcoes.pool, oficinaId);
      if (!oficina?.botAtivo) {
        await marcarGrupoComoDecidido(conexao, oficinaId, idsDasMensagensDoGrupo);
        return 'bot_pausado';
      }

      // O id da opção clicada não fica gravado: só o da última (a desta decisão) é conhecido.
      const mensagensDoGrupo: MensagemParaOBot[] = grupo.mensagens.map((mensagem) => ({
        tipo: mensagem.tipo,
        conteudoTexto: mensagem.conteudoTexto,
        idDaOpcaoEscolhida: mensagem.id === mensagemId ? dadosDaDecisao.idDaOpcaoEscolhida : null,
        recebidaEm: mensagem.recebidaEm,
      }));
      // Só "ok", "obrigado", figurinha ou reação: sem resposta, e a etapa e o contexto ficam como estão.
      if (grupoSoTemEncerramentos(mensagensDoGrupo)) {
        await marcarGrupoComoDecidido(conexao, oficinaId, idsDasMensagensDoGrupo);
        return 'so_encerramentos';
      }
      const mensagemDoGrupo = montarMensagemDoGrupo(mensagensDoGrupo);
      const mensagemParaCarregar: MensagemParaCarregarOBot = {
        conteudoTexto: mensagemDoGrupo.conteudoTexto,
        idDaOpcaoEscolhida: mensagemDoGrupo.idDaOpcaoEscolhida,
        recebidaEm: mensagemDoGrupo.recebidaEm,
        idsDasMensagensDoGrupo,
        grupoComecouEm: grupo.mensagens[0]!.recebidaEm,
      };
      let dadosParaOBot = await carregarDadosParaOBot(opcoes.pool, oficinaId, conversaId, mensagemParaCarregar);
      if (dadosParaOBot === null) {
        throw new Error(`Conversa ${conversaId} não encontrada na oficina ${oficinaId}`);
      }
      // "Confirmar" do agendamento (#13): grava antes do bot e recarrega com o resultado (e a agenda já com ele).
      const opcaoDeAgendamento = mensagemDoGrupo.idDaOpcaoEscolhida === null ? null : interpretarIdDeAgendamento(mensagemDoGrupo.idDaOpcaoEscolhida);
      if (
        opcaoDeAgendamento?.tipo === 'confirmar' &&
        limitePermiteRespostaDoFluxo(mensagemDoGrupo, dadosParaOBot.conversa, dadosParaOBot.limiteDeRespostas)
      ) {
        const confirmacaoDoAgendamento = await confirmarAgendamentoDoBot(opcoes.pool, oficinaId, {
          conversaId,
          mensagemId,
          servicoId: opcaoDeAgendamento.servicoId,
          inicio: opcaoDeAgendamento.inicio,
          agora: new Date(),
        });
        dadosParaOBot = await carregarDadosParaOBot(opcoes.pool, oficinaId, conversaId, { ...mensagemParaCarregar, confirmacaoDoAgendamento });
        if (dadosParaOBot === null) {
          throw new Error(`Conversa ${conversaId} não encontrada na oficina ${oficinaId}`);
        }
      }
      // Limite de respostas do bot na conversa: atingido, o grupo fica decidido sem resposta e sem mudar a etapa.
      const decisaoDoBot = decidirRespostaDoBot(
        { mensagem: mensagemDoGrupo, conversa: dadosParaOBot.conversa, oficina: dadosParaOBot.oficina },
        dadosParaOBot.limiteDeRespostas,
      );
      if (!decisaoDoBot.responde) {
        await marcarGrupoComoDecidido(conexao, oficinaId, idsDasMensagensDoGrupo);
        return 'limite_atingido';
      }
      const respostaDoBot = decisaoDoBot.resposta;

      const dadosDoJob: DadosJobEnvioWhatsapp = {
        oficinaId,
        conversaId,
        destino: dadosDaDecisao.destino,
        conteudo: respostaDoBot.conteudo,
        mensagemRecebidaId: mensagemId,
      };
      await opcoes.filaDeEnvio.add('resposta', dadosDoJob, { jobId: gerarIdDoJobDeResposta(mensagemId) });

      // Com o aviso de fora do horário na resposta (#17), grava quando ele foi dado, junto com a etapa e a nova contagem de respostas.
      await gravarEtapaDaConversa(
        conexao,
        oficinaId,
        conversaId,
        respostaDoBot.novaEtapa,
        respostaDoBot.novoContexto,
        respostaDoBot.avisoForaDoHorarioDado ? mensagemDoGrupo.recebidaEm : null,
        decisaoDoBot.novaQuantidadeRespostasBot,
      );
      await marcarGrupoComoDecidido(conexao, oficinaId, idsDasMensagensDoGrupo);
      return 'respondeu';
    });
  };
}
