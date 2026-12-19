# Endpoints da API (índice)

Índice do que está **planejado** e do que já está **feito**, com a issue de cada rota.

**Os detalhes das rotas feitas (campos, regras, exemplos e códigos de resposta) vêm das próprias rotas, no padrão OpenAPI:**

- página interativa: `/docs`, com a API rodando e `API_DOCUMENTACAO=1` (veja "Documentação da API" em `docs/arquitetura.md`);
- arquivo: [`docs/openapi.json`](openapi.json), gerado por `pnpm docs:api` e conferido por teste.

Regras gerais:

- O `oficina_id` vem sempre do login, nunca da URL, da query string ou do corpo.
- Rotas de oficina: 401 sem login, 403 se o perfil não pode usar a rota (o super_admin ainda não acessa rotas de oficina), 404 para recurso inexistente, de outra oficina ou com id que não é UUID. Regras e checklist: "Isolamento por oficina" em `docs/arquitetura.md`.
- O bot (worker) **não** chama esses endpoints por HTTP: usa as mesmas funções do `packages/core`.

Legenda: ✅ feito · 🔲 planejado

## 1. Webhook do WhatsApp (público, chamado pela Meta)

| | Fase | Endpoint | Issue | Resumo |
|---|---|---|---|---|
| ✅ | MVP | `GET /webhooks/whatsapp` | #2 | Verificação do webhook: devolve o hub.challenge. |
| ✅ | MVP | `POST /webhooks/whatsapp` | #2 | Recebe mensagens e status, confere a assinatura e enfileira. |

## 2. Autenticação

| | Fase | Endpoint | Issue | Resumo |
|---|---|---|---|---|
| ✅ | MVP | `POST /auth/login` | #7 | Login com e-mail e senha; cookies de sessão. |
| ✅ | MVP | `POST /auth/refresh` | #7 | Renova a sessão (rotação do token de renovação). |
| ✅ | MVP | `POST /auth/logout` | #7 | Encerra a sessão e apaga os cookies. |
| ✅ | MVP | `GET /auth/me` | #7 | Dados do usuário logado e da oficina. |
| 🔲 | MVP | `POST /auth/esqueci-senha` | #8 | Inicia a recuperação de senha. |
| 🔲 | MVP | `POST /auth/redefinir-senha` | #8 | Grava a nova senha. |

## 3. Oficina e configurações

| | Fase | Endpoint | Issue | Resumo |
|---|---|---|---|---|
| ✅ | MVP | `GET /oficina` | #3, #17, #18, #34, #89 | Dados da oficina do usuário, inclusive o fuso horário (`fusoHorario`), se o bot está ativo (`botAtivo`), as mensagens padrão (boas-vindas, fora do horário e atendimento humano; null = texto padrão) , se o aviso de fora do horário está ligado (`avisoForaDoHorarioAtivo`) e o limite de respostas do bot por conversa (`limiteRespostasBotPorConversa`). |
| ✅ | MVP | `PATCH /oficina` | #3, #17, #18, #24, #30, #34, #89 | Edita nome, nichos, endereço, formas de pagamento, capacidade de atendimentos simultâneos (quantos carros ao mesmo tempo, de 1 a 20), fuso horário (um dos fusos do Brasil, ex.: America/Manaus) e as mensagens padrão (até 1024 caracteres; null ou vazio volta ao padrão) e `avisoForaDoHorarioAtivo` (true ou false; desligado, o bot responde fora do horário como no horário, sem aviso) e `limiteRespostasBotPorConversa` (inteiro de 5 a 100, padrão 30: na última resposta o bot avisa que alguém da oficina vai continuar e, depois, não responde mais na conversa). Não aceita `botAtivo`. |
| ✅ | MVP | `PATCH /oficina/bot` | #34 | Só o dono. `{ botAtivo: false }` pausa o bot da oficina inteira (as mensagens continuam gravadas, mas o bot não responde); `true` reativa. |
| ✅ | MVP | `GET /oficina/horarios-funcionamento` | #29 | Os 7 dias (0 = domingo), cada um com suas faixas "HH:MM" ordenadas; o intervalo é o espaço entre faixas e dia sem faixa é fechado. Dono e mecânico. |
| ✅ | MVP | `PUT /oficina/horarios-funcionamento` | #29 | Só o dono. Corpo `{ dias: [{ diaSemana, faixas: [{ abertura, fechamento }] }] }` com os 7 dias e até 3 faixas por dia, sem sobrepor nem encostar. Substitui a semana inteira de uma vez (apaga e regrava numa transação). |
| ✅ | MVP | `GET /oficina/bloqueios` | #32 | Feriados, folgas e horários sem atendimento. Sem `?todos`, só os atuais e futuros; com `?todos=true`, também os passados. Dono e mecânico. |
| ✅ | MVP | `POST /oficina/bloqueios` | #32 | Só o dono. Corpo `{ dataInicio, horarioInicio?, dataFim?, horarioFim?, motivo? }` na data e hora da oficina; sem horários, o dia inteiro. Fim exclusivo; bloqueios podem se sobrepor. |
| ✅ | MVP | `DELETE /oficina/bloqueios/:id` | #32 | Só o dono. Exclui de verdade (não há edição: apaga e cria de novo). |
| 🔲 | V2 | `POST /oficina/logo` | #54 | Upload da logo para o storage (usada no PDF do orçamento). |

