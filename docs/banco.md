# Modelo do banco (PostgreSQL)

Script completo, com enums, restrições e índices: [`banco/modelo_inicial_banco.sql`](banco/modelo_inicial_banco.sql).

| Fase | Tabela | Para que serve / principais colunas |
|---|---|---|
| MVP | `oficina` | O tenant. nome, nichos (lista, pelo menos um), endereço, formas de pagamento, capacidade_atendimentos_simultaneos (quantos carros atende ao mesmo tempo; pelo menos 1 no banco, até 20 no core), fuso_horario (IANA, ex.: America/Sao_Paulo; o horário de funcionamento é lido nesse fuso), bot_ativo (false pausa o bot da oficina inteira: as mensagens continuam gravadas, mas o bot não responde), mensagem_boas_vindas, mensagem_fora_do_horario e mensagem_atendimento_humano (textos personalizados; null = padrão do fluxo), aviso_fora_do_horario_ativo (false: o bot não avisa que está fechado fora do horário, #17), limite_respostas_bot_por_conversa (5 a 100, padrão 30: respostas do bot por conversa; a última encaminha para a oficina, #18), IDs do WhatsApp (phone_number_id, WABA), logo_url. |
| MVP | `usuario` | Acesso ao painel. nome, email, senha_hash, perfil (super_admin, dono; mecanico na V2), oficina_id (nulo para super admin). |
| MVP | `horario_funcionamento` | Cada linha é uma faixa de horário de um dia: dia_semana (0 = domingo a 6), hora_abertura, hora_fechamento. Um dia pode ter várias faixas (o intervalo de almoço é o espaço entre elas); dia sem linha é dia fechado. O painel grava a semana inteira de uma vez (apaga e regrava numa transação). |
| MVP | `bloqueio_agenda` | Feriados, folgas e horários sem atendimento: inicio, fim (instantes em TIMESTAMPTZ, convertidos da data e hora que o dono digita no fuso da oficina), motivo (interno). O fim é exclusivo: o bloqueio vale de inicio até antes de fim. Bloqueios podem se sobrepor. |
| MVP | `servico_padrao` | Catálogo por nicho mantido por você: nome, descrição, tipo_preco e duração estimada (só sugestões; nunca preço). Nome único por nicho, sem diferenciar maiúsculas. |
| MVP | `servico` | Serviços da oficina: nome, descrição, tipo_preco (fixo, a_partir_de, sob_avaliacao), preco_centavos, duração, ativo, servico_padrao_id (nulo para serviço próprio). Nome único na oficina sem diferenciar maiúsculas; cada modelo do catálogo ativado no máximo uma vez por oficina. |
| MVP | `pneu_estoque` | largura, perfil, aro (colunas separadas para busca exata), marca, preco_centavos (por unidade), quantidade, atualizado_em. Mesma medida e marca uma vez por oficina (marca sem diferenciar maiúsculas; sem marca conta como uma marca). |
| MVP | `cliente` | Só o necessário (LGPD): telefone_whatsapp, nome, anonimizado_em. Único por oficina + telefone. |
| MVP | `veiculo` | cliente_id, modelo, ano, placa (opcional). |
| MVP | `agendamento` | O card: cliente, veículo, serviço, inicio, fim, status, origem (bot/painel), descricao_problema, mensagem_confirmacao_id (a mensagem do "Confirmar" que criou o agendamento pelo bot; UNIQUE; null no painel, #13). |
| MVP | `anexo_agendamento` | Fotos/arquivos do cliente ligados ao card: arquivo_url, tipo_conteudo. |
| MVP | `conversa` | Estado do atendimento: etapa_atual, contexto_etapa (JSONB), atendida_por_humano, quantidade_respostas_bot (respostas do bot enfileiradas na conversa; zera quando a conversa recomeça depois de 12h, #18), expiração da janela de 24h, aviso_fora_do_horario_em (quando o bot avisou que a oficina estava fechada; o aviso só se repete mais de 12h depois, #17). |
| MVP | `mensagem` | Histórico: whatsapp_message_id (UNIQUE, idempotência), direção, autor, tipo, texto/transcrição, mídia, categoria_cobranca, status_entrega. |
| V2 | `orcamento` | 1:1 com agendamento: valor_centavos, descrição, status (rascunho, enviado, aprovado, recusado), pdf_url, quem preencheu, datas de envio e resposta. |

## Decisões de modelagem

- **oficina_id em todas as tabelas de negócio:** isola os dados de cada oficina; vem sempre do token, nunca da URL.
- **Dinheiro em centavos (INTEGER):** evita erro de arredondamento com float.
- **whatsapp_message_id UNIQUE:** webhook repetido pela Meta não gera resposta (nem cobrança) duplicada.
- **agendamento.mensagem_confirmacao_id UNIQUE** (#13): o bot grava o agendamento antes de responder; se o job cair e repetir, acha o agendamento por essa mensagem em vez de criar outro. `ON DELETE SET NULL`: apagar mensagens (LGPD) não apaga nem trava o agendamento.
- **categoria_cobranca em cada mensagem enviada:** permite calcular o custo por oficina.
- **cliente.anonimizado_em:** atende pedidos de exclusão sem quebrar o histórico.
- **oficina.nichos (`nicho_oficina[]`):** a oficina pode atuar em mecânica e borracharia ao mesmo tempo. Substituiu a coluna `nicho` (um valor só) na migração `oficina-nichos`, que converteu cada oficina para `ARRAY[nicho]`. `CHECK (cardinality(nichos) >= 1)`. O driver `pg` não converte arrays de enum: as consultas leem `nichos::text[]`.
- **Catálogo padrão por migração:** os 27 serviços padrão (17 de mecânica, 10 de borracharia) entram pela migração `catalogo-servicos-padrao`; o `Down` remove exatamente esses registros e desvincula os serviços de oficina criados a partir deles.
- **Fora do banco:** arquivos (fotos, áudios, PDFs, logos) no storage de objetos; debounce, fila e locks no Redis.
