-- Shalom: agencia reconocida por pedido, rastreo automático y Excel de carga masiva.
ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS shalom_agency_id integer;
ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS shalom_agency_sure boolean NOT NULL DEFAULT false;
ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS shalom_excel_at timestamptz;
ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS shalom_ose_id text;
ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS shalom_status text;
ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS shalom_status_text text;
ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS shalom_delayed boolean NOT NULL DEFAULT false;
ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS shalom_checked_at timestamptz;

CREATE TABLE IF NOT EXISTS shalom_settings (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  origin_agency_id integer,
  package text NOT NULL DEFAULT 'PAQUETE S',
  tracking_enabled boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO shalom_settings (id) VALUES (1) ON CONFLICT DO NOTHING;