## 4. Conexão com o WhatsApp

| | Fase | Endpoint | Issue | Resumo |
|---|---|---|---|---|
| 🔲 | MVP | `POST /oficina/whatsapp/conectar` | #35 | Embedded Signup: troca o código pelo token, registra o número e inscreve o app nos webhooks. |
| 🔲 | MVP | `GET /oficina/whatsapp/status` | #35, #37 | Conexão e nota de qualidade do número. |

## 5. Usuários da oficina (só o dono)

| | Fase | Endpoint | Issue | Resumo |
|---|---|---|---|---|
| 🔲 | V2 | `GET \| POST \| PATCH \| DELETE /usuarios` | #40 | O dono gerencia os mecânicos (DELETE desativa). |

## 6. Serviços

| | Fase | Endpoint | Issue | Resumo |
|---|---|---|---|---|
| ✅ | MVP | `GET /servicos-padrao` | #24 | Catálogo padrão dos nichos da oficina (ou todos). |
| ✅ | MVP | `GET /servicos` | #25 | Serviços da oficina, com filtro por ativo. |
| ✅ | MVP | `POST /servicos` | #24, #26, #27 | Ativa do catálogo ou cria serviço próprio. |
| ✅ | MVP | `PATCH /servicos/:id` | #25, #26 | Altera, desativa e reativa um serviço. |
| 🔲 | V2 | `POST /servicos/:id/sugerir-descricao` | #49 | O LLM sugere a descrição; o dono revisa e salva pelo PATCH. |

## 7. Estoque de pneus

| | Fase | Endpoint | Issue | Resumo |
|---|---|---|---|---|
| ✅ | MVP | `GET /pneus?largura=&perfil=&aro=` | #28 | Pneus do estoque, com busca exata por largura, perfil e aro (combináveis). |
| ✅ | MVP | `POST /pneus` | #28 | Cadastra um pneu (medida, marca, preço por unidade e quantidade). |
| ✅ | MVP | `PATCH /pneus/:id` | #28 | Altera preço, quantidade, medida ou marca. |
| ✅ | MVP | `DELETE /pneus/:id` | #28 | Exclui o pneu do estoque. |

## 8. Clientes e veículos

| | Fase | Endpoint | Issue | Resumo |
|---|---|---|---|---|
| ✅ | MVP | `GET /clientes/:id` | #3, #33 | Detalhe do cliente com os veículos (o histórico completo entra na V2). |
| 🔲 | MVP | `GET /clientes?busca=` | #33 | Busca por nome ou telefone, paginada. |
| 🔲 | MVP | `PATCH /clientes/:id` | #33 | Corrige o nome. |
| 🔲 | MVP | `POST /clientes/:id/veiculos` | #33 | Adiciona veículo. |
| 🔲 | MVP | `PATCH /veiculos/:id` | #33 | Edita veículo. |
| 🔲 | V2 | `POST /clientes/:id/anonimizar` | #39 | Pedido de exclusão (LGPD): limpa os dados pessoais. |

## 9. Agenda

| | Fase | Endpoint | Issue | Resumo |
|---|---|---|---|---|
| ✅ | MVP | `GET /agenda/horarios-disponiveis?servicoId=&data=&dataFim=` | #13, #31 | Dono e mecânico. Horários livres do serviço em cada dia de `data` a `dataFim` (no máximo 14 dias, de hoje até hoje + 30): grade de 30 min nas faixas de funcionamento menos os bloqueios, duração do serviço (60 min se não tiver), antecedência de 60 min, o serviço cabe inteiro na faixa e cabe na capacidade. Mesma regra que a criação do agendamento revalida. Feito na parte 1 de #31/#13. |
| ✅ | MVP | `GET /agendamentos?data=&dataFim=&status=` | #31 | Dono e mecânico. Os que começam de `data` a `dataFim` (dias no fuso da oficina; sem `data`, hoje; no máximo 31 dias; passado vale), de todos os status ou só os de `?status` (repetido ou separado por vírgula), ordenados pelo início. Cada item: id, inicio, fim, data e horario (no fuso), status, origem, descricaoProblema, cliente { id, nome, telefoneWhatsapp }, servico { id, nome } ou null, veiculoId, criadoEm, atualizadoEm. |
| ✅ | MVP | `GET /agendamentos/:id` | #31 | Dono e mecânico. O mesmo formato da lista (anexos e orçamento ficam para quando existirem). |
| ✅ | MVP | `POST /agendamentos` | #31 | Só o dono. `{ clienteId \| cliente: { telefoneWhatsapp, nome }, servicoId, data, horario, descricaoProblema?, veiculoId?, encaixe? }`. Cliente novo pelo telefone (só dígitos, com DDI; telefone já cadastrado usa o cliente existente). Mesmas regras do bot com a agenda travada, sem a antecedência mínima (mas não no passado); `encaixe` ignora as vagas. 409 com o motivo. |
| ✅ | MVP | `PATCH /agendamentos/:id` | #31 | Só o dono. Remarca ou corrige data, horário, serviço (recalcula o fim), descrição e veículo; revalida sem contar o próprio; só agendamento que ocupa vaga. |
| ✅ | MVP | `PATCH /agendamentos/:id/status` | #31, #58 | Só o dono. `{ status }` pelas transições permitidas (409 nas outras; o mesmo status responde 200 sem mudar). Avisar o cliente fica para a V2 (#58). |

