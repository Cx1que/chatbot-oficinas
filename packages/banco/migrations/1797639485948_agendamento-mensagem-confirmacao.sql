-- Up Migration

-- Agendamento pelo bot (issue #13): a mensagem do cliente (o clique em "Confirmar") que criou o
-- agendamento. UNIQUE: a mesma mensagem nunca cria dois agendamentos, e a repetição do job de
-- decisão encontra o agendamento já criado. ON DELETE SET NULL: apagar mensagens (LGPD) não
-- apaga nem trava o agendamento.
ALTER TABLE agendamento
    ADD COLUMN mensagem_confirmacao_id UUID UNIQUE REFERENCES mensagem(id) ON DELETE SET NULL;

-- Down Migration

ALTER TABLE agendamento DROP COLUMN mensagem_confirmacao_id;
