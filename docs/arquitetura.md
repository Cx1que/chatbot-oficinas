# Arquitetura e decisões técnicas

Registro das decisões tomadas no planejamento do OficinaBot. Quando uma decisão mudar, atualize este arquivo e o `CLAUDE.md`.

## Visão geral

O produto tem três partes:

1. **Bot no WhatsApp** (lado do cliente final): tira dúvidas, informa preços e estoque de pneus, agenda horários e avisa quando o carro fica pronto.
2. **Painel do dono da oficina** (web/PWA, pensado para celular): agenda, conversas, serviços, pneus, clientes e configurações.
3. **Painel super admin** (dono do produto): oficinas clientes, status dos números, erros e custos.

O cliente final (motorista) **não tem login**: a "tela" dele é o próprio WhatsApp.

## Stack

- **Back-end:** Node.js + TypeScript com **Fastify**. A carga é quase toda de I/O (webhook, banco, API da Meta, LLM), o que favorece o modelo assíncrono do Node. Fastify em vez de NestJS: a regra de negócio fica em `packages/core`, então a API é fina e não precisa da estrutura de módulos do Nest; e o Fastify facilita ler o corpo bruto para validar a assinatura da Meta.
- **TypeScript sem build:** o Node (24+) roda os `.ts` direto (remoção de tipos). Os pacotes do workspace exportam `src/index.ts`, os imports internos usam a extensão `.ts`, e o código fica restrito à sintaxe que só apaga tipos (`erasableSyntaxOnly`: sem `enum`, `namespace` ou parameter properties). O `tsc` só checa tipos (`pnpm verificar-tipos`).
- **Acesso ao banco:** driver `pg` com **SQL escrito à mão**, sem ORM nem query builder, no mesmo espírito das migrações. `packages/banco` fornece o pool e `executarEmTransacao`; as consultas ficam nas funções de `packages/core`.
- **Testes:** `node:test`, embutido no Node (`pnpm testar`). Os testes de integração usam o Postgres e o Redis do docker-compose e são pulados quando `DATABASE_URL`/`REDIS_URL` não existem.
- **Banco:** PostgreSQL. Os dados são relacionais (oficina → cliente → veículo → agendamento).
- **Migrações:** node-pg-migrate com arquivos `.sql` puros em `packages/banco/migrations` (seções `-- Up Migration` e `-- Down Migration`). SQL puro mantém o schema legível e igual ao `docs/banco/modelo_inicial_banco.sql`, sem prender o projeto a um ORM. A migração inicial cobre só o MVP: a tabela `orcamento` (V2) entra numa migração própria, depois de decidido se a OS é separada do card.
- **Migração aplicada não muda:** uma migração que já rodou em algum banco (de qualquer pessoa) nunca é editada nem renomeada; o node-pg-migrate guarda o nome de cada migração aplicada, e mudar o arquivo deixa os bancos diferentes entre si ou quebra o `banco:migrar`. Para mudar o banco, cria-se uma migração nova.
- **Fila, debounce e locks:** Redis + BullMQ.
- **Arquivos** (fotos, áudios, PDFs, logos): storage de objetos compatível com S3 (SeaweedFS no ambiente local). O banco guarda só a URL. O MinIO era a escolha original, mas deixou de publicar imagens Docker da versão comunitária; o SeaweedFS (Apache 2.0) entrou no lugar. Como o código fala só a API S3, trocar o storage não muda o código.
- **Painel:** React (PWA).
- **Monorepo:** pnpm workspaces.

## Estrutura do repositório

```
apps/
  api/        endpoints do painel + webhook
  worker/     consome a fila e roda o bot
  painel/     React (PWA)
  simulador/  chat local que imita o WhatsApp (enquanto não há acesso à Meta)
packages/
  core/       serviços e regras de negócio (ex.: calcularHorariosDisponiveis)
  banco/      migrações e acesso ao Postgres
  whatsapp/   canal de mensagens: interface + adaptadores (simulador, Cloud API)
  configuracao/  leitura das variáveis de ambiente, usada por todos os apps
                 (lerVariavelObrigatoria, lerInteiroOpcional); fica fora do core
                 porque é infraestrutura, não regra de negócio
docs/
docker-compose.yml   postgres, redis, seaweedfs
.env.example
```

## Fluxo de uma mensagem

