-- Conectar TikTok desde el CRM: App ID y Secret de la app (cifrado), token que devuelve TikTok (cifrado) y cuentas publicitarias autorizadas.
CREATE TABLE IF NOT EXISTS tiktok_auth (
  id int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  app_id text,
  app_secret_enc text,
  token_enc text,
  advertiser_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  advertiser_id text,
  connected_at timestamptz,
  connected_by text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- Llave de un solo uso para la vuelta desde TikTok (vence a los 15 minutos).
CREATE TABLE IF NOT EXISTS tiktok_oauth_states (
  state text PRIMARY KEY,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now()
);
