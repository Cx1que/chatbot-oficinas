# Endpoints da API

Endpoints do back-end consumidos pelo painel (e o webhook, chamado pela Meta).

- O `oficina_id` vem sempre do token de login, nunca da URL ou do corpo.
- Rotas de oficina: 401 sem login, 403 se o perfil não pode usar a rota (o super_admin ainda não acessa rotas de oficina), 404 para recurso inexistente, de outra oficina ou com id que não é UUID. Regras e checklist: seção "Isolamento por oficina" em `docs/arquitetura.md`.
- O bot (worker) **não** chama esses endpoints por HTTP: usa as mesmas funções da camada de serviço (`packages/core`), para a regra de negócio ficar num lugar só.

## 1. Webhook do WhatsApp (público, chamado pela Meta)

| Fase | Endpoint | O que faz |
|---|---|---|
| MVP | `GET /webhooks/whatsapp` | Verificação inicial: confere o token e devolve o hub.challenge. |
| MVP | `POST /webhooks/whatsapp` | Recebe mensagens e status. Valida a assinatura (X-Hub-Signature-256), enfileira no Redis e responde 200 na hora. |

## 2. Autenticação

| Fase | Endpoint | O que faz |
|---|---|---|
| MVP | `POST /auth/login` | Corpo `{ email, senha }`. Sucesso: 200 com os dados públicos do usuário e os cookies `token_acesso` e `token_renovacao`. Qualquer falha: 401 "E-mail ou senha inválidos". ✅ #7 |
| MVP | `POST /auth/refresh` | Lê o cookie `token_renovacao`, revoga-o e emite novos cookies (rotação); responde 200 com os dados públicos. Token reusado revoga todas as sessões do usuário. Falha: 401 e limpa os cookies. ✅ #7 |
| MVP | `POST /auth/logout` | Revoga a sessão do cookie de renovação (se houver), limpa os cookies, 204. Idempotente. ✅ #7 |
| MVP | `POST /auth/esqueci-senha` | Inicia a recuperação de senha. (#8) |
| MVP | `POST /auth/redefinir-senha` | Grava a nova senha. (#8) |
| MVP | `GET /auth/me` | Exige o cookie `token_acesso`. Dados do usuário logado e da oficina, relidos do banco; 401 se o usuário ou a oficina ficaram inativos. O front monta o menu conforme o perfil. ✅ #7 |

Dados públicos do usuário: `{ id, nome, email, perfil, oficina: { id, nome } | null }`. Detalhes (cookies, validades, rotação): seção "Autenticação do painel" em `docs/arquitetura.md`.

## 3. Oficina e configurações

| Fase | Endpoint | O que faz |
|---|---|---|
| MVP | `GET /oficina` | Dados da oficina do usuário (dono e mecânico): id, nome, nichos (lista), endereco, formasPagamento, capacidadeAtendimentosSimultaneos, botAtivo. Sem os campos do WhatsApp. ✅ #3 |
| MVP | `PATCH /oficina` | Edita nome, nichos, endereço e formas de pagamento (só dono). Campo ausente não muda; `null` apaga endereço ou formas de pagamento. `nichos`: 1 ou mais de `mecanica` e `borracharia`, sem repetição. Campo fora desses quatro, nome vazio ou nichos inválidos: 400. Responde os dados atualizados. ✅ #3 #24 |
| MVP | `PATCH /oficina/bot` | Pausa ou reativa o bot. |
| MVP | `GET /oficina/horarios-funcionamento` | Horários da semana. |
| MVP | `PUT /oficina/horarios-funcionamento` | Substitui a semana inteira de uma vez (apaga e regrava numa transação). |
| MVP | `GET \| POST \| DELETE /oficina/bloqueios` | Feriados e folgas. |
| V2 | `POST /oficina/logo` | Upload da logo para o storage; salva a URL (usada no PDF do orçamento). |

## 4. Conexão com o WhatsApp

| Fase | Endpoint | O que faz |
|---|---|---|
| MVP | `POST /oficina/whatsapp/conectar` | Recebe o código do Embedded Signup; troca pelo token, registra o número, inscreve o app nos webhooks e salva os IDs. |
| MVP | `GET /oficina/whatsapp/status` | Mostra se está conectado e a nota de qualidade do número (verde/amarela/vermelha). |

## 5. Usuários da oficina (só o dono)

| Fase | Endpoint | O que faz |
|---|---|---|
| V2 | `GET \| POST \| PATCH \| DELETE /usuarios` | O dono gerencia os mecânicos. No DELETE, desativar em vez de apagar. |

## 6. Serviços

| Fase | Endpoint | O que faz |
|---|---|---|
| MVP | `GET /servicos-padrao` | Dono e mecânico. Catálogo padrão dos nichos da oficina; com `?todos=true`, o catálogo inteiro. Cada item: id, nicho, nome, descricao, tipoPrecoSugerido, duracaoEstimadaMinutosSugerida e servicoIdDaOficina (null se ainda não foi ativado). Ordenado por nicho e nome. ✅ #24 |
| MVP | `GET /servicos` | Dono e mecânico. Serviços da oficina, com `?ativo=true\|false` opcional, ordenados por nome. Cada item: id, nome, descricao, tipoPreco, precoCentavos, duracaoEstimadaMinutos, ativo, servicoPadraoId. ✅ #25 |
| MVP | `POST /servicos` | Só dono. Com `servicoPadraoId`: ativa do catálogo, copiando nome, descrição, tipo e duração; os campos enviados substituem os do modelo. Sem ele: serviço próprio (`nome` e `tipoPreco` obrigatórios). Responde 201. Modelo inexistente ou regra violada: 400; nome repetido na oficina ou modelo já ativado: 409. `oficinaId` e `ativo` não são aceitos. ✅ #24 #26 #27 |
| MVP | `PATCH /servicos/:id` | Só dono. Altera nome, descricao, tipoPreco, precoCentavos, duracaoEstimadaMinutos e ativo; campo ausente não muda. Mudar para `sob_avaliacao` apaga o preço; `fixo` e `a_partir_de` exigem preço. Outra oficina, inexistente ou id inválido: 404; nome repetido: 409. ✅ #25 #26 |

Regras dos serviços: nome de 1 a 24 caracteres e descrição até 72 (limites da lista do WhatsApp, emoji conta como um); `fixo` e `a_partir_de` exigem `precoCentavos` (inteiro ≥ 0, em centavos); `sob_avaliacao` não aceita preço; duração de 5 a 1440 minutos ou nula. Desativar não apaga.
| V2 | `POST /servicos/:id/sugerir-descricao` | O LLM devolve uma sugestão. Não salva: o dono revisa e salva pelo PATCH. |

## 7. Estoque de pneus

| Fase | Endpoint | O que faz |
|---|---|---|
| MVP | `GET /pneus?largura=&perfil=&aro=` | Busca por medida. |
| MVP | `POST \| PATCH \| DELETE /pneus/:id` | Cadastro e ajuste de preço e quantidade. |

## 8. Clientes e veículos

| Fase | Endpoint | O que faz |
|---|---|---|
| MVP | `GET /clientes?busca=` | Busca por nome ou telefone, paginada. |
| MVP | `GET /clientes/:id` | Detalhe com veículos (dono e mecânico): id, nome, telefoneWhatsapp, criadoEm e veiculos (id, modelo, ano, placa). Anonimizado: nome, telefone e placa nulos. Outra oficina, inexistente ou id inválido: 404. O histórico completo entra na V2. ✅ #3 |
| MVP | `PATCH /clientes/:id` | Corrige o nome. |
| MVP | `POST /clientes/:id/veiculos` | Adiciona veículo. |
| MVP | `PATCH /veiculos/:id` | Edita veículo. |
| V2 | `POST /clientes/:id/anonimizar` | Pedido de exclusão (LGPD): limpa os dados pessoais e preenche anonimizado_em. |

## 9. Agenda

| Fase | Endpoint | O que faz |
|---|---|---|
| MVP | `GET /agenda/horarios-disponiveis?data=&servicoId=` | Calcula os horários livres (funcionamento, bloqueios, capacidade, duração, agendamentos). Mesma função usada pelo bot. |
| MVP | `GET /agendamentos?inicio=&fim=&status=` | Lista para as visões de dia e semana. |
| MVP | `GET /agendamentos/:id` | O card completo (cliente, veículo, anexos, orçamento). |
| MVP | `POST /agendamentos` | O dono cria pelo painel; revalida a disponibilidade antes de gravar. |
| MVP | `PATCH /agendamentos/:id` | Remarcar ou editar a descrição. |
| MVP | `PATCH /agendamentos/:id/status` | Muda o status. Na V2, também dispara a mensagem ao cliente (ex.: "pronto"). |

## 10. Orçamento

| Fase | Endpoint | O que faz |
|---|---|---|
| V2 | `PUT /agendamentos/:id/orcamento` | Cria ou edita o rascunho (valor e descrição). Bloqueia a edição depois de enviado. |
| V2 | `POST /agendamentos/:id/orcamento/enviar` | Gera o PDF com a logo, salva no storage e envia pelo WhatsApp (interativa ou template, conforme a janela de 24h). |
| V2 | `GET /agendamentos/:id/orcamento/pdf` | O dono visualiza o PDF. Aprovação/recusa do cliente chega pelo webhook. |

## 11. Conversas

| Fase | Endpoint | O que faz |
|---|---|---|
| MVP | `GET /conversas?situacao=` | Lista, com "aguardando humano" no topo. |
| MVP | `GET /conversas/:id/mensagens` | Histórico paginado (mais recentes primeiro). |
| MVP | `POST /conversas/:id/assumir` | Humano assume; bot pausa nessa conversa. |
| MVP | `POST /conversas/:id/devolver-ao-bot` | Devolve a conversa ao bot. |
| MVP | `POST /conversas/:id/mensagens` | O dono responde pelo painel. Com a janela de 24h fechada, retorna erro (só template). |

## 12. Painel, relatórios e tempo real

| Fase | Endpoint | O que faz |
|---|---|---|
| MVP | `GET /painel/hoje` | Endpoint agregado: agendamentos do dia, conversas pendentes, orçamentos a preencher. |
| V2 | `GET /relatorios/resumo?periodo=` | Métricas do período. |
| V2 | `GET /eventos (SSE) ou WebSocket` | Avisa o painel de mensagem nova, agendamento do bot ou orçamento respondido. No MVP, polling resolve. |

## 13. Super admin (prefixo /admin, só perfil super_admin)

| Fase | Endpoint | O que faz |
|---|---|---|
| MVP | `/admin/oficinas` | Cadastro, ativação e desativação de oficinas. |
| MVP | `/admin/erros` | Falhas de envio e de processamento. |
| V2 | `/admin/oficinas/:id/custos` | Mensagens por categoria e custo estimado. |
| V2 | `/admin/servicos-padrao` | Manutenção do catálogo por nicho. |

## Ferramenta de desenvolvimento: simulador do WhatsApp (`apps/simulador`)

**Não faz parte da API do produto.** Servidor separado (`pnpm simulador:dev`, porta `SIMULADOR_PORTA`, padrão 3100), só em `127.0.0.1`, que faz o papel da Meta enquanto o acesso à Cloud API está pendente. Detalhes em `docs/arquitetura.md` ("Simulador do WhatsApp"). ✅ #78

| Endpoint | O que faz |
|---|---|
| `POST /v23.0/:phoneNumberId/messages` | Imita o envio da Cloud API: confere o Bearer `WHATSAPP_TOKEN_ACESSO`, valida o corpo (text e interactive button/list) e responde `{ messaging_product, contacts, messages: [{ id: "wamid.simulador-…" }] }`. Depois manda ao webhook os status sent, delivered e read. |
| `POST /simulador/mensagens` | A página manda uma mensagem do "cliente" (texto, resposta de botão ou de lista); o servidor monta o payload da Meta, assina e posta no webhook da API. |
| `GET /simulador/eventos` | Server-Sent Events com o estado da conversa, para a página. |
| `PATCH /simulador/opcoes` | Liga ou desliga os status de entrega automáticos. |
| `POST /simulador/limpar` | Limpa a conversa (memória). |
| `GET /`, `/app.js`, `/estilo.css` | A página de chat. |
