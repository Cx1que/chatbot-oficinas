-- Up Migration

-- Estoque de pneus (issue #28): a mesma oficina não cadastra duas vezes a mesma
-- medida com a mesma marca. Marca sem diferenciar maiúsculas; marca nula conta
-- como uma marca ("sem marca"), por isso o COALESCE.
CREATE UNIQUE INDEX idx_pneu_medida_marca_unica
    ON pneu_estoque (oficina_id, largura, perfil, aro, COALESCE(lower(marca), ''));

-- Down Migration

DROP INDEX idx_pneu_medida_marca_unica;
