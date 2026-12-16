-- Campaña del marketero (1-1-4): 1 campaña de Ventas → 1 conjunto → hasta 4 anuncios (videos).
CREATE TABLE IF NOT EXISTS meta_campaign_groups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  ad_account_id text,
  input jsonb NOT NULL,                       -- presupuesto, público, textos, bienvenida y mensaje predefinido
  currency text,
  meta_campaign_id text,
  meta_adset_id text,
  goal text,                                  -- MESSAGING_PURCHASE_CONVERSION · CONVERSATIONS
  status text NOT NULL DEFAULT 'CREATING',    -- CREATING · PAUSED · ACTIVE · ERROR
  error text,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE meta_campaigns ADD COLUMN IF NOT EXISTS group_id uuid REFERENCES meta_campaign_groups(id) ON DELETE SET NULL;
ALTER TABLE meta_campaigns ADD COLUMN IF NOT EXISTS structure text;   -- NULL = 1-1-1 · MARKETERO = 1-1-4
CREATE INDEX IF NOT EXISTS meta_campaigns_group_idx ON meta_campaigns (group_id);
