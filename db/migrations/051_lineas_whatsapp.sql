-- Más números de WhatsApp (de otras cuentas de YCloud). Las claves se guardan cifradas con AUTH_SECRET.
CREATE TABLE IF NOT EXISTS whatsapp_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone text NOT NULL UNIQUE,
  label text NOT NULL,
  verified_name text,
  waba_id text,
  api_key_enc text NOT NULL,
  webhook_secret_enc text,
  webhook_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- Número del negocio al que el cliente escribió por última vez (vacío = número principal).
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS business_phone text;
