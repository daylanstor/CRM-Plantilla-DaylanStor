-- Subir campaña: testeo (creativo nuevo) vs escala (reusa el Post ID ganador para conservar likes y comentarios).
ALTER TABLE meta_campaigns ADD COLUMN IF NOT EXISTS purpose text NOT NULL DEFAULT 'TEST';
ALTER TABLE meta_campaigns ADD COLUMN IF NOT EXISTS post_id text;
ALTER TABLE meta_campaigns ADD COLUMN IF NOT EXISTS source_campaign_id uuid;
ALTER TABLE meta_campaign_presets ADD COLUMN IF NOT EXISTS purpose text NOT NULL DEFAULT 'TEST';
