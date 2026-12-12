# Checklist de funcionalidades

Cada item corresponde a uma issue no GitHub (número entre parênteses). **MVP** = primeira versão, para validar com as oficinas. **V2** = depois da validação.

## MVP

### Base técnica

- [ ] Criar migração inicial do banco (schema do MVP) (#1)
- [ ] Webhook + fila + idempotência (#2)
- [ ] Isolamento por oficina (multi-tenant) (#3)
- [ ] Backups automáticos (#4)
- [ ] Monitoramento com alerta se o bot cair (#5)
- [ ] Termos de uso e política de privacidade (LGPD) (#6)

### Acesso e perfis

- [ ] Login do dono da oficina (#7)
- [ ] Recuperação de senha (#8)
- [ ] Perfil de super admin (#9)

### Chatbot (WhatsApp)

- [ ] Menu inicial com botões (#10)
- [ ] Listagem de serviços e preços (#11)
- [ ] Consulta de pneu por medida (#12)
- [ ] Agendamento pelo bot (#13)
- [ ] Coleta de dados do veículo e do problema, com fotos (#14)
- [ ] Informações da oficina (#15)
- [ ] Passar a conversa para o humano, com o bot pausado (#16)
- [ ] Resposta fora do horário de funcionamento (#17)
- [ ] Debounce e controle de mensagens (#18)

### Painel do dono da oficina

- [ ] Tela Hoje: agendamentos do dia (#19)
- [ ] Tela Hoje: pendências (#20)
- [ ] Lista de conversas com o histórico (#21)
- [ ] Botões assumir e devolver ao bot (#22)
- [ ] Responder pelo painel (#23)
- [ ] Catálogo pré-cadastrado por nicho (#24)
- [ ] Editar serviço: ativar, preço e duração (#25)
- [ ] Tipo de preço: fixo, a partir de, sob avaliação (#26)
- [ ] Criar serviço próprio (#27)
- [x] Cadastro de pneus por medida (#28)
- [ ] Horário de funcionamento e intervalos (#29)
- [ ] Capacidade de atendimentos simultâneos (#30)
- [ ] Visão de agenda por dia e semana (#31)
- [ ] Bloquear dias e horários (#32)
- [ ] Cadastro automático de clientes a partir do WhatsApp (#33)
- [ ] Configurações: dados da oficina, mensagens padrão e pausar bot (#34)
- [ ] Conectar o número de WhatsApp (Embedded Signup) (#35)

### Painel super admin

- [ ] Cadastro e ativação de oficinas (#36)
- [ ] Status de conexão de cada número (#37)
- [ ] Logs de erros e falhas de envio (#38)

## V2

### Base técnica

- [ ] Exclusão ou anonimização dos dados do cliente a pedido (#39)

### Acesso e perfis

- [ ] Perfil de funcionário/mecânico (#40)
- [ ] Login por código no WhatsApp, sem senha (#41)

### Chatbot (WhatsApp)

- [ ] LLM para texto livre e transcrição de áudio (#42)
- [ ] Envio do orçamento em PDF com botões Aprovar / Recusar (#43)
- [ ] Avisos de 'carro pronto' e lembrete do agendamento (#44)
- [ ] Lembrete de revisão (#45)
- [ ] Pesquisa de satisfação depois do serviço (#46)

### Painel do dono da oficina

- [ ] Tela Hoje: carros em serviço agora (#47)
- [ ] Notificação no celular quando precisar do dono (#48)
- [ ] LLM sugere a descrição do serviço (#49)
- [ ] Baixa automática de estoque ao concluir a OS (#50)
- [ ] Seção Orçamento no card de agendamento (#51)
- [ ] Botão Enviar orçamento (gera PDF) (#52)
- [ ] Status do orçamento no card (#53)
- [ ] Upload da logo em Configurações (#54)
- [ ] Quadro de status da OS (#55)
- [ ] Descrição da OS pré-preenchida pelo LLM (#56)
- [ ] Itens do orçamento (peças + mão de obra) (#57)
- [ ] Mudança de status dispara mensagem automática (#58)
- [ ] Histórico por placa (#59)
- [ ] Relatório: atendimentos bot × humano (#60)
- [ ] Relatório: agendamentos, orçamentos aprovados e faturamento estimado (#61)
- [ ] Relatório: clientes que voltaram pelos lembretes (#62)

### Painel super admin

- [ ] Custo de mensagens e de IA por oficina (#63)
- [ ] Cobrança das mensalidades (gateway de pagamento) (#64)
- [ ] Editar o catálogo padrão por nicho (#65)

## Ponto em aberto

O orçamento está no card de agendamento (campos Valor e Descrição) e também aparece na seção de ordens de serviço (V2). Falta decidir se a OS existe separada ou se o card de agendamento vira a própria OS.
