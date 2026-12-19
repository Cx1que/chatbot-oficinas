-- =====================================================================
-- Modelo inicial do banco - Chatbot WhatsApp para oficinas e borracharias
-- PostgreSQL 15+
-- Convenções:
--   * Toda tabela de negócio tem oficina_id (isolamento multi-tenant)
--   * Valores em dinheiro em centavos (INTEGER), nunca FLOAT
--   * Datas/horas em TIMESTAMPTZ (com fuso)
-- =====================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto; -- gen_random_uuid()

-- ---------------------------------------------------------------------
-- Tipos enumerados
-- ---------------------------------------------------------------------
CREATE TYPE nicho_oficina          AS ENUM ('mecanica', 'borracharia');
CREATE TYPE perfil_usuario         AS ENUM ('super_admin', 'dono', 'mecanico');
CREATE TYPE tipo_preco_servico     AS ENUM ('fixo', 'a_partir_de', 'sob_avaliacao');
CREATE TYPE status_agendamento     AS ENUM ('agendado', 'confirmado', 'em_andamento', 'aguardando_aprovacao', 'concluido', 'cancelado', 'nao_compareceu');
CREATE TYPE origem_agendamento     AS ENUM ('bot', 'painel');
CREATE TYPE status_orcamento       AS ENUM ('rascunho', 'enviado', 'aprovado', 'recusado');
CREATE TYPE direcao_mensagem       AS ENUM ('entrada', 'saida');
CREATE TYPE autor_mensagem         AS ENUM ('cliente', 'bot', 'humano');
CREATE TYPE categoria_cobranca     AS ENUM ('servico', 'utilidade', 'marketing', 'autenticacao', 'gratuita');
CREATE TYPE status_entrega         AS ENUM ('enviada', 'entregue', 'lida', 'falhou');

