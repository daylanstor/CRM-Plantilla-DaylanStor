-- Paradas de reparto reenviadas por WhatsApp desde tu celular (números autorizados). No pasan por la IA ni crean chats.
CREATE TABLE IF NOT EXISTS reparto_config (
  id int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  forwarders jsonb NOT NULL DEFAULT '[]'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS reparto_stops (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'PENDING', 'DONE', 'DISCARDED')),
  delivery_date date,
  name text, phone text, address text, district text, reference text, location_url text,
  total_pen numeric(10,2) NOT NULL DEFAULT 0,
  items text,
  shipped_at timestamptz,
  attempts int NOT NULL DEFAULT 0,
  note text,
  texts jsonb NOT NULL DEFAULT '[]'::jsonb,
  forwarded_by text,
  last_message_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS reparto_stops_status_date_idx ON reparto_stops(status, delivery_date);
CREATE INDEX IF NOT EXISTS reparto_stops_draft_idx ON reparto_stops(forwarded_by, last_message_at) WHERE status = 'DRAFT';
