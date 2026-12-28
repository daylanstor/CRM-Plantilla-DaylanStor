-- Un flujo del vendedor por producto (rubro): borrador, publicación y versiones propios.
CREATE TABLE IF NOT EXISTS seller_flows (
  niche text PRIMARY KEY,
  draft jsonb,
  published jsonb,
  version int NOT NULL DEFAULT 0,
  draft_updated_at timestamptz,
  published_at timestamptz,
  updated_by text
);
ALTER TABLE seller_flow_versions ADD COLUMN IF NOT EXISTS niche text NOT NULL DEFAULT '';
ALTER TABLE seller_flow_versions DROP CONSTRAINT IF EXISTS seller_flow_versions_pkey;
ALTER TABLE seller_flow_versions ADD PRIMARY KEY (niche, version);

-- Lo que ya existía (un solo flujo con su rubro) pasa a la tabla nueva.
INSERT INTO seller_flows (niche, draft, published, version, draft_updated_at, published_at, updated_by)
SELECT applies_to, draft, published, version, draft_updated_at, published_at, updated_by
FROM seller_flow WHERE applies_to IS NOT NULL AND (draft IS NOT NULL OR published IS NOT NULL)
ON CONFLICT DO NOTHING;
UPDATE seller_flow_versions v SET niche = f.applies_to FROM seller_flow f WHERE f.id = 1 AND f.applies_to IS NOT NULL AND v.niche = '';
