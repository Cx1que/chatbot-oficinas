-- Up Migration

-- A oficina pode atuar em mais de um nicho (ex.: mecânica e borracharia).
-- oficina.nicho (um valor) vira oficina.nichos (lista com pelo menos um).
ALTER TABLE oficina ADD COLUMN nichos nicho_oficina[];
UPDATE oficina SET nichos = ARRAY[nicho];
ALTER TABLE oficina ALTER COLUMN nichos SET NOT NULL;
ALTER TABLE oficina ADD CONSTRAINT oficina_nichos_pelo_menos_um CHECK (cardinality(nichos) >= 1);
ALTER TABLE oficina DROP COLUMN nicho;

-- Down Migration

-- Volta para um nicho só: fica o primeiro da lista.
ALTER TABLE oficina ADD COLUMN nicho nicho_oficina;
UPDATE oficina SET nicho = nichos[1];
ALTER TABLE oficina ALTER COLUMN nicho SET NOT NULL;
ALTER TABLE oficina DROP COLUMN nichos;
