-- Up Migration

-- Capacidade de atendimentos simultâneos (issue #30): a oficina atende pelo menos um carro
-- por vez. O limite máximo (20) fica só no core, para poder mudar sem migração.
ALTER TABLE oficina
    ADD CONSTRAINT oficina_capacidade_atendimentos_pelo_menos_um CHECK (capacidade_atendimentos_simultaneos >= 1);

-- Down Migration

ALTER TABLE oficina DROP CONSTRAINT oficina_capacidade_atendimentos_pelo_menos_um;
