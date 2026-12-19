# OficinaBot

Chatbot de WhatsApp para mecânicas e pequenas borracharias de bairro: responde dúvidas dos clientes, informa preços e estoque de pneus, agenda horários e envia orçamentos. Vem com um painel web para o dono da oficina acompanhar e assumir as conversas.

Produto vendido por mensalidade para várias oficinas (multi-tenant). Site institucional em outro repositório: `Cx1que/chatbot-oficinas-portifolio`.

## Regras de trabalho neste repositório

- **Altere somente o que foi pedido.** Melhorias percebidas devem ser apontadas em texto e só aplicadas depois de validadas.
- **Nomes de variáveis descritivos** e condizentes com o contexto. Nada de nomes vagos ou de uma letra só (`p`, `b`, `acc`, `x`).
- Código e nomes de domínio em **português** (ex.: `oficina`, `agendamento`, `calcularHorariosDisponiveis`).
- Mudanças vão em branch com PR; não comitar direto no `main`.
- **Migração já aplicada em algum banco nunca é editada nem renomeada.** Para mudar o banco, crie uma migração nova (`pnpm banco:nova-migracao <nome>`).
- **Comportamento que varia de uma oficina para outra vira configuração da oficina**, com um padrão sensato e alterada pelo dono (ex.: `avisoForaDoHorarioAtivo`). Nunca código ou ramificação por cliente. Só crie a configuração quando houver um pedido real.
- Ao tomar uma decisão nova de arquitetura ou produto, atualize este arquivo e `docs/arquitetura.md`.

## Stack

Node.js + TypeScript, PostgreSQL, Redis + BullMQ, storage S3 (SeaweedFS local; o MinIO não publica mais imagem Docker), React (PWA) no painel, monorepo com pnpm. Infra local via Docker Compose; o código roda direto na máquina.

Migrações do banco com **node-pg-migrate em arquivos `.sql`** (`packages/banco/migrations`); a migração inicial deixa de fora o que é V2 (`orcamento`).

- **API em Fastify.** Banco com o driver **`pg` e SQL escrito à mão** (sem ORM). Testes com **`node:test`** (`pnpm testar`).
- **Login do painel:** JWT de acesso (15 min) e token de renovação opaco (30 dias, só o SHA-256 no banco, com rotação e detecção de reuso), ambos em cookies httpOnly `SameSite=Strict`; senha com scrypt. Rotas protegidas usam `app.exigirUsuarioAutenticado` e leem `requisicao.usuarioAutenticado`. Usuários são criados com `pnpm usuario:criar`. Detalhes em `docs/arquitetura.md`.
- **Sem etapa de build:** o Node 24+ roda os `.ts` direto. Imports internos com extensão `.ts`; só sintaxe que apaga tipos (sem `enum`, `namespace` ou parameter properties). `pnpm verificar-tipos` roda o `tsc` só para checar.

## Arquitetura em uma página

