-- Flujo del vendedor IA: etapas y condiciones editables, con borrador, publicación y versiones.
CREATE TABLE IF NOT EXISTS seller_flow (
  id int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  draft jsonb,
  published jsonb,
  version int NOT NULL DEFAULT 0,
  draft_updated_at timestamptz,
  published_at timestamptz,
  updated_by text
);
INSERT INTO seller_flow (id) VALUES (1) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS seller_flow_versions (
  version int PRIMARY KEY,
  flow jsonb NOT NULL,
  published_at timestamptz NOT NULL DEFAULT now(),
  published_by text
);
