-- Subir campaña: huella del video (para no repetir creativos), miniatura y configuraciones guardadas.
ALTER TABLE meta_campaigns ADD COLUMN IF NOT EXISTS media_sha text;
ALTER TABLE meta_campaigns ADD COLUMN IF NOT EXISTS media_fingerprint text;
ALTER TABLE meta_campaigns ADD COLUMN IF NOT EXISTS media_thumb text;
ALTER TABLE meta_campaigns ADD COLUMN IF NOT EXISTS ai_generated boolean NOT NULL DEFAULT false;
ALTER TABLE meta_campaigns ADD COLUMN IF NOT EXISTS repeated_media boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS meta_campaigns_sha_idx ON meta_campaigns (media_sha);

CREATE TABLE IF NOT EXISTS meta_campaign_presets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE,
  daily_budget numeric(10,2) NOT NULL,
  days int,
  age_min int NOT NULL DEFAULT 18,
  age_max int NOT NULL DEFAULT 65,
  gender text NOT NULL DEFAULT 'ALL',
  locations jsonb NOT NULL DEFAULT '[]'::jsonb,
  media_kind text NOT NULL DEFAULT 'VIDEO',
  ai_auto boolean NOT NULL DEFAULT true,
  ai_notes text NOT NULL DEFAULT '',
  is_default boolean NOT NULL DEFAULT false,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