-- ---------------------------------------------------------------------
-- Oficina (o seu cliente / tenant)
-- ---------------------------------------------------------------------
CREATE TABLE oficina (
    id                              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    nome                            TEXT NOT NULL,
    nicho                           nicho_oficina NOT NULL,
    endereco                        TEXT,
    formas_pagamento                TEXT,
    logo_url                        TEXT,
    capacidade_atendimentos_simultaneos INTEGER NOT NULL DEFAULT 1
        CONSTRAINT oficina_capacidade_atendimentos_pelo_menos_um CHECK (capacidade_atendimentos_simultaneos >= 1), -- CHECK veio na #30; o máximo (20) fica no core
    fuso_horario                    TEXT NOT NULL DEFAULT 'America/Sao_Paulo', -- veio na #89; IANA, só fusos do Brasil (lista no core)
    bot_ativo                       BOOLEAN NOT NULL DEFAULT TRUE,  -- false pausa o bot da oficina inteira (#34)
    -- Mensagens padrão personalizáveis (vieram na #34); null = texto padrão do fluxo
    mensagem_boas_vindas            TEXT,
    mensagem_fora_do_horario        TEXT,
    mensagem_atendimento_humano     TEXT,
    aviso_fora_do_horario_ativo     BOOLEAN NOT NULL DEFAULT TRUE, -- false: sem aviso de fechado (#17)
    -- Respostas do bot por conversa; a última encaminha para a oficina (#18)
    limite_respostas_bot_por_conversa INTEGER NOT NULL DEFAULT 30
                                    CHECK (limite_respostas_bot_por_conversa BETWEEN 5 AND 100),
    -- Dados da conexão com a Cloud API
    whatsapp_numero_exibicao        TEXT,
    whatsapp_phone_number_id        TEXT UNIQUE,
    whatsapp_business_account_id    TEXT,
    ativa                           BOOLEAN NOT NULL DEFAULT TRUE,
    criado_em                       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------
-- Usuários do painel (super admin, dono, mecânico)
-- ---------------------------------------------------------------------
CREATE TABLE usuario (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    oficina_id      UUID REFERENCES oficina(id),          -- NULL para super_admin
    nome            TEXT NOT NULL,
    email           TEXT NOT NULL UNIQUE,
    senha_hash      TEXT NOT NULL,
    perfil          perfil_usuario NOT NULL,
    ativo           BOOLEAN NOT NULL DEFAULT TRUE,
    criado_em       TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT usuario_oficina_obrigatoria
        CHECK (perfil = 'super_admin' OR oficina_id IS NOT NULL)
);

-- ---------------------------------------------------------------------
-- Agenda: horário de funcionamento e bloqueios
-- ---------------------------------------------------------------------
CREATE TABLE horario_funcionamento (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    oficina_id      UUID NOT NULL REFERENCES oficina(id),
    dia_semana      SMALLINT NOT NULL CHECK (dia_semana BETWEEN 0 AND 6), -- 0 = domingo
    hora_abertura   TIME NOT NULL,
    hora_fechamento TIME NOT NULL,
    CHECK (hora_fechamento > hora_abertura)
);

CREATE TABLE bloqueio_agenda (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    oficina_id      UUID NOT NULL REFERENCES oficina(id),
    inicio          TIMESTAMPTZ NOT NULL,
    fim             TIMESTAMPTZ NOT NULL,
    motivo          TEXT,                                   -- feriado, folga...
    CHECK (fim > inicio)
);

-- ---------------------------------------------------------------------
-- Catálogo de serviços
-- ---------------------------------------------------------------------
-- Catálogo padrão por nicho (mantido por você, no super admin)
CREATE TABLE servico_padrao (
    id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    nicho                       nicho_oficina NOT NULL,
    nome                        TEXT NOT NULL,
    descricao                   TEXT,
    tipo_preco                  tipo_preco_servico NOT NULL,
    duracao_estimada_minutos    INTEGER
);

-- Serviços da oficina (ativados do padrão ou criados por ela)
CREATE TABLE servico (
    id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    oficina_id                  UUID NOT NULL REFERENCES oficina(id),
    servico_padrao_id           UUID REFERENCES servico_padrao(id), -- NULL = criado pela oficina
    nome                        TEXT NOT NULL,
    descricao                   TEXT,
    tipo_preco                  tipo_preco_servico NOT NULL,
    preco_centavos              INTEGER CHECK (preco_centavos >= 0), -- NULL quando sob_avaliacao
    duracao_estimada_minutos    INTEGER,
    ativo                       BOOLEAN NOT NULL DEFAULT TRUE,
    CHECK (tipo_preco = 'sob_avaliacao' OR preco_centavos IS NOT NULL)
);

-- ---------------------------------------------------------------------
-- Estoque de pneus (borracharia)
-- Medida separada em colunas para busca exata: 175/65 R14
-- ---------------------------------------------------------------------
CREATE TABLE pneu_estoque (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    oficina_id          UUID NOT NULL REFERENCES oficina(id),
    largura             SMALLINT NOT NULL,   -- 175
    perfil              SMALLINT NOT NULL,   -- 65
    aro                 SMALLINT NOT NULL,   -- 14
    marca               TEXT,
    preco_centavos      INTEGER NOT NULL CHECK (preco_centavos >= 0),
    quantidade          INTEGER NOT NULL DEFAULT 0 CHECK (quantidade >= 0),
    atualizado_em       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------
-- Clientes finais (motoristas) e veículos
-- Somente dados necessários (LGPD - princípio da necessidade)
-- ---------------------------------------------------------------------
CREATE TABLE cliente (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    oficina_id          UUID NOT NULL REFERENCES oficina(id),
    telefone_whatsapp   TEXT NOT NULL,           -- wa_id recebido no webhook
    nome                TEXT,                    -- nome do perfil ou informado
    criado_em           TIMESTAMPTZ NOT NULL DEFAULT now(),
    anonimizado_em      TIMESTAMPTZ,             -- preenchido ao atender pedido de exclusão
    UNIQUE (oficina_id, telefone_whatsapp)
);

CREATE TABLE veiculo (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    oficina_id      UUID NOT NULL REFERENCES oficina(id),
    cliente_id      UUID NOT NULL REFERENCES cliente(id),
    modelo          TEXT NOT NULL,
    ano             SMALLINT,
    placa           TEXT,                        -- opcional
    criado_em       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------
-- Agendamentos (o "card") e orçamento
-- ---------------------------------------------------------------------
CREATE TABLE agendamento (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    oficina_id              UUID NOT NULL REFERENCES oficina(id),
    cliente_id              UUID NOT NULL REFERENCES cliente(id),
    veiculo_id              UUID REFERENCES veiculo(id),
    servico_id              UUID REFERENCES servico(id),
    inicio                  TIMESTAMPTZ NOT NULL,
    fim                     TIMESTAMPTZ NOT NULL,
    status                  status_agendamento NOT NULL DEFAULT 'agendado',
    origem                  origem_agendamento NOT NULL,
    descricao_problema      TEXT,                -- resumo gerado pelo LLM / digitado
    criado_em               TIMESTAMPTZ NOT NULL DEFAULT now(),
    atualizado_em           TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (fim > inicio)
);

-- Fotos/arquivos que o cliente mandou e que pertencem ao card
CREATE TABLE anexo_agendamento (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    oficina_id          UUID NOT NULL REFERENCES oficina(id),
    agendamento_id      UUID NOT NULL REFERENCES agendamento(id),
    arquivo_url         TEXT NOT NULL,           -- caminho no storage de objetos
    tipo_conteudo       TEXT,                    -- image/jpeg, audio/ogg...
    criado_em           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE orcamento (
    id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    oficina_id                  UUID NOT NULL REFERENCES oficina(id),
    agendamento_id              UUID NOT NULL UNIQUE REFERENCES agendamento(id), -- 1 orçamento por card
    valor_centavos              INTEGER NOT NULL CHECK (valor_centavos >= 0),
    descricao                   TEXT NOT NULL,
    status                      status_orcamento NOT NULL DEFAULT 'rascunho',
    pdf_url                     TEXT,
    preenchido_por_usuario_id   UUID REFERENCES usuario(id),
    enviado_em                  TIMESTAMPTZ,
    respondido_em               TIMESTAMPTZ
);

-- ---------------------------------------------------------------------
-- Conversas e mensagens do WhatsApp
-- ---------------------------------------------------------------------
CREATE TABLE conversa (
    id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    oficina_id                  UUID NOT NULL REFERENCES oficina(id),
    cliente_id                  UUID NOT NULL REFERENCES cliente(id),
    etapa_atual                 TEXT,            -- ex.: 'escolhendo_horario'
    contexto_etapa              JSONB NOT NULL DEFAULT '{}'::jsonb, -- dados parciais do fluxo
    atendida_por_humano         BOOLEAN NOT NULL DEFAULT FALSE,
    usuario_responsavel_id      UUID REFERENCES usuario(id),
    quantidade_respostas_bot    INTEGER NOT NULL DEFAULT 0, -- respostas enfileiradas; zera no recomeço (#18)
    janela_atendimento_expira_em TIMESTAMPTZ,    -- última msg do cliente + 24h
    ultima_mensagem_em          TIMESTAMPTZ,
    aviso_fora_do_horario_em    TIMESTAMPTZ,     -- último aviso de fechado (#17); repete depois de 12h
    encerrada_em                TIMESTAMPTZ,
    criado_em                   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE mensagem (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    oficina_id              UUID NOT NULL REFERENCES oficina(id),
    conversa_id             UUID NOT NULL REFERENCES conversa(id),
    whatsapp_message_id     TEXT NOT NULL UNIQUE, -- idempotência: ignora webhook repetido
    direcao                 direcao_mensagem NOT NULL,
    autor                   autor_mensagem NOT NULL,
    tipo                    TEXT NOT NULL,        -- text, interactive, image, audio, document...
    conteudo_texto          TEXT,                 -- texto ou transcrição do áudio
    midia_url               TEXT,
    categoria_cobranca      categoria_cobranca,   -- só para mensagens de saída
    status_entrega          status_entrega,
    criado_em               TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Acrescentado na issue #13 (migração agendamento-mensagem-confirmacao): a mensagem do clique em
-- "Confirmar" que criou o agendamento pelo bot. UNIQUE: a repetição do job não grava outro.
-- Depois de mensagem porque a referencia; null nos agendamentos do painel.
ALTER TABLE agendamento ADD COLUMN mensagem_confirmacao_id UUID UNIQUE REFERENCES mensagem(id) ON DELETE SET NULL;

-- ---------------------------------------------------------------------
-- Índices principais
-- ---------------------------------------------------------------------
CREATE INDEX idx_agendamento_oficina_inicio  ON agendamento (oficina_id, inicio);
CREATE INDEX idx_agendamento_oficina_status  ON agendamento (oficina_id, status);
CREATE INDEX idx_servico_oficina_ativo       ON servico (oficina_id) WHERE ativo;
CREATE INDEX idx_pneu_medida                 ON pneu_estoque (oficina_id, largura, perfil, aro);
-- Acrescentado na issue #28 (migração pneu-medida-marca-unica): mesma medida e marca
-- uma vez por oficina; marca sem diferenciar maiúsculas e marca nula conta como uma marca.
CREATE UNIQUE INDEX idx_pneu_medida_marca_unica ON pneu_estoque (oficina_id, largura, perfil, aro, COALESCE(lower(marca), ''));
CREATE INDEX idx_veiculo_cliente             ON veiculo (cliente_id);
CREATE INDEX idx_conversa_oficina_cliente    ON conversa (oficina_id, cliente_id);
CREATE INDEX idx_mensagem_conversa_data      ON mensagem (conversa_id, criado_em);
CREATE INDEX idx_mensagem_cobranca           ON mensagem (oficina_id, criado_em) WHERE direcao = 'saida';
