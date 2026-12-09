# Arquitetura e decisões técnicas

Registro das decisões tomadas no planejamento do OficinaBot. Quando uma decisão mudar, atualize este arquivo e o `CLAUDE.md`.

## Visão geral

O produto tem três partes:

1. **Bot no WhatsApp** (lado do cliente final): tira dúvidas, informa preços e estoque de pneus, agenda horários e avisa quando o carro fica pronto.
2. **Painel do dono da oficina** (web/PWA, pensado para celular): agenda, conversas, serviços, pneus, clientes e configurações.
3. **Painel super admin** (dono do produto): oficinas clientes, status dos números, erros e custos.

O cliente final (motorista) **não tem login**: a "tela" dele é o próprio WhatsApp.

## Stack

- **Back-end:** Node.js + TypeScript (Fastify ou NestJS). A carga é quase toda de I/O (webhook, banco, API da Meta, LLM), o que favorece o modelo assíncrono do Node.
- **Banco:** PostgreSQL. Os dados são relacionais (oficina → cliente → veículo → agendamento).
- **Migrações:** node-pg-migrate com arquivos `.sql` puros em `packages/banco/migrations` (seções `-- Up Migration` e `-- Down Migration`). SQL puro mantém o schema legível e igual ao `docs/banco/modelo_inicial_banco.sql`, sem prender o projeto a um ORM. A migração inicial cobre só o MVP: a tabela `orcamento` (V2) entra numa migração própria, depois de decidido se a OS é separada do card.
- **Fila, debounce e locks:** Redis + BullMQ.
- **Arquivos** (fotos, áudios, PDFs, logos): storage de objetos compatível com S3 (SeaweedFS no ambiente local). O banco guarda só a URL. O MinIO era a escolha original, mas deixou de publicar imagens Docker da versão comunitária; o SeaweedFS (Apache 2.0) entrou no lugar. Como o código fala só a API S3, trocar o storage não muda o código.
- **Painel:** React (PWA).
- **Monorepo:** pnpm workspaces.

## Estrutura do repositório (planejada)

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
docs/
docker-compose.yml   postgres, redis, seaweedfs
.env.example
```

## Fluxo de uma mensagem

1. A Meta chama o webhook (`POST /webhooks/whatsapp`).
2. A API valida a assinatura (`X-Hub-Signature-256`), enfileira o evento no Redis e responde 200 na hora. A Meta exige resposta rápida e reenvia se demorar.
3. O worker processa a fila:
   - ignora mensagens já processadas (idempotência pelo `whatsapp_message_id`, que é `UNIQUE` no banco);
   - agrupa mensagens picadas do cliente (debounce de alguns segundos) e responde uma vez só;
   - ignora "ok", agradecimentos e figurinhas;
   - não responde se a conversa estiver com um humano;
   - respeita um limite de respostas do bot por conversa e, ao atingi-lo, encaminha ao dono.
4. Clique em botão ou lista → fluxo fixo no código, sem LLM. Texto livre ou áudio → LLM (V2).
5. A resposta sai como **uma** mensagem (texto completo, botões ou lista), porque cada mensagem enviada pode ser cobrada.

## Camada de serviço compartilhada

As regras de negócio ficam em `packages/core`, em funções que não sabem nada de HTTP nem de WhatsApp. Exemplo: `calcularHorariosDisponiveis(oficinaId, data, servicoId)`.

- O **endpoint** autentica, tira o `oficinaId` do token, valida os parâmetros, chama o serviço e devolve JSON.
- O **bot** descobre o `oficinaId` pelo `phone_number_id` do webhook, chama o mesmo serviço e transforma o resultado em botões ou lista.

O bot nunca chama os endpoints da API por HTTP.

## Canal de mensagens trocável e simulador

O bot fala com uma interface própria (ex.: `CanalDeMensagens`: receber e enviar), não com a Meta diretamente.

- **Agora:** um simulador local, uma tela de chat no navegador que envia ao webhook JSON no mesmo formato da Meta e mostra as respostas do bot. Também serve para demonstrar o produto para as oficinas.
- **Depois:** o adaptador da WhatsApp Cloud API, trocado por configuração.

Motivo: o acesso à Meta está pendente (veja "Situação da conta Meta"), e o desenvolvimento não pode depender disso.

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
- Código rodando direto na máquina (hot reload e debug mais simples).
- Webhook real exige URL pública HTTPS: usar túnel (cloudflared quick tunnel, gratuito, com URL que muda a cada execução).
- `.env` fora do Git; `.env.example` versionado só com os nomes das variáveis.
