-- Up Migration

-- Limite de respostas do bot por conversa (issue #18). conversa.quantidade_respostas_bot conta as
-- respostas enfileiradas; na penúltima o bot avisa que vai chamar alguém da oficina e, a partir
-- do limite, não responde mais. Zera quando a conversa recomeça (mais de 12h sem mensagem).
ALTER TABLE oficina
    ADD COLUMN limite_respostas_bot_por_conversa INTEGER NOT NULL DEFAULT 30
        CHECK (limite_respostas_bot_por_conversa BETWEEN 5 AND 100);

-- Down Migration

ALTER TABLE oficina DROP COLUMN limite_respostas_bot_por_conversa;