## 10. Orçamento

| | Fase | Endpoint | Issue | Resumo |
|---|---|---|---|---|
| 🔲 | V2 | `PUT /agendamentos/:id/orcamento` | #51 | Cria ou edita o rascunho (valor e descrição). |
| 🔲 | V2 | `POST /agendamentos/:id/orcamento/enviar` | #43, #52 | Gera o PDF e envia pelo WhatsApp. |
| 🔲 | V2 | `GET /agendamentos/:id/orcamento/pdf` | #53 | O dono visualiza o PDF. |

## 11. Conversas

| | Fase | Endpoint | Issue | Resumo |
|---|---|---|---|---|
| 🔲 | MVP | `GET /conversas?situacao=` | #21 | Lista, com "aguardando humano" no topo. |
| 🔲 | MVP | `GET /conversas/:id/mensagens` | #21 | Histórico paginado. |
| 🔲 | MVP | `POST /conversas/:id/assumir` | #16, #22 | Humano assume; bot pausa nessa conversa. |
| 🔲 | MVP | `POST /conversas/:id/devolver-ao-bot` | #22 | Devolve a conversa ao bot. |
| 🔲 | MVP | `POST /conversas/:id/mensagens` | #23 | O dono responde pelo painel (fora da janela de 24h, erro). |

## 12. Painel, relatórios e tempo real

| | Fase | Endpoint | Issue | Resumo |
|---|---|---|---|---|
| 🔲 | MVP | `GET /painel/hoje` | #19, #20 | Agendamentos do dia e pendências. |
| 🔲 | V2 | `GET /relatorios/resumo?periodo=` | #60, #61 | Métricas do período. |
| 🔲 | V2 | `GET /eventos` (SSE ou WebSocket) | #48 | Avisa o painel de novidades. No MVP, polling resolve. |

## 13. Super admin (prefixo /admin, só perfil super_admin)

| | Fase | Endpoint | Issue | Resumo |
|---|---|---|---|---|
| 🔲 | MVP | `/admin/oficinas` | #36 | Cadastro, ativação e desativação de oficinas. |
| 🔲 | MVP | `/admin/erros` | #38 | Falhas de envio e de processamento. |
| 🔲 | V2 | `/admin/oficinas/:id/custos` | #63 | Mensagens por categoria e custo estimado. |
| 🔲 | V2 | `/admin/servicos-padrao` | #65 | Manutenção do catálogo por nicho. |

## Ferramenta de desenvolvimento: simulador do WhatsApp (`apps/simulador`)

**Não faz parte da API do produto** (não aparece no `/docs`). Servidor separado (`pnpm simulador:dev`, porta `SIMULADOR_PORTA`, padrão 3100), só em `127.0.0.1`, que faz o papel da Meta enquanto o acesso à Cloud API está pendente. Detalhes em `docs/arquitetura.md` ("Simulador do WhatsApp"). ✅ #78

| Endpoint | O que faz |
|---|---|
| `POST /v23.0/:phoneNumberId/messages` | Imita o envio da Cloud API: confere o Bearer `WHATSAPP_TOKEN_ACESSO`, valida o corpo (text e interactive button/list) e responde `{ messaging_product, contacts, messages: [{ id: "wamid.simulador-…" }] }`. Depois manda ao webhook os status sent, delivered e read. |
| `POST /simulador/mensagens` | A página manda uma mensagem do "cliente" (texto, resposta de botão ou de lista); o servidor monta o payload da Meta, assina e posta no webhook da API. |
| `GET /simulador/eventos` | Server-Sent Events com o estado da conversa, para a página. |
| `PATCH /simulador/opcoes` | Liga ou desliga os status de entrega automáticos. |
| `POST /simulador/limpar` | Limpa a conversa (memória). |
| `GET /`, `/app.js`, `/estilo.css` | A página de chat. |
