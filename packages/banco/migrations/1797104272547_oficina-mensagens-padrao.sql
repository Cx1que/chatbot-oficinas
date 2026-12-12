-- Up Migration

-- Mensagens padrão personalizáveis da oficina (issue #34). null = o bot usa o texto padrão
-- do sistema, definido em cada fluxo: boas-vindas (#10), fora do horário (#17) e
-- atendimento humano (#16). O limite de tamanho (1024) fica no core.
ALTER TABLE oficina
    ADD COLUMN mensagem_boas_vindas TEXT,
    ADD COLUMN mensagem_fora_do_horario TEXT,
    ADD COLUMN mensagem_atendimento_humano TEXT;

-- Down Migration

ALTER TABLE oficina
    DROP COLUMN mensagem_boas_vindas,
    DROP COLUMN mensagem_fora_do_horario,
    DROP COLUMN mensagem_atendimento_humano;