1. A Meta chama o webhook (`POST /webhooks/whatsapp`).
2. A API valida a assinatura (`X-Hub-Signature-256`), enfileira o evento no Redis e responde 200 na hora. A Meta exige resposta rápida e reenvia se demorar.
3. O worker processa a fila do webhook: ignora mensagens já processadas (idempotência pelo `whatsapp_message_id`, que é `UNIQUE` no banco), grava a mensagem e **agenda a decisão** da resposta para daqui a alguns segundos (fila `decisao-resposta`, #18). Não responde na hora.
4. A decisão, quando roda (detalhes em "Mensagens picadas, encerramentos e limite"):
   - se o cliente mandou outra mensagem nesse meio-tempo, espera por ela: **só a mais nova responde pelo grupo** de mensagens picadas, uma vez só;
   - não responde com o bot pausado (#34), lido na hora da decisão;
   - ignora grupos só de "ok", agradecimentos, figurinhas e reações;
   - não responde se a conversa estiver com um humano (#16, ainda por fazer);
   - respeita o limite de respostas do bot por conversa: a última avisa que alguém da oficina vai continuar e, depois dela, o bot fica em silêncio;
   - senão, chama a função pura do bot, enfileira a resposta na fila `envio-whatsapp` e marca o grupo como decidido.
5. Clique em botão ou lista → fluxo fixo no código, sem LLM. Texto livre ou áudio → LLM (V2).
6. A resposta sai como **uma** mensagem (texto completo, botões ou lista), porque cada mensagem enviada pode ser cobrada.

### Como o webhook e a idempotência funcionam (issue #2)

- **Corpo bruto:** só nas rotas do webhook o JSON chega como `Buffer`, porque o HMAC é calculado sobre os bytes exatos que a Meta enviou. As outras rotas usam o parser JSON padrão do Fastify.
- **Respostas do POST:** assinatura inválida → 401; JSON inválido → 400; falha ao enfileirar (Redis fora) → 500, e a Meta reenvia; enfileirou → 200. A API não processa nada além disso.
- **Fila:** BullMQ, fila `webhook-whatsapp`, um job por POST com o payload inteiro. 5 tentativas com espera exponencial. O BullMQ 6 recebe uma instância do `ioredis` já criada (em ESM ele não carrega o driver sozinho).
- **Idempotência no worker (`registrarMensagemRecebida`):** numa transação, trava por oficina + telefone (`pg_advisory_xact_lock`), confere se o `whatsapp_message_id` já existe e só então grava; o `INSERT ... ON CONFLICT DO NOTHING` na constraint `UNIQUE` é a última barreira. A trava também impede duas conversas abertas para o mesmo cliente. Geram reação (resposta do bot, notificação) o resultado `registrada` e o `duplicada` com `respostaPendente` (veja "Confiabilidade do envio").
- **Cliente e conversa:** o cliente é criado pelo `wa_id` na primeira mensagem (o nome do perfil só preenche nome vazio). Usa a conversa aberta (`encerrada_em` nulo) ou cria uma. A janela de 24h (`janela_atendimento_expira_em`) conta a partir da última mensagem do cliente e nunca recua.
- **Status de entrega:** sent/delivered/read/failed viram enviada/entregue/lida/falhou. O status só avança, seguindo a ordem do enum no banco, porque a Meta pode mandar fora de ordem.
- **Número sem oficina:** mensagem para um `phone_number_id` sem oficina ativa é descartada com aviso no log.

## Camada de serviço compartilhada

As regras de negócio ficam em `packages/core`, em funções que não sabem nada de HTTP nem de WhatsApp. Exemplo: `calcularHorariosDisponiveis(oficinaId, data, servicoId)`.

- O **endpoint** autentica, tira o `oficinaId` do token, valida os parâmetros, chama o serviço e devolve JSON.
- O **bot** descobre o `oficinaId` pelo `phone_number_id` do webhook, chama o mesmo serviço e transforma o resultado em botões ou lista.

O bot nunca chama os endpoints da API por HTTP.

## Autenticação do painel (issue #7)

Login por e-mail e senha, com dois tokens em cookies. Regras em `packages/core/src/autenticacao`; a API (`apps/api/src/rotas/autenticacao.ts`) só chama o core.

- **Token de acesso:** JWT HS256, válido por 15 minutos, assinado com `JWT_SEGREDO`. Conteúdo: `sub` (id do usuário), `oficinaId` (nulo para super_admin) e `perfil`. Validação só aceita HS256 (bloqueia `alg: none` e troca de algoritmo). Não dá para revogar um JWT, por isso a validade é curta.
- **Token de renovação:** 32 bytes aleatórios (`randomBytes`), válido por 30 dias. O banco guarda **só o SHA-256** em `sessao_usuario.token_renovacao_hash`; o valor puro existe só no cookie. SHA-256 basta (sem scrypt) porque o token é longo e aleatório: não há o que adivinhar.
  - **Rotação:** cada `POST /auth/refresh` revoga a sessão usada e cria outra, com novos 30 dias (janela deslizante: quem usa o painel ao menos uma vez a cada 30 dias não precisa logar de novo).
  - **Detecção de reuso:** se chega um token já revogado, alguém está usando um token antigo (copiado ou roubado). Todas as sessões ativas do usuário são revogadas e a resposta é 401. A leitura da sessão usa `SELECT ... FOR UPDATE`: duas renovações simultâneas com o mesmo token são serializadas, e a segunda conta como reuso.
  - A renovação também confere se o usuário e a oficina continuam ativos; se não, revoga a sessão.
- **Senha:** scrypt do `node:crypto` (N=2^15, r=8, p=1, salt de 16 bytes, hash de 64 bytes), comparada com `timingSafeEqual`. Formato em `usuario.senha_hash`: `scrypt$N$r$p$saltBase64$hashBase64`. Os parâmetros ficam junto do hash: dá para endurecê-los depois sem invalidar as senhas antigas.
- **Login sem vazar informação:** toda falha (e-mail inexistente, senha errada, usuário inativo, oficina inativa para dono/mecânico) responde 401 com a mesma mensagem, "E-mail ou senha inválidos". A senha é sempre conferida, inclusive contra um hash fictício quando o e-mail não existe, calculado na subida da API: o tempo de resposta é o mesmo nos dois casos. O e-mail é normalizado (trim + minúsculas) no login e no cadastro.
- **Cookies:** `token_acesso` (path `/`, 15 min) e `token_renovacao` (path `/auth`, 30 dias: só chega ao refresh e ao logout). Os dois `httpOnly` e `SameSite=Strict`. `Secure` controlado por `COOKIE_SEGURO` (0 no desenvolvimento local, 1 em produção). As rotas leem o token **só do cookie**; o cabeçalho `Authorization` não é aceito.
- **`exigirUsuarioAutenticado`:** preHandler do Fastify (`app.exigirUsuarioAutenticado`) que valida o token de acesso e preenche `requisicao.usuarioAutenticado` com `{ usuarioId, oficinaId, perfil }`. É a base do isolamento por oficina (#3): as rotas de negócio vão tirar o `oficinaId` daqui.
- **`GET /auth/me`** relê o usuário do banco: se ele ou a oficina foram desativados, responde 401 mesmo com o JWT ainda válido. As outras rotas que usarem só o token passam a enxergar a desativação em até 15 minutos (quando o token expira e a renovação é recusada).
- **Logs:** senha, tokens e hashes nunca são registrados. O reuso de token gera um aviso no log, sem o token.
- **`sessao_usuario` não tem `oficina_id`:** a sessão pertence ao usuário (o super_admin nem tem oficina), não é dado de negócio da oficina.
- **Cadastro de usuários:** enquanto não há tela, pelo terminal: `pnpm usuario:criar --nome "..." --email ... --perfil dono --oficina-id <uuid>`. A senha é pedida sem aparecer na tela (mínimo de 10 caracteres) e confirmada; nunca por argumento. A lógica (`criarUsuario`, `validarDadosDoNovoUsuario`) está no core, para o painel admin reaproveitar.

## Isolamento por oficina (multi-tenant) (issue #3)

Cada oficina só enxerga e altera os próprios dados. No bot, a oficina vem do `phone_number_id` do webhook (#2). No painel, valem estas regras:

1. **O `oficina_id` vem sempre do login** (`requisicao.usuarioAutenticado`). Nunca da URL, da query string ou do corpo.
2. **Assinatura das funções do core: `(pool ou conexão do banco, oficinaId, ...demais dados)`.** O acesso ao banco vem primeiro em toda função; o `oficinaId` vem em segundo em toda função que lê ou grava dado de oficina, e ela filtra por ele no SQL (`WHERE oficina_id = $1`), inclusive em `UPDATE` e `DELETE`. Assim o filtro existe mesmo se a função for chamada de outro lugar (bot, script, painel admin).
3. **Recurso de outra oficina responde 404**, com o mesmo corpo de um recurso inexistente. Nunca 403 nesse caso: não revela que o id existe.
4. **Id na URL que não é UUID responde 404.** O core confere o formato (`ehUuid`) antes de consultar, para não virar erro 500 do Postgres.
5. **Códigos:** 401 sem login válido; 403 quando o perfil não tem permissão para a rota; 404 para recurso inexistente ou de outra oficina.

**Mecanismo na API** (`apps/api/src/autenticacao/acesso-da-oficina.ts`):

- `app.exigirAcessoDaOficina(perfisPermitidos)`: preHandler que reaproveita `exigirUsuarioAutenticado` (401) e responde 403 se o perfil não está na lista ou se o usuário não tem oficina. O super_admin não acessa rotas de oficina por enquanto; o acesso dele a uma oficina específica virá com o painel admin.
- `obterOficinaIdDaRequisicao(requisicao)`: devolve a oficina já conferida, como `string`. Se a rota esquecer o preHandler, lança erro (500): falha fechada, nunca consulta sem oficina.
- **Corpo com campo não permitido responde 400.** A app desliga o `removeAdditional` do ajv: com o padrão do Fastify, `additionalProperties: false` apagaria o campo em silêncio (um `oficinaId` no corpo passaria com 200, só ignorado).
- Respostas: `{ "mensagem": "Não encontrado" }` (404) e `{ "mensagem": "Sem permissão" }` (403).

**Como escrever uma rota de negócio:**

- [ ] `preHandler: app.exigirAcessoDaOficina([...perfis])` com os perfis que podem usar a rota.
- [ ] `const oficinaId = obterOficinaIdDaRequisicao(requisicao)`: nenhum outro lugar fornece a oficina.
- [ ] Função no core com a assinatura `(pool, oficinaId, ...)` e `oficina_id = $1` em todo `SELECT`, `UPDATE` e `DELETE` (e no `INSERT`, gravando a oficina do login).
- [ ] Id da URL conferido com `ehUuid`; não encontrado ou de outra oficina → `null` no core → 404 na rota.
- [ ] Esquema do corpo com `additionalProperties: false`.
- [ ] Teste de isolamento com o helper `apps/api/src/testes/ambiente-de-teste.ts`: duas oficinas, o usuário da A pedindo o recurso da B recebe 404 com o mesmo corpo de um id inexistente, e o dado da B não muda.
- [ ] Esquema documentado em `apps/api/src/esquemas/<módulo>.ts`: `summary`, `description` (perfis, regras e o que cada erro significa), `tags`, `security: EXIGE_LOGIN`, `params`/`querystring` descritos, corpo com `description` e `examples` em cada campo, e `response` para o sucesso e cada erro possível (use `RESPOSTAS_DE_ERRO`).
- [ ] O esquema de resposta lista **todos** os campos que a rota devolve, com os tipos certos (inclusive `null`): ele filtra a resposta.
- [ ] `pnpm docs:api` e `docs/openapi.json` no mesmo commit (um teste confere).

## Documentação da API (OpenAPI, issue #83)

A documentação sai das próprias rotas do Fastify (`@fastify/swagger`, OpenAPI 3), então não fica desatualizada como um texto escrito à mão.

- **Onde fica:** os esquemas ficam em `apps/api/src/esquemas`, um arquivo por módulo, mais `comuns.ts` com o que se repete: o esquema de erro, as respostas de erro mais comuns, o parâmetro `:id` e a segurança por cookie. O registro do swagger fica em `apps/api/src/documentacao` e acontece **antes** das rotas: só as rotas registradas depois entram no documento.
- **Página interativa `/docs`** (`@fastify/swagger-ui`): só existe com `API_DOCUMENTACAO=1` no `.env`. Desligada (padrão e produção), `/docs` responde 404. Rotas agrupadas por módulo (tags), com campos, regras, exemplos e códigos de resposta; as que exigem login têm cadeado (cookie `token_acesso`).
- **Arquivo `docs/openapi.json`:** `pnpm docs:api` monta a aplicação sem abrir porta e sem banco nem Redis (dependências falsas) e grava o documento. Não depende do `.env` nem da máquina (sem `servers`), então sai igual em qualquer computador. Fica versionado para a mudança na API aparecer na revisão do PR; um teste falha se ele estiver desatualizado.
- **Cuidado: o esquema de resposta filtra.** No Fastify, campo que não está no esquema de resposta some sem aviso, e tipo errado pode converter o valor. Por isso cada esquema lista todos os campos, com `null` onde a rota devolve nulo. O esquema de erro aceita os dois formatos que existem: `{ mensagem }` (regras da aplicação) e `{ statusCode, code, error, message }` (validação e erros inesperados do Fastify), sem campos obrigatórios. Assim nenhum dos dois perde conteúdo.
- **Webhook:** o `POST /webhooks/whatsapp` não tem esquema de corpo, porque precisa dos bytes exatos para conferir a assinatura. O formato do corpo fica descrito na `description`.
- **Testes:** toda rota tem `summary`, `tags` e respostas; o `docs/openapi.json` está atualizado; `/docs` responde 404 desligado e a página ligado.

## Validação: sem conversão de tipos no corpo (issue #91)

**Decisão:** sem conversão de tipos no corpo das requisições; com conversão na query string, nos parâmetros da URL e nos headers.

- **O problema:** por padrão, o Fastify valida com o Ajv usando `coerceTypes`, que converte tipos antes de validar. No corpo, isso aceitava `"35000"` (texto) num campo inteiro e transformava `null` em `false` num campo booleano: `{ "ativo": null }` desativava um serviço.
- **Por que no corpo não:** o corpo é JSON e já traz os tipos. Sem conversão, a API aceita exatamente o contrato documentado no OpenAPI. As regras ficam iguais às do bot, que chama o core direto, sem essa conversão. E o erro do painel (ex.: preço mandado como texto) aparece cedo, com 400, em vez de passar convertido.
- **Por que na query e na URL sim:** ali tudo chega como texto (`?aro=14`, `?ativo=true`, `?todos=true`), e a conversão é o que permite declarar esses campos como inteiro ou booleano no esquema.
- **Como:** `apps/api/src/app.ts` passa ao Fastify um construtor de validadores (`schemaController.compilersFactory.buildValidator`) que usa o mesmo `@fastify/ajv-compiler` do Fastify, com as mesmas opções, e só desliga `coerceTypes` quando a parte validada é o corpo. O formato do erro de validação não muda (`{ statusCode, code: "FST_ERR_VALIDATION", error, message }`), e o webhook, sem esquema de corpo, também não.

## Configurações por oficina

Quando oficinas querem comportamentos diferentes, a diferença vira **configuração da oficina** (uma coluna em `oficina`, no `GET`/`PATCH /oficina`), com um **padrão sensato** para quem não mexe. O código é um só para todas as oficinas: nunca há ramificação ou versão por cliente. Cada configuração nova é mais uma coisa para o dono entender, então ela só entra quando uma oficina real pede. Exemplos: mensagens padrão (#34), pausa do bot (#34), aviso de fora do horário (#17) e limite de respostas do bot por conversa (#18).

## Catálogo de serviços (issues #24 a #27)

- **Nichos da oficina:** `oficina.nichos` é uma lista (mecânica, borracharia ou as duas). O dono altera pelo `PATCH /oficina`.
- **Catálogo padrão por nicho, como sugestão:** `servico_padrao` traz nome, descrição, tipo de preço e duração sugeridos, **nunca preço**. `GET /servicos-padrao` mostra os modelos dos nichos da oficina (ou todos, com `?todos=true`) e indica quais já foram ativados.
- **Ativar copia:** `POST /servicos` com `servicoPadraoId` cria um serviço da oficina com uma **cópia** dos dados do modelo (os campos enviados substituem os copiados). Depois disso, o serviço é da oficina: mudar o catálogo padrão não altera serviços já ativados. Cada modelo pode ser ativado uma vez por oficina; modelo de outro nicho é permitido. Serviço próprio é o mesmo `POST` sem `servicoPadraoId`.
- **Nome até 24 caracteres e descrição até 72:** o bot vai listar os serviços numa mensagem de lista do WhatsApp, cujo título de linha aceita 24 caracteres e a descrição, 72. Validar no cadastro evita que o bot quebre na hora de responder. Os limites vêm de `LIMITES_DO_WHATSAPP` (emoji conta como um caractere). O nome é único na oficina, sem diferenciar maiúsculas, porque o cliente escolhe o serviço pelo nome.
- **Tipo de preço:** `fixo` e `a_partir_de` exigem `precoCentavos` (inteiro ≥ 0); `sob_avaliacao` não tem preço (mandar preço junto responde 400). As regras valem sobre o **estado final**: na ativação, sobre o modelo mais os campos enviados; no `PATCH`, sobre o serviço atual mais as alterações. Mudar para `sob_avaliacao` apaga o preço; voltar para `fixo` exige preço no corpo se o serviço não tiver um.
- **Desativar não apaga:** agendamentos antigos continuam apontando para o serviço.
- **Perfis:** dono e mecânico consultam; só o dono cria e altera.

## Capacidade de atendimentos simultâneos (issue #30)

- **Uma capacidade única por oficina:** `oficina.capacidade_atendimentos_simultaneos` diz quantos carros a oficina atende ao mesmo tempo, um inteiro de 1 a 20. O dono altera pelo `PATCH /oficina`. O banco garante só o mínimo (CHECK ≥ 1); o máximo fica no core, para poder mudar sem migração.
- **Como entra na agenda (#31/#13):** um horário fica livre enquanto, em todo o intervalo dele, os agendamentos que ocupam vaga e estão acontecendo ao mesmo tempo forem menos que a capacidade (contagem do pico, veja "Horários disponíveis e criação de agendamento").
- **Diminuir não cancela:** reduzir a capacidade não mexe nos agendamentos já feitos; só impede novos nos horários que ficarem lotados.
- **Capacidade por recurso** (elevador, balanceadora, alinhadora) fica para a V2, se as oficinas precisarem.

## Fuso horário da oficina (issue #89)

- **Horário de funcionamento no fuso da oficina:** `horario_funcionamento` guarda `TIME` ("08:00"), sem fuso, e esse horário é interpretado no fuso da oficina (`oficina.fuso_horario`, IANA, padrão `America/Sao_Paulo`).
- **Instantes em `TIMESTAMPTZ`:** agendamentos e bloqueios são instantes reais, gravados com fuso.
- **Conversão só por `packages/core/src/agenda/fuso-horario.ts`:** `instanteNoFusoDaOficina(data, horario, fuso)` transforma "2026-12-14" + "08:00" no instante real, e `dataEHorarioNoFusoDaOficina(instante, fuso)` faz o inverso (data, horário e dia da semana). Nenhum outro código monta datas com deslocamento fixo (ex.: "-03:00") nem depende do fuso do servidor. As funções usam o `Intl` do Node, sem dependência nova.
- **Só fusos do Brasil:** a lista `FUSOS_HORARIOS_DO_BRASIL` (16 fusos IANA) fica no core. O dono escolhe pelo `PATCH /oficina`.
- **Horário de verão:** o Brasil não tem hoje, mas a base IANA guarda as regras e elas podem voltar. Hora que não existe (o relógio pula) avança o tamanho do pulo; hora que se repete (o relógio volta) é a primeira vez. É o critério "compatible" do Temporal.
- **Mudar o fuso não altera instantes já gravados:** um agendamento das 11:00 UTC continua nesse instante; o que muda é como o horário de funcionamento é lido dali em diante.

## Bloqueios da agenda (issue #32)

- **Entrada com horários opcionais:** o dono informa a data e a hora da oficina: `{ dataInicio, horarioInicio?, dataFim?, horarioFim?, motivo? }`. Sem `horarioInicio`, começa às 00:00; sem `dataFim`, termina no mesmo dia; sem `horarioFim`, vai até o fim do dia. Assim, um feriado é só `{ dataInicio }`, e "a partir das 15:00" é `{ dataInicio, horarioInicio }`. A conversão para instantes usa o fuso da oficina e as funções de `agenda/fuso-horario.ts`.
- **Fim exclusivo:** o bloqueio vale do início até antes do fim (um dia inteiro vai até 00:00 do dia seguinte). Na resposta, um fim às 00:00 volta como o dia anterior sem horário, igual ao que o dono digitou. A representação local é calculada no fuso atual da oficina.
- **Sem edição:** para mudar um bloqueio, o dono apaga e cria de novo.
- **Bloqueios podem se sobrepor:** não é erro; para a agenda, basta estar em qualquer um deles.
- **Motivo interno:** o bot não mostra o motivo ao cliente.
- **Regras:** fim depois do início; período que já terminou não é aceito (começar no passado e terminar no futuro, sim); até 366 dias; motivo até 100 caracteres.
- **Bloquear não cancela agendamentos já feitos:** a agenda (#31) deve avisar o dono quando houver agendamentos dentro de um bloqueio.
- **V2:** feriados automáticos (nacionais e locais) e bloqueios recorrentes (ex.: todo sábado à tarde).

## Horários disponíveis e criação de agendamento (issues #31 e #13, parte 1)

Calcula os horários que podem ser oferecidos ao cliente (bot) e ao dono (painel), e cria o agendamento sem estourar a capacidade, mesmo com dois pedidos ao mesmo tempo. O fluxo do bot (parte 2) está em "Agendar pelo bot (issue #13)"; as rotas de agendamentos do painel (parte 3), em "Agenda do painel (issue #31)".

- **Onde fica:** as regras, puras, em `packages/core/src/agenda/horarios-disponiveis.ts`; a carga do banco e a gravação em `agenda/agendamentos.ts`; as faixas efetivas (horário do dia menos os bloqueios, `faixasEfetivasDoDia`) em `agenda/faixas-efetivas.ts`, compartilhadas com o bot (#15, #17).
- **Regras** (constantes exportadas):
  - **Grade** (`INTERVALO_DA_GRADE_EM_MINUTOS` = 30): os inícios oferecidos vão de 30 em 30 minutos a partir do início de cada faixa efetiva. Se um bloqueio termina às 10:15, a faixa seguinte começa às 10:15 e a grade também.
  - **Duração:** `servico.duracao_estimada_minutos`, ou `DURACAO_PADRAO_EM_MINUTOS` = 60 se o serviço não tiver. O fim é `inicio + duração`, exclusivo.
  - **Antecedência** (`ANTECEDENCIA_MINIMA_EM_MINUTOS` = 60): nada começa antes de agora + 60 minutos. Com agora às 09:10, o primeiro horário é 10:30.
  - **Limite de dias** (`DIAS_MAXIMOS_A_FRENTE` = 30): nada termina depois do fim do dia de hoje + 30 dias, no fuso da oficina.
  - **Cabe inteiro numa faixa efetiva:** o serviço não atravessa o almoço, o fechamento nem um bloqueio.
  - **Vagas:** ocupam vaga os status de `STATUS_QUE_OCUPAM_VAGA` (agendado, confirmado, em_andamento, aguardando_aprovacao); concluido, cancelado e nao_compareceu liberam. Em **todo** o intervalo [início, fim) do novo agendamento, os que ocupam vaga e estão acontecendo ao mesmo tempo precisam ficar abaixo da capacidade (`oficina.capacidade_atendimentos_simultaneos`). A contagem é uma varredura de eventos (cada agendamento soma 1 no início e tira 1 no fim; no mesmo instante, as saídas antes das entradas, porque o fim é exclusivo) e usa o pico. Contar "quantos se cruzam com o intervalo inteiro" recusaria vagas reais: com capacidade 2, alinhamento das 09:00 às 09:40 e balanceamento das 09:00 às 09:15, um serviço de 40 minutos às 09:15 cabe (no pico só há o alinhamento); com mais um carro das 09:30 às 10:10, não cabe.
- **Uma função só para calcular e para gravar:** `intervaloEstaDisponivel({ inicio, fim, agora, fusoHorario, semana, bloqueios, agendamentosQueOcupamVaga, capacidade })` é a única regra de "cabe na agenda". `calcularHorariosDisponiveis` a chama em cada início da grade, e `criarAgendamento` a chama de novo antes de gravar. Assim o horário oferecido e o horário aceito nunca discordam, e uma regra nova (ex.: tempo entre serviços) entra num lugar só. Desde a #31, ela é `motivoDaIndisponibilidade(...) === null`: a mesma regra, dizendo qual parte recusou (`passado`, `antecedencia`, `alem_do_limite`, `fora_do_funcionamento`, `sem_vaga`), com as opções do painel (`antecedenciaMinimaEmMinutos`, `ignorarCapacidade`). Sem as opções, é a regra do bot.
- **Consulta** (`buscarHorariosDisponiveis(pool, oficinaId, { servicoId, dataInicio, dataFim?, agora? })`): o serviço precisa ser ativo e da oficina (senão `null` → 404); `dataFim` padrão = `dataInicio`; datas de hoje até hoje + 30 dias, no máximo `DIAS_MAXIMOS_POR_CONSULTA` = 14 por vez (senão `ErroDeValidacao` → 400). Carrega a semana, os bloqueios e os agendamentos que ocupam vaga no período, todos com `oficina_id` no WHERE. Cada dia vem com `data`, `diaSemana` e a lista de `{ horario, inicio, fim }`; dias sem horário livre vêm com a lista vazia.
- **Criação segura** (`criarAgendamento(pool, oficinaId, { clienteId, servicoId, inicio, origem, descricaoProblema?, veiculoId?, mensagemConfirmacaoId?, agora? })`): numa transação, trava a agenda da oficina (`travarAgendaDaOficina`, `pg_advisory_xact_lock` com a chave `agenda:<oficinaId>`, como a trava por conversa da #18), confere que cliente, serviço (ativo) e veículo (se houver) são da oficina (`ErroDeValidacao`), calcula o fim, **relê a agenda dentro da transação** e revalida com `intervaloEstaDisponivel`. Indisponível → `ErroDeConflito` "Esse horário não está mais disponível" (409). Grava com status `agendado`. `mensagemConfirmacaoId` (só do bot, #13) liga o agendamento à mensagem do clique em "Confirmar"; sem ele, a coluna fica null.
- **Por que a trava:** sem ela, duas criações ao mesmo tempo leriam a mesma agenda (READ COMMITTED), as duas veriam a vaga livre e as duas gravariam. Com a trava por oficina, a segunda só lê depois que a primeira confirmou, e vê o agendamento novo. A trava é por oficina (e não por horário) porque um agendamento novo pode ocupar vaga de horários vizinhos; as criações são poucas, então serializá-las não pesa. Um teste dispara várias criações simultâneas no mesmo horário: com capacidade 1, só uma é criada.
- **A consulta não reserva:** a lista é uma foto da agenda. Entre a consulta e a criação, o horário pode ser ocupado; quem cria trata o 409 oferecendo os horários de novo.
- **Rota:** `GET /agenda/horarios-disponiveis?servicoId=&data=&dataFim=` (`apps/api/src/rotas/agenda.ts`), para dono e mecânico.

## Agenda do painel (issue #31)

As rotas com que o dono e o mecânico veem a agenda, e com que o dono agenda, remarca e muda o status (parte 3 do agendamento; fecha #31 e #13).

- **Onde fica:** `packages/core/src/agenda/agendamentos-do-painel.ts` (`listarAgendamentos`, `buscarAgendamento`, `criarAgendamentoPeloPainel`, `remarcarAgendamento`, `alterarStatusDoAgendamento`); rotas em `apps/api/src/rotas/agendamentos.ts`, esquemas em `apps/api/src/esquemas/agendamentos.ts` (tag "Agenda").
- **Rotas:** `GET /agendamentos?data=&dataFim=&status=` e `GET /agendamentos/:id` (dono e mecânico); `POST /agendamentos` (201), `PATCH /agendamentos/:id` e `PATCH /agendamentos/:id/status` (só o dono). super_admin 403, sem login 401, campo extra 400, e outra oficina, inexistente ou id inválido 404 com o mesmo corpo. Cliente, serviço ou veículo de outra oficina no corpo: 400 (como um id que não existe).
- **O card:** id, inicio e fim (instantes), data e horario do início no fuso da oficina, status, origem (`bot` ou `painel`), descricaoProblema, cliente { id, nome, telefoneWhatsapp }, servico { id, nome } ou null, veiculoId, criadoEm, atualizadoEm.
- **Listagem:** os que **começam** de `data` a `dataFim`, dias no fuso da oficina (um agendamento às 23:30 de segunda em São Paulo é da segunda, mesmo sendo terça em UTC). Sem `data`, hoje na oficina; sem `dataFim`, um dia; no máximo 31 dias (uma visão de mês); datas passadas valem (histórico). `?status` repetido ou separado por vírgula; status desconhecido → 400. Ordem: início.
- **Data e horário no fuso:** o painel manda `data` "AAAA-MM-DD" e `horario` "HH:MM" da oficina; a conversão para o instante passa por `instanteNoFusoDaOficina`. A grade de 30 minutos é só a dos horários oferecidos: o dono pode marcar 09:15.
- **Cliente novo pelo painel:** exatamente um entre `clienteId` e `cliente { telefoneWhatsapp, nome }`. O telefone vai como o WhatsApp manda (só dígitos, com DDI e DDD, 10 a 15), para casar com o cliente que vier a escrever pelo bot (`UNIQUE (oficina_id, telefone_whatsapp)`); o nome tem até 80 caracteres. Se o telefone já existe na oficina, usa esse cadastro e o nome não muda (corrigir o nome é da #33). O cliente é criado na **mesma transação** do agendamento (`criarAgendamentoNaTransacao`): se o horário for recusado, o cliente novo não fica gravado.
- **Mesma regra do bot, com duas diferenças** (opções de `motivoDaIndisponibilidade`):
  - **Sem antecedência mínima:** o dono pode marcar para daqui a 10 minutos (o cliente que chega na hora); o início só não pode estar no passado. A antecedência de 60 minutos é só do bot.
  - **Encaixe** (`encaixe: true`): ignora a capacidade (marca mesmo com as vagas ocupadas). Continua exigindo o funcionamento menos os bloqueios (o serviço cabe inteiro numa faixa efetiva), o passado e o limite de 30 dias.
  Com a agenda travada e relida na transação, como no bot. Recusa → 409 com o motivo (`MENSAGENS_DA_INDISPONIBILIDADE`, ex.: "Não há vaga nesse horário: ... (marque como encaixe para agendar mesmo assim)"). Pelo bot, a mensagem continua "Esse horário não está mais disponível" em qualquer motivo.
- **Remarcar** (`PATCH /agendamentos/:id`): data, horário, serviço, descrição do problema e veículo; campo ausente não muda (horário sem data mantém o dia). Só agendamento com status que ocupa vaga. O fim é recalculado pela duração do serviço (o novo, ou o atual mesmo que tenha sido desativado). Mudando o início ou o fim, revalida com a agenda travada **sem contar o próprio agendamento** (`carregarAgenda` com `agendamentoIgnoradoId`): remarcar 09:00 → 09:15 com capacidade 1 não conflita consigo. Só a descrição ou o veículo: não revalida (um agendamento em andamento, já no passado, continua editável). Encaixe vale como na criação. Corpo vazio ou só `encaixe`: 400.
- **Status** (`PATCH /agendamentos/:id/status`, `TRANSICOES_DE_STATUS`):

  | De | Para |
  |---|---|
  | agendado | confirmado, em_andamento, cancelado, nao_compareceu |
  | confirmado | em_andamento, cancelado, nao_compareceu |
  | em_andamento | aguardando_aprovacao, concluido |
  | aguardando_aprovacao | em_andamento, concluido, cancelado |
  | concluido, cancelado, nao_compareceu | nenhum (finais) |

  Outra transição: 409 "Não dá para passar de concluído para agendado". O mesmo status responde 200 sem mudar nada, nem o `atualizado_em` (idempotente: dois cliques no painel). Voltar a um status que ocupa vaga (aguardando_aprovacao → em_andamento) não revalida a capacidade: o carro já está na oficina. Cancelar e não compareceu liberam a vaga. A linha é travada (`FOR UPDATE`) para que duas mudanças ao mesmo tempo sigam a tabela.
- **`atualizado_em`:** atualizado em cada remarcação e mudança de status.
- **Fica para depois:** avisar o cliente pelo WhatsApp quando o dono cria, remarca, confirma ou cancela (V2, #58, com template fora da janela de 24h); a tela do painel; anexos e orçamento no card (V2); coleta de veículo pelo bot (#14).

## Configurações: mensagens padrão e pausa do bot (issue #34)

- **Três mensagens personalizáveis:** boas-vindas (início da conversa, com o menu, #10), fora do horário (#17) e atendimento humano (quando uma pessoa da oficina assume, #16). São os textos fixos em que o jeito de falar da oficina faz diferença. As demais respostas (preços, estoque, horários livres, confirmação de agendamento) são montadas com dados reais do cadastro, então não há o que personalizar nelas.
- **null = texto padrão do fluxo:** cada fluxo define o seu texto padrão. null ou texto vazio no `PATCH /oficina` volta a ele.
- **Até 1024 caracteres:** o limite do WhatsApp para o corpo de uma mensagem com botões ou lista (a de boas-vindas vai junto com o menu). Emoji conta como um caractere.
- **Sem variáveis no MVP:** o texto é enviado como está (nada de `{nome}` ou `{horario}`). Se as oficinas pedirem, entra depois.
- **Pausa da oficina inteira x pausa de uma conversa:** `oficina.bot_ativo` (alterado só pelo `PATCH /oficina/bot`) pausa o bot para todos os clientes; é o "desligar o bot" das configurações. A pausa de uma conversa, quando um humano assume o atendimento, é outra coisa (`conversa.atendida_por_humano`, #16). O `PATCH /oficina` recusa `botAtivo`, para que salvar os dados da oficina nunca pause o bot sem querer.
- **Com o bot pausado, nada se perde:** a mensagem do cliente continua gravada e aparece no painel; o worker só não responde e marca a resposta como decidida. A checagem fica antes de qualquer resposta do bot (menu e fluxos). Desde a #18, o `bot_ativo` é lido na hora da decisão, não ao gravar a mensagem: pausar o bot durante a espera para agrupar já impede a resposta.
- **Resposta já na fila ainda é enviada:** pausar não cancela os jobs de envio que já estavam na fila. Mensagens recebidas durante a pausa não são respondidas depois que o bot é reativado.

## Bot: menu inicial (issue #10)

A estrutura que os fluxos do bot (#11, #12, #13, #15, #16, #17, #18) vão usar.

- **Função pura no core** (`packages/core/src/bot/responder-mensagem-do-bot.ts`): `responderMensagemDoBot({ mensagem, conversa, oficina })` recebe a mensagem (tipo, `conteudoTexto`, `idDaOpcaoEscolhida`), o estado da conversa (`etapaAtual`, `contextoEtapa`) e os dados da oficina (nome, `mensagemBoasVindas`, `temPneusCadastrados`), e devolve `{ conteudo, novaEtapa, novoContexto }`, com `conteudo` no formato `ConteudoDaMensagem` do `packages/whatsapp`. Sem banco e sem fila: cada regra se testa com objetos simples.
- **Carga e gravação separadas** (`packages/core/src/bot/dados-do-bot.ts`): `carregarDadosParaOBot(pool, oficinaId, conversaId)` lê a oficina, a conversa e se há pneu cadastrado; `gravarEtapaDaConversa(pool, oficinaId, conversaId, etapa, contexto)` grava o novo estado. Ambas com `oficina_id` no WHERE.
- **Estado da conversa:** `conversa.etapa_atual` (null na primeira mensagem; `'menu'` depois do menu) e `conversa.contexto_etapa` (JSONB com os dados parciais do fluxo; `{}` no menu). Cada fluxo define as suas etapas.
- **Menu em lista, não em botões:** o WhatsApp aceita no máximo 3 botões, e o menu tem até 5 opções. Uma lista com o corpo (boas-vindas ou aviso), o botão "Ver opções" e as linhas `menu:precos`, `menu:agendar`, `menu:pneus` (só se a oficina tiver pelo menos um pneu cadastrado, mesmo com quantidade 0), `menu:informacoes` e `menu:atendente`, cada uma com descrição curta. Um teste confere o menu contra `LIMITES_DO_WHATSAPP` e o mesmo validador do envio.
- **Boas-vindas:** `oficina.mensagem_boas_vindas` (#34) ou o padrão `mensagemDeBoasVindasPadrao(nome)`, exportado no core para o painel poder mostrá-lo: "Olá! 👋 Bem-vindo(a) à {nome}. Como posso ajudar?".
- **Regras, nesta ordem:**
  1. Clique numa opção (`idDaOpcaoEscolhida` começando com `menu:`, `servico:`, `servicos:pagina:` ou `agendar:`, ou o id `pneus:outra`) vale **em qualquer etapa**, inclusive numa lista antiga que ficou no histórico: vai direto para a opção.
  2. Mensagem que é só uma saudação (veja "Saudações" abaixo): boas-vindas + menu.
  3. Medida de pneu digitada, em qualquer etapa, se a oficina tiver pneus cadastrados: o resultado da consulta (#12).
  4. Palavra-chave de uma opção do menu: o mesmo tratamento do clique na opção (#97).
  5. Mensagem que começa com uma saudação ("Oi, tudo bem?"): boas-vindas + menu (#97).
  6. Etapa `aguardando_medida_do_pneu` e mensagem que não é clique: o pedido da medida de novo (#12).
  7. Conversa sem etapa (primeira mensagem) ou recomeçada depois de 12h: boas-vindas + menu.
  8. Qualquer outra coisa (texto livre, figurinha, áudio, imagem, id desconhecido): "Não entendi 😅 Escolha uma das opções:" + menu, numa mensagem só.
- **Placeholders até cada fluxo:** a opção ainda sem fluxo responde "Essa opção ainda está em construção. Escolha outra:" com o menu, e a etapa fica `'menu'`. Desde a #13, só `menu:atendente` continua assim; o `switch` de `responderOpcaoDoMenu` marca o ponto que a #16 substitui.
- **Fora daqui:** ignorar "ok"/figurinhas e limitar as respostas do bot ficam antes da função pura (#18, veja "Mensagens picadas, encerramentos e limite").
- **No worker** (`apps/worker/src/responder-mensagem.ts`, job da fila `decisao-resposta` desde a #18): carrega os dados, chama a função pura, enfileira o envio com o `jobId` determinístico e **só depois** grava a nova etapa e marca a decisão, tudo numa transação. Se o processo cair entre enfileirar e gravar a etapa, a transação é desfeita: a repetição do job decide de novo a partir da etapa antiga (mesmo resultado), o `jobId` descarta o segundo envio e a etapa é gravada. A checagem do bot pausado vem antes de tudo, na própria decisão.
- **Eco removido:** a resposta provisória de desenvolvimento (`WORKER_RESPOSTA_ECO`) saiu; o bot responde sempre, exceto com o bot pausado.

### Preços e serviços (issue #11)

- **Peças puras** em `packages/core/src/bot/fluxo-precos.ts` (lista, paginação, detalhe) e `bot/formatacao.ts` (`formatarPrecoEmReais`: 123456 → "R$ 1.234,56", com espaço normal e não NBSP; `descreverPrecoDoServico`: "R$ 80,00", "A partir de R$ 100,00" ou "Sob avaliação"; `descreverDuracaoDoServico`: "cerca de 40 min", "cerca de 1 h", "cerca de 1 h 30 min").
- **Valores sempre lidos do banco na hora:** `carregarDadosParaOBot` traz os serviços **ativos** da oficina (`listarServicos` com `ativo: true`, ordenados por nome, `oficina_id` no WHERE) a cada mensagem. Nada de preço guardado no contexto da conversa nem vindo do LLM: o que o cliente vê é o cadastro do momento.
- **Lista de serviços** (`menu:precos`): corpo "Estes são os nossos serviços. Toque em um para ver os detalhes:", botão "Ver serviços", uma linha por serviço com título = nome, descrição = preço + " · " + duração (se passar de 72 caracteres, só o preço) e id `servico:<uuid>`. Etapa `escolhendo_servico`.
- **Paginação (limite de 10 linhas):** até 10 serviços cabem numa página só. Mais de 10: páginas de 9 serviços + a linha "Ver mais serviços" (id `servicos:pagina:<n>`), e a última página pode ter até 10. As páginas seguem a ordem por nome. Página inexistente ou id malformado mostra a última página válida.
- **Detalhe** (`servico:<uuid>`): mensagem com botões; corpo com o nome em negrito, a descrição (se houver), "💰 " + preço e "⏱️ " + duração (se houver). Em `sob_avaliacao`: "💰 Preço sob avaliação: precisamos ver o carro para dizer o valor.". Botões "Agendar" ("Agendar avaliação" em `sob_avaliacao`, id `agendar:servico:<uuid>`), "Ver serviços" (`menu:precos`) e "Menu" (`menu:inicio`). Etapa `detalhe_do_servico`, contexto `{ servicoId }`.
- **Serviço indisponível:** o id só é aceito se estiver entre os ativos desta oficina. Desativado, apagado, de outra oficina, inválido ou de uma lista antiga: "Esse serviço não está mais disponível." no corpo da lista atual (uma mensagem só).
- **Sem serviços ativos:** "No momento não temos a tabela de preços por aqui. Fale com um atendente ou escolha outra opção:" com o menu.
- **Onde cada id leva:** `menu:precos` → página 1 da lista; `servicos:pagina:<n>` → página n; `servico:<uuid>` → detalhe; `agendar:servico:<uuid>` → a escolha do dia do agendamento (#13, veja "Agendar pelo bot"); `menu:inicio` → o menu com "Como posso ajudar?", sem repetir as boas-vindas (está em `IDS_DO_MENU`, mas não tem linha no menu). Todos valem em qualquer etapa.

### Recomeço da conversa, saudações e palavras-chave (issue #97)

- **Recomeço depois de 12h** (`INTERVALO_PARA_RECOMECAR_A_CONVERSA_EM_HORAS`): a função do bot recebe o instante da mensagem atual (`mensagem.recebidaEm`) e o da mensagem de entrada anterior do cliente na conversa (`conversa.mensagemAnteriorDoClienteEm`, null na primeira). Com mais de 12h entre as duas, a etapa e o contexto anteriores são ignorados (como uma conversa sem etapa) e o resto da ordem vale normalmente: clique, medida ou palavra-chave respondem direto; o resto recebe boas-vindas + menu. A nova etapa substitui a antiga. **Nenhuma conversa é encerrada nem criada no banco** por isso (encerrar é da #16/#21): o recomeço é só uma decisão da função do bot.
- **De onde vem o instante anterior:** `carregarDadosParaOBot` consulta `max(criado_em)` das mensagens de **entrada** da conversa (`oficina_id` no WHERE), excluindo a própria mensagem pelo id e só até o instante dela (índice `(conversa_id, criado_em)`). Não usa `conversa.ultima_mensagem_em`, que o `registrarMensagemRecebida` já atualizou com a mensagem atual antes de o bot rodar. Mensagens de saída do bot não contam. Vale também para a duplicada com resposta pendente e para uma mensagem entregue fora de ordem.
- **Saudações** (`bot/entender-texto.ts`, sobre o texto normalizado com `normalizarTexto`): `oi` (também `oii`, `oiii`, `oie`), `ola`, `opa`, `e ai`, `eai`, `bom dia`, `boa tarde`, `boa noite`, `menu`, `inicio`. Só a saudação ou uma mensagem que **começa** com ela seguida de espaço ou pontuação ("Oi, tudo bem?", "Boa tarde pessoal") recebe boas-vindas + menu, inclusive na etapa `aguardando_medida_do_pneu`; "oito" e "boato" não são saudação. Se a mensagem também tem medida ou palavra-chave, essas vêm antes ("Oi, quanto custa?" abre os preços).
- **Palavras-chave das opções do menu** (`identificarOpcaoPorPalavraChave`, uma constante por opção): casam só **palavras inteiras** no texto normalizado ("pneu" não casa com "pneumatico"). Atendente: atendente, falar com alguém, falar com uma pessoa, humano. Pneus: pneu, pneus (só se a oficina tiver pneus cadastrados). Agendar: agendar, agendamento, marcar, horário livre, horários livres, vaga. Informações: endereço, onde fica, localização, como chegar, que horas abre, que horas fecha, horário de funcionamento, está aberto, tá aberto, estão abertos, está aberta, tá aberta, pagamento, pix, cartão. Preços: preço, preços, valor, valores, quanto custa, quanto fica, quanto é, tabela, serviço, serviços, orçamento. Palavras soltas como "funciona", "fecha", "abre" e "pessoa" ficaram de fora de propósito: em oficina elas costumam descrever o problema do carro ou o contexto ("o ar condicionado não funciona", "a porta não fecha", "o capô não abre", "uma pessoa me indicou"), e não pedir informação ou atendente; por isso só as expressões completas contam.
- **Prioridade** quando o texto tem mais de uma opção: atendente, pneus, agendar, informações, preços ("quanto custa pneu" → pneus; "quero falar com atendente sobre o preço" → atendente). A palavra-chave reaproveita `responderOpcaoDoMenu`: preços abre a lista (#11), pneus pede a medida (#12), informações mostra os dados da oficina (#15), agendar abre os serviços para agendar (#13) e atendente segue o placeholder até a #16, quando passa a funcionar sozinha.
- **Entendimento livre continua para a V2:** frases que não casam com saudação, medida ou palavra-chave (e áudio) seguem recebendo "Não entendi" com o menu. O LLM da V2 entra como fallback, via tool calling, sem decidir preço, prazo ou diagnóstico.

### Consulta de pneu por medida (issue #12)

- **Peças puras** em `packages/core/src/bot/fluxo-pneus.ts`: `interpretarMedidaDoPneu` e as mensagens do pedido, do resultado e da medida não entendida.
- **Formatos aceitos** (`interpretarMedidaDoPneu(texto)` → `{ largura, perfil, aro }` ou null): largura, perfil e aro separados por "/", "-", "." ou espaço, com "R" ou "ZR" opcionais antes do aro: "175/65 R14", "175/65R14", "175 65 14", "175-65-14", "175/65/14", "175.65.14", "175/65 ZR14"; com texto em volta ("tem pneu 175/65 r14 ?") e índice de carga/velocidade no fim ("175/65 R14 82T"); motos ("90/90-18", "100/80 17"). Recusa medida incompleta ("175/65", "aro 14"), números fora das faixas do cadastro (`LARGURA_`/`PERFIL_`/`ARO_` `MINIMA`/`MAXIMA` de `pneus.ts`) e números soltos (telefone, "amanhã às 14"). Fica com a primeira medida válida do texto.
- **Pedido da medida** (`menu:pneus` ou "Outra medida", `pneus:outra`): botões, corpo "Qual a medida do pneu? 🛞 Ela fica escrita na lateral, ex.: 175/65 R14" e o botão "Menu" (`menu:inicio`). Etapa `aguardando_medida_do_pneu`. Sem pneus cadastrados (lista antiga): "No momento não temos pneus para consulta por aqui." com o menu.
- **Medida digitada em qualquer etapa:** não precisa passar pelo menu; basta a oficina ter pneus cadastrados. Sem pneus cadastrados, a medida é ignorada e a mensagem segue o caminho de sempre.
- **Só pneus em estoque, com a quantidade:** "Temos o pneu 175/65 R14:" e uma linha por pneu com quantidade > 0, por preço crescente e depois marca ("• Pirelli: R$ 350,00 (4 em estoque)"; sem marca, "Sem marca"). No máximo 10 linhas; o resto vira "e mais X opções. Fale com um atendente para ver todas." e, se o corpo passasse de 1024 caracteres, linhas saem e o X aumenta. Nenhum em estoque (zerados ou sem cadastro): "No momento não temos o pneu 175/65 R14 em estoque.". Botões nos dois casos: "Falar com atendente" (`menu:atendente`, em construção até a #16), "Outra medida" (`pneus:outra`) e "Menu" (`menu:inicio`). Etapa `resultado_do_pneu`, contexto `{ largura, perfil, aro }`. Não há reserva nem venda pelo bot.
- **Medida não entendida** na etapa `aguardando_medida_do_pneu` (texto, figurinha, áudio): "Não consegui entender a medida 😅 Digite como está na lateral do pneu, ex.: 175/65 R14", com "Falar com atendente" e "Menu"; a etapa continua a mesma.
- **Carga sob demanda dos pneus da medida:** `carregarDadosParaOBot(pool, oficinaId, conversaId, mensagem)` recebe a mensagem e, só quando ela é texto com medida e a oficina tem pneus cadastrados, chama `listarPneus(pool, oficinaId, medida)` (`oficina_id` no WHERE: pneu de outra oficina nunca aparece) e entrega o resultado em `oficina.pneusDaMedidaPedida` (com a medida). A função do bot continua pura: interpreta a medida do mesmo texto e confere que os pneus carregados são dessa medida (se não forem, lança erro, porque os dados vieram incompletos).

### Informações da oficina (issue #15)

- **Peças puras** em `packages/core/src/bot/fluxo-informacoes.ts`: `agruparHorarioDaSemana`, `descreverSituacaoDeHoje`, `montarLinkDoMapa` e `montarInformacoesDaOficina`. Abertas por `menu:informacoes`, pelas palavras-chave de informações (#97) e pela lista antiga; etapa `informacoes`.
- **Mensagem**, com as seções separadas por linha em branco: "📍 *Endereço*" + endereço + "Ver no mapa: https://www.google.com/maps/search/?api=1&query=<endereço com encodeURIComponent>"; a linha de hoje; "*Horário de funcionamento*" + as linhas da semana; "💳 *Formas de pagamento*" + o texto. Endereço e formas de pagamento com trim. Botões "Agendar" (`menu:agendar`), "Falar com atendente" (`menu:atendente`) e "Menu" (`menu:inicio`).
- **Seções que somem sem dados:** sem endereço, some o endereço com o link; sem formas de pagamento, some essa seção; sem nenhuma faixa na semana, somem a linha de hoje e o horário. Nada cadastrado: "Ainda não temos essas informações por aqui. Fale com um atendente:" com o menu.
- **Agrupamento da semana:** de segunda a domingo, dias **seguidos** com as mesmas faixas viram um intervalo ("Segunda a sexta: 08:00–12:00 e 13:00–18:00", "Sábado: 08:00–12:00", "Domingo: fechado"); dias iguais não seguidos ficam em linhas separadas. Faixas unidas por " e " (com três ou mais: "08:00–10:00, 11:00–12:00 e 13:00–18:00").
- **Linha de hoje com bloqueios:** as faixas de hoje (dia local no fuso da oficina, via `agenda/fuso-horario.ts`) menos os bloqueios, que podem cortar o começo, o fim, o meio ou o dia todo. Textos: "🕐 *Hoje (segunda)*: aberto agora, até 12:00", "fechado agora, abre às 13:00", "já fechamos por hoje" e "fechado hoje" (dia fechado ou bloqueado inteiro). O **motivo do bloqueio é interno e nunca aparece** para o cliente: a carga nem o traz.
- **Limites do WhatsApp:** até 1024 caracteres vai com os botões; acima disso vira mensagem de texto sem botões (até 4096); acima de 4096, endereço e formas de pagamento são cortados com "…" até caber.
- **Carga sempre feita:** `carregarDadosParaOBot` traz em `oficina.informacoes` o endereço, as formas de pagamento, o fuso, a semana (`buscarHorariosDeFuncionamento`) e os bloqueios (`listarBloqueiosNoPeriodo` de 00:00 de hoje a 00:00 de 15 dias à frente no fuso da oficina, calculados a partir de `mensagem.recebidaEm`; a linha de hoje só é afetada pelos que se cruzam com hoje, e os outros servem à próxima abertura da #17), sempre com `oficina_id` no WHERE. Carrega em toda mensagem porque são consultas pequenas, a resposta fora do horário (#17) usa os mesmos dados e assim a carga não repete a decisão do bot sobre qual opção a mensagem pede.

### Resposta fora do horário de funcionamento (issue #17)

- **Peças puras** em `packages/core/src/bot/fluxo-fora-do-horario.ts`, sobre as da #15 em `fluxo-informacoes.ts` (`faixaEfetivaAtual`, `estaAbertaAgora`) e as faixas efetivas em `agenda/faixas-efetivas.ts` (`faixasEfetivasDoDia`), que a linha de hoje da #15 também usa.
- **Regra de fechado** (`estaFechadaAgora`): agora não está em nenhuma faixa efetiva de hoje, no fuso da oficina. Faixa efetiva = faixa do dia menos os bloqueios; o intervalo de almoço conta como fechado, e um bloqueio pode fechar o dia todo ou só uma parte. A abertura conta como aberta e o fechamento como fechada. **Oficina sem nenhum horário cadastrado nunca está fechada** (não há aviso).
- **Aviso no começo da resposta normal, nunca como mensagem separada:** o bot decide a resposta do fluxo como sempre e, se a oficina estiver fechada, põe o aviso no começo do corpo (lista, botões ou texto), separado por uma linha em branco. A etapa e o contexto são os do fluxo. Uma mensagem a mais custaria uma mensagem a mais da janela e poderia chegar fora de ordem.
- **Texto:** padrão `textoPadraoForaDoHorario` ("🌙 No momento estamos fechados. Você pode consultar preços[ e pneus] por aqui, e respondemos o restante assim que abrirmos.", com " e pneus" só se a oficina tiver pneus cadastrados) ou a mensagem personalizada `oficina.mensagem_fora_do_horario` (#34), que o substitui. Na linha de baixo, a próxima abertura.
- **Próxima abertura** (`encontrarProximaAbertura`): o primeiro início de faixa efetiva depois de agora, de hoje até 14 dias à frente, descontando os bloqueios de cada dia (um bloqueio pode atravessar vários dias, como férias; se termina no meio de uma faixa, a abertura é quando ele termina). "⏰ Abrimos hoje às 13:00.", "⏰ Abrimos amanhã (terça) às 08:00." ou "⏰ Abrimos na quinta (17/12) às 08:00." ("no" para sábado e domingo). Sem abertura em 14 dias, a linha não aparece.
- **Sem aviso nas informações (#15):** elas já mostram a situação de hoje.
- **Uma vez a cada 12h por conversa** (`INTERVALO_PARA_REPETIR_O_AVISO_FORA_DO_HORARIO_EM_HORAS`): o aviso entra se `conversa.aviso_fora_do_horario_em` é null ou foi há mais de 12h da mensagem atual. A função do bot continua pura: recebe esse instante e devolve `avisoForaDoHorarioDado`; o worker grava `aviso_fora_do_horario_em = recebidaEm` junto com a etapa (`gravarEtapaDaConversa`), depois de enfileirar, só quando o aviso foi dado. A gravação usa `GREATEST`, para não voltar no tempo com uma mensagem fora de ordem.
- **Limites do WhatsApp:** se com o aviso a resposta passar do limite do seu tipo (corpo com botões 1024, corpo da lista 4096, texto 4096), ela vai sem o aviso e ele não é marcado como dado: vai na próxima resposta em que couber.
- **Ligar ou desligar por oficina:** `oficina.aviso_fora_do_horario_ativo` (padrão true), alterado pelo dono no `PATCH /oficina` (`avisoForaDoHorarioAtivo`). Desligado, o aviso nunca entra e `aviso_fora_do_horario_em` não é gravado: o bot responde fora do horário como no horário. Para oficinas que preferem não avisar, por exemplo porque alguém responde à noite.
- **Bot pausado** (#34) continua antes de tudo: não responde e não grava o aviso.

### Mensagens picadas, encerramentos e limite (issue #18)

Três regras de economia de mensagens, todas no job de decisão (`apps/worker/src/responder-mensagem.ts`), antes da função pura do bot.

**Agrupar mensagens picadas (debounce).** Clientes de WhatsApp mandam "oi", "tudo bem?" e "quanto custa?" em três mensagens seguidas; responder cada uma gastaria três mensagens e responderia a perguntas pela metade.

- **Job atrasado:** o job do webhook só grava a mensagem e agenda a decisão (`criarAgendarDecisao`, `apps/worker/src/agendar-decisao.ts`) na fila **`decisao-resposta`**, com atraso de `WORKER_ESPERA_PARA_AGRUPAR_MS` (padrão 4000, de 0 a 60000) e `jobId` determinístico `decidir-<id da mensagem>`. Uma duplicada do webhook com a decisão ainda pendente agenda de novo, e o `jobId` impede o job em dobro.
- **Por que uma fila nova:** o job do webhook continua curto (grava e agenda) e a sua repetição não espera o atraso; a decisão tem as próprias tentativas (5, espera exponencial) e o próprio painel de falhas, sem se misturar com o webhook nem com o envio (que tem a janela de 24h e os erros da Meta).
- **Só a mais nova responde pelo grupo:** cada mensagem tem o seu job. Quando ele roda, `buscarGrupoParaDecidir` (`packages/core/src/mensagens/grupo-de-mensagens-pendentes.ts`) lê as mensagens de entrada da conversa ainda sem `resposta_decidida_em`, em ordem (`criado_em`, o instante do WhatsApp, e o `id` no empate):
  - se existe uma pendente **mais nova**, este job termina sem fazer nada (`aguardando_a_mais_nova`): o job dela, que roda depois, responde pelo grupo inteiro. A mais antiga não se marca como decidida, senão sairia do grupo antes de a mais nova rodar; a garantia de que ela será decidida é que toda pendente mais nova tem o seu próprio job agendado.
  - se é a mais nova, o grupo são todas as pendentes: uma resposta só (envio com `jobId` `resposta-<id da mais nova>`) e, depois de enfileirar, a marcação de **todas** as mensagens do grupo.
  - se a mensagem já foi decidida (por um grupo anterior ou numa repetição), nada a fazer (`ja_decidida`).
- **Como o grupo vira uma entrada para o bot** (`montarMensagemDoGrupo`, `bot/agrupar-mensagens.ts`, pura): se a última foi um clique, responde ao clique (o cliente já escolheu); senão, os textos das mensagens de texto, juntados com quebra de linha, viram uma mensagem de texto com o instante da última. Assim "175/65" + "R14" vira "175/65\nR14" e encontra o pneu. O instante anterior do cliente, que decide o recomeço depois de 12h (#97), passa a ser o da última mensagem **antes** do grupo.
- **Garantias:** a decisão roda numa transação com `pg_advisory_xact_lock` por conversa (`travarDecisoesDaConversa`): duas decisões da mesma conversa nunca se cruzam. Enfileirar o envio, gravar a etapa e marcar o grupo acontecem nessa ordem, dentro da transação. Se o processo cair depois de enfileirar e antes do COMMIT, nada fica marcado; a repetição do job monta o mesmo grupo, chega à mesma resposta e o `jobId` do envio descarta a segunda. Nenhuma mensagem fica sem decisão: ou a transação confirma tudo, ou o job falha e o BullMQ o repete. Todas as consultas levam `oficina_id` no WHERE.
- **Limite aceito:** se o processo cair depois de enfileirar e, antes da repetição, chegar outra mensagem do cliente, o grupo da repetição é maior e a mais nova é outra: o cliente pode receber duas respostas (a já enfileirada e a do grupo novo). Exige uma queda no meio de uma decisão e uma mensagem nova nos segundos seguintes.

**Ignorar encerramentos.** "ok", "obrigado" e "👍" encerram a conversa; responder com o menu de novo gastaria uma mensagem e incomodaria.

- `ehSoEncerramento` (`bot/entender-texto.ts`, pura): depois de `normalizarTexto`, o texto é composto só de `PALAVRAS_DE_ENCERRAMENTO` (ok, okay, obrigado, obrigada, obg, brigado, valeu, vlw, blz, beleza, show, tmj, top, certo, combinado, perfeito; a última letra pode se repetir, como "okkk" e "valeuuu") e `EMOJIS_DE_ENCERRAMENTO` (👍 🙏 👌 ❤️ 😊 🙂, com ou sem tom de pele), em qualquer combinação e com pontuação. "ok, e o pneu 175/65 R14?" não é encerramento.
- `grupoSoTemEncerramentos` (`bot/agrupar-mensagens.ts`): todas as mensagens do grupo são encerramento, figurinha (`sticker`) ou reação. A reação chega do WhatsApp como uma mensagem do tipo `reaction` (sem texto), e é gravada como as outras.
- Nesse caso o bot não responde: marca o grupo como decidido, sem mudar a etapa nem o contexto e sem contar no limite. Encerramento junto com outro conteúdo no mesmo grupo ("ok" + "quanto custa?") responde normalmente.

**Limite de respostas do bot por conversa.** Protege a oficina de uma conversa em que o bot não está ajudando (e de gastar mensagens com ela).

- **Configuração da oficina:** `oficina.limite_respostas_bot_por_conversa`, padrão **30**, de 5 a 100 (CHECK no banco e validação no core e no esquema), alterado pelo dono no `PATCH /oficina` (`limiteRespostasBotPorConversa`).
- **Contagem:** `conversa.quantidade_respostas_bot` conta as respostas do bot enfileiradas na conversa, gravada no mesmo UPDATE da etapa (`gravarEtapaDaConversa`). Encerramentos, bot pausado e silêncio não contam.
- **Regra** (`decidirRespostaDoBot`, `bot/limite-de-respostas.ts`, pura, por fora de `responderMensagemDoBot`): abaixo de limite - 1, a resposta normal; em limite - 1, no lugar da resposta do fluxo, a última: "Vou chamar alguém da oficina para continuar o seu atendimento 🙂" (texto simples, sem mudar a etapa; também conta); a partir do limite, silêncio: o grupo é marcado como decidido, sem resposta e sem mudar a etapa.
- **Zera no recomeço:** quando a conversa recomeça (#97, mais de 12h desde a mensagem anterior do cliente), a contagem volta a 0 e a resposta do recomeço já conta como 1.
- **Integração futura:** hoje a mensagem final só avisa. A #16 vai, nesse mesmo ponto (comentário em `limite-de-respostas.ts`), passar a conversa para um humano (`conversa.atendida_por_humano`); a devolução da conversa ao bot pelo painel (#22) deve zerar a contagem.

### Agendar pelo bot (issue #13, parte 2)

O cliente escolhe serviço, dia e horário em listas e confirma num botão; o agendamento é gravado pela mesma `criarAgendamento` do painel (agenda travada e revalidada, veja "Horários disponíveis e criação de agendamento").

- **Onde fica:** as respostas, puras, em `packages/core/src/bot/fluxo-agendamento.ts` (`responderOpcaoDeAgendamento`); a carga da agenda em `carregarDadosParaOBot` (`bot/dados-do-bot.ts`); a gravação em `agenda/agendamento-pelo-bot.ts` (`confirmarAgendamentoDoBot`), chamada pelo worker antes do bot.
- **Ids** (valem em qualquer etapa, como os outros; todos cabem no limite de 200 caracteres do id de linha):
  - `menu:agendar` (clique ou palavra-chave) e `agendar:servicos:pagina:<n>`: a lista de serviços para agendar;
  - `agendar:servico:<servicoId>` (também o botão "Agendar" do detalhe da #11): os dias;
  - `agendar:dia:<servicoId>:<AAAA-MM-DD>[:<página>]`: os horários do dia;
  - `agendar:horario:<servicoId>:<início ISO UTC>`: o pedido de confirmação;
  - `agendar:confirmar:<servicoId>:<início ISO UTC>`: a gravação.
  O id só é aceito no formato exato (`interpretarIdDeAgendamento`: UUID, data e ISO exatos, página ≥ 1); malformado cai no "Não entendi" com o menu. O serviço e o horário do id nunca são confiados: o serviço precisa estar entre os ativos da oficina, e o horário, na agenda relida.
- **Passo a passo:**
  1. **Serviço:** "Para qual serviço você quer agendar?", uma linha por serviço ativo (título = nome; descrição = preço · duração, como na #11), paginação de 9 + "Ver mais serviços". Sem serviços ativos: o aviso da #11 com o menu. Etapa `agendando_servico`.
  2. **Dia:** "Qual dia fica melhor para <serviço>?" só com os dias que têm horário livre, de hoje até 13 dias à frente (`DIAS_OFERECIDOS_PARA_AGENDAR` = 14), em ordem e no máximo 10. Título "Hoje, 21/12", "Amanhã, 22/12" ou "Segunda, 21/12" (sem "-feira"); descrição "1 horário livre" / "N horários livres". Nenhum dia: "Não encontrei horário livre nos próximos 14 dias para <serviço> 😕" com os botões "Falar com atendente" e "Menu". Serviço que deixou de estar ativo: "Esse serviço não está mais disponível." + a lista de serviços para agendar. Etapa `agendando_dia`, contexto `{ servicoId }`.
  3. **Horário:** "Escolha o horário de <Segunda, 21/12>:", título "HH:MM", descrição "até HH:MM" (o fim); até 10 numa página, mais que isso 9 + "Ver mais horários". Dia sem horário (lotou enquanto o cliente escolhia): "Esse dia acabou de lotar 😕" + a lista de dias. Etapa `agendando_horario`, contexto `{ servicoId, data }`.
  4. **Confirmação:** se o horário ainda está livre, "Confirma o agendamento?" com 🔧 serviço, 📅 dia e hora e 💰 preço, e os botões "Confirmar", "Outro horário" (`agendar:dia:...`) e "Cancelar" (`menu:inicio`). Se não está: "Esse horário acabou de ser preenchido 😕 Escolha outro:" + os horários do dia (ou os dias, se o dia lotou). Etapa `agendando_confirmacao`, contexto `{ servicoId, inicio }`.
  5. **Resultado:** criado (ou já existente para esta mensagem, ou o cliente já tinha esse serviço nesse início): "✅ Agendado! <serviço> na <segunda, 21/12> às <08:00>. Te esperamos!" + "📍 <endereço>" (se houver), botões "Menu" e "Falar com atendente", etapa `agendado`, contexto `{ agendamentoId }`. Indisponível: "acabou de ser preenchido" com os horários (como no passo 4). Serviço inativo: como no passo 2.
  O aviso de fora do horário (#17) entra no começo da resposta, como nos outros fluxos; todos os textos ficam nos limites do WhatsApp (testado com o validador do envio).
- **Carga sob demanda** (como os pneus da #12): só quando o id é `agendar:servico`, `agendar:dia`, `agendar:horario` ou `agendar:confirmar` de um serviço ativo, `carregarDadosParaOBot` chama `buscarHorariosDisponiveis` de hoje a hoje + 13 dias (no fuso da oficina, com `agora` = instante da mensagem) e entrega em `oficina.agendamento` (`{ servicoId, dias, confirmacao }`); serviço inativo ou de outra oficina vem com `dias: null`. Os outros ids e textos não consultam a agenda. A função do bot continua pura: recebe os dias e o resultado da gravação como dados.
- **Gravação antes do bot, no worker** (`apps/worker/src/responder-mensagem.ts`): quando a mensagem do grupo é um `agendar:confirmar` e o limite de respostas deixa o fluxo responder (`limitePermiteRespostaDoFluxo`; senão o cliente não saberia do agendamento, e nada é gravado), o worker chama `confirmarAgendamentoDoBot(pool, oficinaId, { conversaId, mensagemId, servicoId, inicio, agora })` e recarrega os dados com o resultado (a agenda relida já o inclui). A função, nesta ordem:
  1. agendamento com `mensagem_confirmacao_id` = esta mensagem → `criado` com ele (repetição do job);
  2. serviço que não é ativo desta oficina → `servico_indisponivel`;
  3. o cliente da conversa já tem agendamento que ocupa vaga desse serviço nesse início → `ja_agendado` (toque duplo em "Confirmar", que chega como outra mensagem);
  4. senão `criarAgendamento` com origem `bot`, o cliente da conversa e `mensagemConfirmacaoId` → `criado`; `ErroDeConflito` (ocupado ou já passou) → `indisponivel`; violação da UNIQUE de `mensagem_confirmacao_id` (duas gravações da mesma mensagem ao mesmo tempo) → relê e devolve `criado`.
  A gravação tem a própria transação (com a trava da agenda) e confirma antes de a resposta ser enfileirada; a decisão continua na transação da #18, com a trava da conversa.
- **Por que uma queda nunca gera dois agendamentos nem duas respostas:**
  - Cai **antes de gravar**: nada mudou; a repetição do job faz tudo do zero.
  - Cai **depois de gravar e antes de enfileirar** (ou depois de enfileirar e antes do COMMIT da decisão): o grupo não ficou decidido, então o BullMQ repete o job; a repetição acha o agendamento pela `mensagem_confirmacao_id` (passo 1), chega à mesma resposta "Agendado!", e o `jobId` `resposta-<id da mensagem>` descarta um segundo envio já enfileirado.
  - Cai **depois do COMMIT**: o grupo está decidido; a repetição termina em `ja_decidida`.
  - A UNIQUE de `agendamento.mensagem_confirmacao_id` é a última barreira: mesmo duas execuções simultâneas do mesmo job não gravam dois.
  - Dois "Confirmar" (mensagens diferentes) do mesmo cliente: o segundo encontra o primeiro (passo 3) e responde "Agendado!" de novo, sem gravar. Dois clientes no mesmo horário: a trava da agenda serializa; com a vaga tomada, o segundo recebe "acabou de ser preenchido" com os outros horários.
  - Limite aceito: se o job cair depois de enfileirar uma resposta "indisponível" e, antes da repetição, a vaga for liberada, a repetição grava o agendamento, mas o envio já enfileirado (o "indisponível") é o que vale. Exige uma queda e um cancelamento no mesmo horário em segundos.
- **`mensagem_confirmacao_id`:** `UUID NULL UNIQUE REFERENCES mensagem(id) ON DELETE SET NULL`. Apagar mensagens (por exemplo, na exclusão de dados da LGPD) não apaga nem trava o agendamento.
- **Fica para depois:** veículo, placa e descrição do problema (#14); "Falar com atendente" (#16, ainda o placeholder); lembretes; remarcar e cancelar pelo bot. As rotas do painel estão em "Agenda do painel (issue #31)".

## Canal de mensagens trocável e simulador

O bot fala com uma interface própria, não com a Meta diretamente. Motivo: o acesso à Meta está pendente (veja "Situação da conta Meta"), e o desenvolvimento não pode depender disso.

### Envio de mensagens (issue #78)

- **`CanalDeMensagens`** (`packages/whatsapp/src/envio`): `enviarTexto`, `enviarBotoes` e `enviarLista`, cada um com `destino = { phoneNumberId, telefoneWhatsapp }` e devolvendo `{ whatsappMessageId }`.
- **Corpo no formato exato da Cloud API** (`montarCorpoDeTexto`, `montarCorpoDeBotoes`, `montarCorpoDeLista`), com os limites da documentação oficial conferidos antes do envio (`ErroDeLimiteDoWhatsapp`): texto até 4096 caracteres; botões de 1 a 3, título até 20, id até 256, ids e títulos únicos, corpo até 1024; lista com até 10 seções e 10 linhas no total, título de linha e de seção até 24, descrição até 72, id da linha até 200 (únicos), texto do botão até 20, corpo até 4096.
- **Adaptador único** (`criarCanalHttpDaCloudApi`): `POST {WHATSAPP_API_URL}/{phoneNumberId}/messages` com `Authorization: Bearer {WHATSAPP_TOKEN_ACESSO}`, lendo `messages[0].id`. No desenvolvimento a URL aponta para o simulador; em produção, para `https://graph.facebook.com/<versão>` com o token real. **Não existe adaptador separado** para a Meta ou para o simulador: só a configuração muda. Erro HTTP vira `ErroDeEnvioDoWhatsapp` com o status e a mensagem da Meta, nunca o token.
- **Fila `envio-whatsapp`**, separada da fila do webhook: falha ou lentidão da Meta não segura o processamento das mensagens recebidas, e o envio tem as próprias tentativas (5, com espera exponencial). O job leva `oficinaId`, `conversaId`, `destino`, `conteudo` (texto, botões ou lista) e o id da mensagem recebida que originou a resposta.
- **Idempotência:** o worker só enfileira resposta quando `registrarMensagemRecebida` devolve `registrada`, ou `duplicada` com a decisão ainda pendente (duplicada já decidida ou oficina desconhecida não responde). O `jobId` é determinístico, `resposta-<id da mensagem recebida>` (hífen: o BullMQ recusa `:` em ids próprios), e o job concluído fica guardado por 24h: nesse período a mesma mensagem não gera um segundo job.
- **Processador do envio**, nesta ordem: (1) confere a janela de 24h da conversa (`janelaDeAtendimentoEstaAberta`); fechada, não envia (fora da janela só template aprovado, que ainda não existe), registra um aviso e conclui o job sem erro; (2) envia pelo `CanalDeMensagens`; (3) grava em `mensagem` com `registrarMensagemEnviada(pool, oficinaId, ...)`: direção `saida`, autor `bot`, o `whatsapp_message_id` devolvido, tipo, texto (o corpo, para botões e lista), `categoria_cobranca = 'servico'` e `status_entrega = 'enviada'` (o status "sent" da Meta pode chegar antes da gravação terminar).
- **Confiabilidade do envio (issue #80):** três cuidados para que o cliente receba **exatamente uma** resposta mesmo com falhas no meio do caminho.
  1. **Decisão marcada no banco** (`mensagem.resposta_decidida_em`). Gravar a mensagem recebida e enfileirar a resposta são passos separados (Postgres e Redis): se o Redis falhasse entre os dois, a repetição do job do webhook veria a mensagem como "duplicada" e nunca responderia. Agora o worker decide a resposta quando a mensagem é `registrada` **ou** `duplicada` com `respostaPendente`, e só marca a decisão (`marcarRespostaDecidida(pool, oficinaId, mensagemId)`) depois de enfileirar, ou de decidir não responder, por exemplo com o bot pausado. Se o enfileiramento lança erro, nada é marcado e o erro sobe: o BullMQ repete e a decisão é tomada de novo. Se a decisão rodar duas vezes, o `jobId` determinístico impede a segunda resposta. Desde a #18 a decisão é um job atrasado da fila `decisao-resposta`, que marca todas as mensagens do grupo depois de enfileirar (veja "Mensagens picadas, encerramentos e limite"). A migração marcou como decididas as mensagens recebidas antes dela, para uma reentrega antiga não gerar resposta atrasada.
  2. **Id do envio guardado no job** (`whatsappMessageIdEnviado`). Se o envio desse certo e a gravação da saída falhasse, a repetição enviaria de novo. Agora, logo depois do envio, o worker grava o `whatsapp_message_id` nos dados do próprio job (`job.updateData`); numa repetição, com o id já guardado, não confere a janela nem envia: só conclui a gravação, que é idempotente (`ON CONFLICT` no `whatsapp_message_id`).
  3. **Erros definitivos** (`apps/worker/src/erros-de-envio.ts`). Limite do WhatsApp estourado (`ErroDeLimiteDoWhatsapp`) e HTTP 400 não se resolvem com o tempo: viram `UnrecoverableError` do BullMQ, o job acaba na primeira tentativa e o motivo vai para o log. Rede, tempo limite, 401, 403, 429 e 5xx continuam com as tentativas e a espera exponencial, porque podem se resolver (configuração corrigida, limite de taxa, instabilidade). A classificação fica no worker: o pacote `whatsapp` não depende do BullMQ.
  - **O que ainda pode duplicar:** se o envio der certo e o próprio Redis falhar ao guardar o id no job, a repetição envia de novo. É uma janela bem menor que a anterior (só o Redis, logo depois do envio) e só fecharia de vez com um id de idempotência aceito pela Meta, que a Cloud API não oferece.

### Simulador do WhatsApp (`apps/simulador`, só desenvolvimento)

Faz os dois papéis da Meta, tudo em memória, escutando só em `127.0.0.1`:

- **Imita a Cloud API:** `POST /v23.0/:phoneNumberId/messages` confere o Bearer (`WHATSAPP_TOKEN_ACESSO`), valida o corpo, gera `wamid.simulador-<uuid>` e responde como a Meta (`messaging_product`, `contacts`, `messages[0].id`).
- **Imita os webhooks da Meta:** a página pede ao servidor, e **o servidor** monta o payload no formato exato da Meta, assina com `WHATSAPP_SEGREDO_APP` e faz o POST no webhook da API (`SIMULADOR_URL_WEBHOOK`). O segredo nunca vai ao navegador. Cliques em botão e lista saem como `interactive.button_reply` e `interactive.list_reply`, com `context.id` da mensagem do bot.
- **Status de entrega:** depois de cada mensagem do bot, manda ao webhook `sent`, `delivered` e `read`, um por segundo (desligável na página).
- **Página** em HTML, CSS e JavaScript puros, atualizada por Server-Sent Events: conversa com aparência de chat, horário, status das mensagens do bot, botões e listas clicáveis, erro do webhook em destaque (ex.: 401 por segredo errado) e botão para limpar a conversa.

**Como usar:**

1. No `.env`: `WHATSAPP_API_URL=http://127.0.0.1:3100/v23.0` e `WHATSAPP_TOKEN_ACESSO` com qualquer texto (veja o `.env.example`).
2. Dê um `phone_number_id` a uma oficina ativa: `UPDATE oficina SET whatsapp_phone_number_id = 'simulador-oficina-1' WHERE id = '<id da oficina>';`
3. Em três terminais: `pnpm api:dev`, `pnpm worker:dev` e `pnpm simulador:dev`.
4. Abra `http://127.0.0.1:3100`, confira o `phone_number_id` e o telefone, e converse. Digite `oi` para abrir o menu do bot.

## WhatsApp Cloud API: pontos importantes

- API oficial da Meta (Cloud API). Bibliotecas não oficiais (Baileys, whatsapp-web.js) foram descartadas por risco de banimento do número.
- **Janela de 24h:** depois que o cliente escreve, a resposta é livre por 24h. Fora dela, só templates aprovados.
- **Cobrança por mensagem enviada** (categorias serviço, utilidade, marketing, autenticação). Desde outubro de 2026, as mensagens de serviço também são cobradas, com 1.000 gratuitas por número por mês. Marketing é a mais cara. Confira a tabela oficial antes de definir preços.
- **Qualidade do número:** a Meta avalia bloqueios e denúncias. Nota baixa reduz o limite de envio. Cuidado com lembretes de marketing.
- **Multi-oficina:** cada oficina conecta o próprio número (Embedded Signup). O app é inscrito nos webhooks da WABA de cada oficina.
- **Números brasileiros e o nono dígito:** contas antigas podem ter o `wa_id` sem o 9. Use o `wa_id` que chega no webhook como fonte da verdade.

## LLM (V2)

- Não é obrigatório no MVP: o bot funciona com menus, botões e listas.
- Entra como **fallback** para texto livre e áudio (com transcrição antes).
- Usa **tool calling**: o modelo pede uma ferramenta (`consultarPrecoServico`, `consultarEstoquePneu`, `listarHorariosDisponiveis`, `criarAgendamento`, `encaminharParaMecanico`) e o código executa.
- **O LLM nunca é fonte de preço, prazo ou diagnóstico.** Valores vêm sempre do banco. Ações sensíveis (criar agendamento) só depois de confirmação por botão.
- Provedor atrás de uma interface própria (ex.: `ServicoDeInterpretacao`), para trocar de provedor por configuração.

## Orçamento

- Campos **Valor** e **Descrição** no card de agendamento, preenchidos pelo mecânico.
- "Enviar orçamento" gera um **PDF com a logo da oficina**, salva no storage e o bot envia numa mensagem interativa com os botões **Aprovar / Recusar** (documento no cabeçalho). Fora da janela de 24h, usa template aprovado.
- A resposta do cliente chega pelo webhook e atualiza o status do orçamento.

## LGPD

- **Princípio da necessidade:** o bot pede só o necessário. Telefone e nome do perfil já vêm no webhook. Pede serviço/problema, modelo e ano do veículo, data e horário. Placa, fotos e endereço, só se precisar. Não pede CPF, e-mail, RG ou data de nascimento.
- A **oficina é a controladora** dos dados dos clientes dela; o OficinaBot é o **operador**.
- Link da política de privacidade na primeira mensagem do bot.
- Prazo de retenção definido e exclusão/anonimização a pedido (`cliente.anonimizado_em`).
- Acesso por perfil (o mecânico não vê relatórios nem a base inteira).

## Situação da conta Meta

- O portfólio de negócios e o app da Meta usados nos testes estão no nome de Dandara Carvalho dos Santos.
- O perfil do Facebook do Caíque está com "acesso à publicidade restrito" (há uma conta de anúncios de 2021 desativada) e não consegue criar portfólio. Há um caso aberto com o suporte da Meta.
- Por isso, o desenvolvimento começa com o simulador.

## Ambiente local

- Infraestrutura em containers (Docker Compose): Postgres, Redis, SeaweedFS (modo `mini`, que já cria o bucket do `S3_BUCKET`). Painel admin do SeaweedFS em `http://localhost:12535` (usuário `admin`, senha = `S3_SECRET_KEY`).
- Subir e migrar: copiar `.env.example` para `.env` e preencher, depois `pnpm install`, `pnpm infra:subir` e `pnpm banco:migrar`.
- Rodar: `pnpm api:dev` e `pnpm worker:dev` (cada um num terminal, com recarga automática). Testes: `pnpm testar`; tipos: `pnpm verificar-tipos`.
- Scripts de instalação de dependências ficam bloqueados por padrão no pnpm; as decisões ficam em `allowBuilds` no `pnpm-workspace.yaml` (o `msgpackr-extract`, acelerador opcional do BullMQ, está negado: o binário pré-compilado já vem num pacote à parte).
- No Windows, se o Redis ou outro container parar de responder pelo `localhost` (a conexão fecha na hora) depois de o computador suspender, recrie o container: `docker compose up -d --force-recreate redis`.
- Código rodando direto na máquina (hot reload e debug mais simples).
- **Só a própria máquina acessa os serviços:** o docker-compose publica as portas em `127.0.0.1` (Postgres, Redis e S3, além do painel do SeaweedFS), e a API escuta em `127.0.0.1` por padrão (`API_HOST`). Em rede compartilhada, outro aparelho não alcança o banco, a fila (o Redis não tem senha) nem a API. Para expor a API em deploy ou container, use `API_HOST=0.0.0.0`.
- Webhook real exige URL pública HTTPS: usar túnel (cloudflared quick tunnel, gratuito, com URL que muda a cada execução): `cloudflared tunnel --url http://127.0.0.1:3000`. Funciona com as portas restritas, porque o túnel roda na mesma máquina.
- `.env` fora do Git; `.env.example` versionado só com os nomes das variáveis.
