-- Up Migration

-- Resposta fora do horário (issue #17). Quando o bot deu, nesta conversa, o aviso de que a
-- oficina está fechada. Nulo = nunca deu. O aviso só se repete mais de 12h depois.
ALTER TABLE conversa ADD COLUMN aviso_fora_do_horario_em TIMESTAMPTZ;

-- Down Migration

ALTER TABLE conversa DROP COLUMN aviso_fora_do_horario_em;
