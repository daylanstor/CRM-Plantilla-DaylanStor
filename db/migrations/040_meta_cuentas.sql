-- Varias cuentas publicitarias (por nicho) y portafolios de alumnos para supervisar.
CREATE TABLE IF NOT EXISTS meta_ad_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id text NOT NULL UNIQUE,            -- act_123...
  label text NOT NULL,
  niche text,
  page_id text,
  page_name text,
  owner text NOT NULL DEFAULT 'MINE',         -- MINE · STUDENT
  student_name text,
  mode text NOT NULL DEFAULT 'MANAGE',        -- MANAGE (crear campañas) · READ (solo supervisar)
  is_main boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  currency text,
  business_name text,
  notes text,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE meta_campaigns ADD COLUMN IF NOT EXISTS ad_account_id text;
CREATE INDEX IF NOT EXISTS meta_campaigns_account_idx ON meta_campaigns (ad_account_id, created_at DESC);
