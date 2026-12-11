-- Up Migration

-- Sessões de login do painel (issue #7).
-- Cada linha é um token de renovação. O token em si nunca é gravado: só o
-- hash SHA-256 dele. A cada renovação a linha usada é revogada e outra é criada.
CREATE TABLE sessao_usuario (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    usuario_id              UUID NOT NULL REFERENCES usuario(id),
    token_renovacao_hash    TEXT NOT NULL UNIQUE,
    expira_em               TIMESTAMPTZ NOT NULL,
    criado_em               TIMESTAMPTZ NOT NULL DEFAULT now(),
    revogado_em             TIMESTAMPTZ          -- preenchido no logout, na renovação ou na detecção de reuso
);

CREATE INDEX idx_sessao_usuario_usuario ON sessao_usuario (usuario_id);

-- Down Migration

DROP TABLE sessao_usuario;
