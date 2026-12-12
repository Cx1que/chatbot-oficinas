-- Up Migration

-- Fuso horário da oficina (issue #89), no formato IANA. O horário de funcionamento (TIME)
-- é interpretado nesse fuso. As oficinas existentes ficam com o padrão. A lista de fusos
-- aceitos (os do Brasil) fica no core.
ALTER TABLE oficina ADD COLUMN fuso_horario TEXT NOT NULL DEFAULT 'America/Sao_Paulo';

-- Down Migration

ALTER TABLE oficina DROP COLUMN fuso_horario;
