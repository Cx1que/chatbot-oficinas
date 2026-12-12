-- Up Migration

-- Catálogo de serviços (issues #24 a #27).

-- A mesma oficina não ativa o mesmo modelo do catálogo duas vezes.
CREATE UNIQUE INDEX idx_servico_oficina_padrao_unico ON servico (oficina_id, servico_padrao_id) WHERE servico_padrao_id IS NOT NULL;
-- A oficina não tem dois serviços com o mesmo nome (o bot lista os serviços pelo nome).
CREATE UNIQUE INDEX idx_servico_oficina_nome_unico ON servico (oficina_id, lower(nome));
-- O catálogo padrão não repete nome dentro do nicho.
CREATE UNIQUE INDEX idx_servico_padrao_nicho_nome_unico ON servico_padrao (nicho, lower(nome));

-- Catálogo padrão. Tipo de preço e duração são só sugestão; preço nunca existe no padrão.
-- Nome até 24 e descrição até 72 caracteres: limites da linha de lista do WhatsApp.
INSERT INTO servico_padrao (nicho, nome, descricao, tipo_preco, duracao_estimada_minutos) VALUES
    ('mecanica', 'Troca de óleo e filtro',   'Troca do óleo do motor e do filtro de óleo, conforme o manual', 'fixo', 30),
    ('mecanica', 'Troca de filtro de ar',    'Substituição do filtro de ar do motor',                          'fixo', 15),
    ('mecanica', 'Filtro de combustível',    'Troca do filtro de combustível para proteger a injeção',         'fixo', 30),
    ('mecanica', 'Alinhamento',              'Ajuste da geometria da suspensão para o carro andar reto',       'fixo', 40),
    ('mecanica', 'Revisão preventiva',       'Checagem de fluidos, freios, suspensão e itens de segurança',    'a_partir_de', 120),
    ('mecanica', 'Pastilhas de freio',       'Troca das pastilhas de freio dianteiras ou traseiras',           'a_partir_de', 60),
    ('mecanica', 'Troca de discos de freio', 'Substituição dos discos de freio, com pastilhas se preciso',     'a_partir_de', 90),
    ('mecanica', 'Troca de fluido de freio', 'Troca do fluido de freio e sangria do sistema',                  'fixo', 40),
    ('mecanica', 'Troca de bateria',         'Teste da bateria e do alternador e troca da bateria',            'a_partir_de', 20),
    ('mecanica', 'Troca de amortecedores',   'Substituição dos amortecedores e revisão da suspensão',          'a_partir_de', 120),
    ('mecanica', 'Troca de correia dentada', 'Troca da correia dentada e do tensor no prazo do fabricante',    'a_partir_de', 180),
    ('mecanica', 'Troca de velas',           'Substituição das velas de ignição',                              'a_partir_de', 45),
    ('mecanica', 'Limpeza de bicos',         'Limpeza e teste dos bicos injetores',                            'fixo', 60),
    ('mecanica', 'Higienização do ar',       'Limpeza do ar-condicionado e troca do filtro de cabine',         'fixo', 40),
    ('mecanica', 'Diagnóstico com scanner',  'Leitura das falhas da central eletrônica com scanner',           'fixo', 30),
    ('mecanica', 'Avaliação de ruído/falha', 'Avaliação de barulho, vibração ou falha para orçar o reparo',    'sob_avaliacao', 60),
    ('mecanica', 'Troca de embreagem',       'Troca do kit de embreagem: disco, platô e rolamento',            'sob_avaliacao', 240),
    ('borracharia', 'Conserto de pneu',         'Reparo de furo no pneu com remendo ou macarrão',              'fixo', 30),
    ('borracharia', 'Calibragem',               'Calibragem dos pneus na pressão indicada pelo fabricante',    'fixo', 10),
    ('borracharia', 'Nitrogênio nos pneus',     'Enchimento dos pneus com nitrogênio',                         'fixo', 10),
    ('borracharia', 'Balanceamento',            'Balanceamento das rodas para evitar vibração no volante',     'fixo', 15),
    ('borracharia', 'Montagem e troca de pneu', 'Desmontagem do pneu velho e montagem do novo na roda',        'fixo', 20),
    ('borracharia', 'Rodízio de pneus',         'Troca da posição dos pneus para gastarem por igual',          'fixo', 30),
    ('borracharia', 'Troca de válvula',         'Substituição do bico (válvula) do pneu',                      'fixo', 15),
    ('borracharia', 'Vulcanização',             'Reparo de cortes e rasgos maiores no pneu, após avaliação',   'sob_avaliacao', 60),
    ('borracharia', 'Desempeno de roda',        'Correção de roda empenada, após avaliação do estrago',        'sob_avaliacao', 60),
    ('borracharia', 'Socorro no local',         'Atendimento no local para troca ou conserto de pneu',         'a_partir_de', 30);

-- Down Migration

-- Remove exatamente os registros acima. Serviços de oficina ativados a partir deles
-- continuam existindo (com os próprios dados), só perdem o vínculo com o modelo.
CREATE TEMPORARY TABLE catalogo_desta_migracao (nicho nicho_oficina, nome TEXT) ON COMMIT DROP;
INSERT INTO catalogo_desta_migracao (nicho, nome) VALUES
        ('mecanica', 'Troca de óleo e filtro'), ('mecanica', 'Troca de filtro de ar'),
        ('mecanica', 'Filtro de combustível'), ('mecanica', 'Alinhamento'), ('mecanica', 'Revisão preventiva'),
        ('mecanica', 'Pastilhas de freio'), ('mecanica', 'Troca de discos de freio'), ('mecanica', 'Troca de fluido de freio'),
        ('mecanica', 'Troca de bateria'), ('mecanica', 'Troca de amortecedores'), ('mecanica', 'Troca de correia dentada'),
        ('mecanica', 'Troca de velas'), ('mecanica', 'Limpeza de bicos'), ('mecanica', 'Higienização do ar'),
        ('mecanica', 'Diagnóstico com scanner'), ('mecanica', 'Avaliação de ruído/falha'), ('mecanica', 'Troca de embreagem'),
        ('borracharia', 'Conserto de pneu'), ('borracharia', 'Calibragem'), ('borracharia', 'Nitrogênio nos pneus'),
        ('borracharia', 'Balanceamento'), ('borracharia', 'Montagem e troca de pneu'), ('borracharia', 'Rodízio de pneus'),
        ('borracharia', 'Troca de válvula'), ('borracharia', 'Vulcanização'), ('borracharia', 'Desempeno de roda'),
        ('borracharia', 'Socorro no local');

UPDATE servico SET servico_padrao_id = NULL
WHERE servico_padrao_id IN (
    SELECT servico_padrao.id FROM servico_padrao JOIN catalogo_desta_migracao USING (nicho, nome)
);

DELETE FROM servico_padrao
WHERE id IN (
    SELECT servico_padrao.id FROM servico_padrao JOIN catalogo_desta_migracao USING (nicho, nome)
);

DROP INDEX idx_servico_padrao_nicho_nome_unico;
DROP INDEX idx_servico_oficina_nome_unico;
DROP INDEX idx_servico_oficina_padrao_unico;
