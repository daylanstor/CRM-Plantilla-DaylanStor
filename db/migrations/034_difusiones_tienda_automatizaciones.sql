-- Difusiones (WhatsApp masivo con público filtrado), tienda online pública y automatizaciones internas.

CREATE TABLE IF NOT EXISTS broadcasts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  mode text NOT NULL CHECK (mode IN ('FREE','TEMPLATE')),
  message text,
  media_url text,
  template_name text,
  template_language text,
  template_image text,
  template_param text NOT NULL DEFAULT 'NONE' CHECK (template_param IN ('NONE','NOMBRE','PRODUCTO')),
  audience jsonb NOT NULL,
  price_usd numeric(10,4),
  total integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'SENDING' CHECK (status IN ('SENDING','PAUSED','DONE','CANCELLED')),
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);

CREATE TABLE IF NOT EXISTS broadcast_recipients (
  broadcast_id uuid NOT NULL REFERENCES broadcasts(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','SENDING','SENT','SKIPPED','FAILED')),
  reason text,
  sent_at timestamptz,
  PRIMARY KEY (broadcast_id, conversation_id)
);
CREATE INDEX IF NOT EXISTS broadcast_recipients_pending_idx ON broadcast_recipients(broadcast_id) WHERE status = 'PENDING';
CREATE INDEX IF NOT EXISTS broadcast_recipients_conversation_idx ON broadcast_recipients(conversation_id, sent_at DESC);

-- Tienda: solo se muestran los productos que el dueño marca como visibles (nada interno de la ficha sale a la web).
ALTER TABLE knowledge_entries ADD COLUMN IF NOT EXISTS shop_visible boolean NOT NULL DEFAULT false;
ALTER TABLE knowledge_entries ADD COLUMN IF NOT EXISTS shop_description text;
ALTER TABLE knowledge_entries ADD COLUMN IF NOT EXISTS shop_position integer NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS shop_settings (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  active boolean NOT NULL DEFAULT false,
  title text NOT NULL DEFAULT 'Nuestra tienda',
  subtitle text NOT NULL DEFAULT 'Pide por WhatsApp y te respondemos al toque.',
  greeting text NOT NULL DEFAULT 'Hola, quiero el {producto}',
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO shop_settings (id) VALUES (1) ON CONFLICT DO NOTHING;

-- Automatizaciones: reglas fijas que crean seguimientos internos (no le escriben al cliente).
CREATE TABLE IF NOT EXISTS automation_rules (
  kind text PRIMARY KEY,
  active boolean NOT NULL DEFAULT false,
  value integer NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS automation_runs (
  kind text NOT NULL,
  ref text NOT NULL,
  conversation_id uuid REFERENCES conversations(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (kind, ref)
);
