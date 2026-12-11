-- Up Migration

-- Confiabilidade do envio (issue #80).
-- Momento em que o worker decidiu a resposta a uma mensagem recebida (enfileirou
-- a resposta ou decidiu não responder). Nulo = decisão pendente: se o webhook
-- for repetido, a mensagem vem como "duplicada" e a decisão é tomada de novo.
ALTER TABLE mensagem ADD COLUMN resposta_decidida_em TIMESTAMPTZ;

-- Mensagens recebidas antes desta migração contam como decididas: sem isso, uma
-- reentrega antiga da Meta geraria uma resposta atrasada.
UPDATE mensagem SET resposta_decidida_em = criado_em WHERE direcao = 'entrada';

-- Down Migration

ALTER TABLE mensagem DROP COLUMN resposta_decidida_em;
