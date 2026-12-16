-- Campañas de Meta creadas desde el CRM ("Subir campaña"). Siempre nacen en pausa.
CREATE TABLE IF NOT EXISTS meta_campaigns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  daily_budget numeric(10,2) NOT NULL,
  currency text,
  days int,
  age_min int NOT NULL DEFAULT 18,
  age_max int NOT NULL DEFAULT 65,
  gender text NOT NULL DEFAULT 'ALL',
  locations jsonb NOT NULL DEFAULT '[]'::jsonb,
  primary_text text NOT NULL,
  headline text,
  media_kind text NOT NULL DEFAULT 'VIDEO',
  media_name text,
  status text NOT NULL DEFAULT 'CREATING',  -- CREATING · PAUSED · ACTIVE · ERROR
  error text,
  meta_campaign_id text, meta_adset_id text, meta_creative_id text, meta_ad_id text, meta_video_id text, meta_image_hash text,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  activated_at timestamptz,
  activated_by text
);
CREATE INDEX IF NOT EXISTS meta_campaigns_created_idx ON meta_campaigns (created_at DESC);