- `POST /webhooks/whatsapp` valida a assinatura, **enfileira e responde 200 na hora**. O worker processa depois.
- **Idempotência:** `mensagem.whatsapp_message_id` é `UNIQUE`; webhook repetido não gera resposta duplicada.
- **Multi-tenant:** toda tabela de negócio tem `oficina_id`. No painel ele vem **do token**, nunca da URL ou do corpo. No bot vem do `phone_number_id` do webhook. Toda rota de negócio segue o checklist "Como escrever uma rota de negócio" em `docs/arquitetura.md` (`app.exigirAcessoDaOficina`, `obterOficinaIdDaRequisicao`, 404 para outra oficina, teste de isolamento).
- **Documentação da API (OpenAPI):** toda rota nova tem `summary`, `description`, `tags` e `response` (sucesso e erros), com os esquemas em `apps/api/src/esquemas`. Depois de mexer em rotas, rode `pnpm docs:api` e inclua o `docs/openapi.json` no commit (um teste confere). O esquema de resposta **filtra** a resposta: liste todos os campos. Página `/docs` com `API_DOCUMENTACAO=1`.
- **Validação sem conversão de tipos no corpo:** o JSON do corpo precisa vir com os tipos do esquema (`"35000"` num inteiro ou `null` num booleano → 400); a query string e a URL continuam convertendo texto (`?aro=14`). Detalhes em `docs/arquitetura.md`.
- **Assinatura das funções do core:** `(pool ou conexão do banco, oficinaId quando for dado de oficina, ...demais dados)`.
- **Camada de serviço compartilhada** (`packages/core`): a API e o bot chamam as mesmas funções. O bot nunca chama os endpoints por HTTP.
- **Lógica do bot** em `packages/core/src/bot/`: a função pura `responderMensagemDoBot` (mensagem + etapa da conversa + dados da oficina → resposta + nova etapa); o worker só carrega os dados (`carregarDadosParaOBot`), enfileira e grava a etapa. Um arquivo por fluxo (`fluxo-precos.ts`, `fluxo-pneus.ts`, `fluxo-informacoes.ts`, `fluxo-fora-do-horario.ts`, `fluxo-agendamento.ts`); saudações e palavras-chave em `entender-texto.ts`, sem LLM. Ids de opção (`menu:*`, `servico:*`...) valem em qualquer etapa. A ordem de decisão e as regras de cada fluxo estão em `docs/arquitetura.md`.
- **Canal de mensagens trocável:** o bot envia pela interface `CanalDeMensagens` (`packages/whatsapp`), com **um só adaptador HTTP no formato da Cloud API**; a URL (`WHATSAPP_API_URL`) aponta para o **simulador local** (`pnpm simulador:dev`) no desenvolvimento e para a Meta em produção. Envio pela fila `envio-whatsapp`, sem enviar fora da janela de 24h. Detalhes em `docs/arquitetura.md`.
- **Economia de mensagens:** debounce das mensagens picadas (job atrasado na fila `decisao-resposta`, `WORKER_ESPERA_PARA_AGRUPAR_MS`; só a mais nova responde pelo grupo: `apps/worker/src/agendar-decisao.ts` e `responder-mensagem.ts`, `bot/agrupar-mensagens.ts`), uma resposta completa por vez, botões e listas, ignorar "ok"/figurinhas/reações (`ehSoEncerramento` em `bot/entender-texto.ts` e `grupoSoTemEncerramentos`), limite de respostas do bot por conversa (`oficina.limite_respostas_bot_por_conversa`, padrão 30; `bot/limite-de-respostas.ts`), bot pausado quando um humano assume (`oficina.bot_ativo`, #34; por conversa na #16). Detalhes em "Mensagens picadas, encerramentos e limite" no `docs/arquitetura.md`.
- **Dinheiro em centavos** (`INTEGER`). Datas em `TIMESTAMPTZ`.
- **Fuso horário da oficina:** `oficina.fuso_horario` (IANA, só fusos do Brasil). O horário de funcionamento (`TIME`) é lido nesse fuso; a conversão entre data + "HH:MM" e instante passa só por `agenda/fuso-horario.ts` (`instanteNoFusoDaOficina` e `dataEHorarioNoFusoDaOficina`).
- **Horários disponíveis e agendamento:** regras puras em `agenda/horarios-disponiveis.ts` (`intervaloEstaDisponivel` é a única regra de "cabe na agenda": grade de 30 min, duração, antecedência, 30 dias, faixa efetiva e vagas pelo pico de ocupação); carga e gravação em `agenda/agendamentos.ts`. **Criar agendamento sempre revalida com a agenda travada** (`criarAgendamento`: `pg_advisory_xact_lock` por oficina e agenda relida na transação); a lista de horários não reserva nada. **Pelo bot (#13)**, o worker grava o "Confirmar" antes de chamar o bot (`confirmarAgendamentoDoBot`, ligado à mensagem do clique por `agendamento.mensagem_confirmacao_id` UNIQUE) e passa o resultado como dado; a repetição do job acha o mesmo agendamento. **Pelo painel (#31)**, `agenda/agendamentos-do-painel.ts` usa a mesma regra com opções (`motivoDaIndisponibilidade`: sem a antecedência do bot, nunca no passado; encaixe ignora só as vagas); remarcar revalida sem contar o próprio; status só pelas `TRANSICOES_DE_STATUS`.
- **LLM só na V2**, como fallback para texto livre e áudio, via tool calling. Preço, prazo e diagnóstico **nunca** vêm do LLM.
- **LGPD:** coletar só o necessário (telefone e nome já vêm do WhatsApp; serviço, modelo/ano do veículo, data e horário; placa e fotos opcionais). A oficina é controladora, o OficinaBot é operador.

Detalhes e justificativas: [`docs/arquitetura.md`](docs/arquitetura.md).

## Estrutura do repositório

```
apps/api  apps/worker  apps/painel  apps/simulador
packages/core  packages/banco  packages/whatsapp  packages/configuracao
docs/  docker-compose.yml  .env.example
```

O `apps/painel` (React PWA) ainda não foi iniciado.

## Situação atual

- **Prontos:** base (#1, #2, #3, #7), simulador e envio (#78), todos os cadastros (serviços #24–#27, pneus #28, horários #29, capacidade #30, bloqueios #32, configurações #34) e os fluxos do bot de menu (#10), preços (#11), pneus (#12), informações (#15) e fora do horário (#17). Melhorias já feitas: #69, #70, #80, #83, #89, #91, #97.
- **Próximo:** debounce e controle de mensagens (#18).
- **Ainda em "em construção" no bot:** "Falar com atendente" (#16).
- O acesso à WhatsApp Cloud API está pendente (restrição no perfil da Meta do Caíque; o portfólio de testes está no nome de Dandara Carvalho dos Santos). **O desenvolvimento começa sem a Meta, usando o simulador.**
- Ponto em aberto: o orçamento está no card de agendamento e também na seção de ordens de serviço (V2). Falta decidir se a OS existe separada ou se o card vira a própria OS.

## Ordem de desenvolvimento do MVP

As issues do GitHub seguem o checklist; a numeração **não** é a ordem de desenvolvimento.

1. ✅ Estrutura do monorepo, `docker-compose` e migração inicial do banco (#1)
2. ✅ Login (#7), multi-tenant (#3), webhook + fila + idempotência (#2)
3. ✅ Simulador de WhatsApp e envio de mensagens do bot (#78)
4. ✅ Cadastros: serviços (#24–#27), pneus (#28), horários, capacidade e bloqueios (#29, #30, #32), fuso horário (#89), configurações (#34)
5. Fluxos do bot: ✅ menu (#10), ✅ preços (#11), ✅ pneus (#12), ✅ recomeço, saudações e palavras-chave (#97), ✅ informações (#15), ✅ fora do horário (#17), debounce (#18), ✅ agendamento (#31, #13), coleta de dados (#14), clientes (#33)
6. Painel: atendimento humano (#16, #21–#23) e tela Hoje (#19–#20)
7. Admin, backups, monitoramento e LGPD (#36–#38, #4–#6), recuperação de senha (#8) e limite de tentativas de login (#74) antes da primeira oficina real
8. Quando a Meta liberar: adaptador da Cloud API e conexão do número (#35)

## Documentação

- [`docs/arquitetura.md`](docs/arquitetura.md): decisões técnicas e justificativas
- [`docs/checklist.md`](docs/checklist.md): funcionalidades MVP/V2 com o número de cada issue
- [`docs/endpoints.md`](docs/endpoints.md): endpoints da API, o que cada um faz e a fase
- [`docs/banco.md`](docs/banco.md) e [`docs/banco/modelo_inicial_banco.sql`](docs/banco/modelo_inicial_banco.sql): modelo do banco
- [`docs/planejamento-mvp-v2.pdf`](docs/planejamento-mvp-v2.pdf): versão em PDF do planejamento
