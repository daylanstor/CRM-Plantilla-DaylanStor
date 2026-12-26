-- TikTok: campañas a WhatsApp creadas desde el CRM (solo se suben videos y la foto; el resto sale por defecto). Siempre nacen apagadas.
CREATE TABLE IF NOT EXISTS tiktok_campaigns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  advertiser_id text NOT NULL,
  daily_budget numeric(10,2) NOT NULL,
  currency text,
  message text NOT NULL,                      -- texto que se lee sobre el video
  status text NOT NULL DEFAULT 'CREATING',    -- CREATING · BUILDING · PAUSED · ACTIVE · ERROR
  error text,
  request_id text NOT NULL,                   -- evita duplicar la campaña si se reintenta
  card_image_id text, card_id text, card_thumb text,   -- foto (tarjeta de visualización)
  tt_campaign_id text, tt_adgroup_id text, tt_ad_id text,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  activated_at timestamptz,
  activated_by text
);
CREATE INDEX IF NOT EXISTS tiktok_campaigns_created_idx ON tiktok_campaigns (created_at DESC);
CREATE TABLE IF NOT EXISTS tiktok_videos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id uuid NOT NULL REFERENCES tiktok_campaigns(id) ON DELETE CASCADE,
  name text NOT NULL,
  sha text NOT NULL,
  video_id text NOT NULL,
  cover_id text,
  thumb text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (campaign_id, sha)
);
-- Valores por defecto que el dueño puede cambiar (una sola fila).
CREATE TABLE IF NOT EXISTS tiktok_settings (
  id int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  value jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);
