-- Pedidos a provincia por Shalom (pedido del dueño, 11/12/2026): adelanto S/ 30 por Yape, voucher de envío,
-- saldo al llegar a la agencia y clave de retiro de 4 dígitos. Migración aditiva.
ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS customer_document text;
ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS advance_pen numeric(10,2);
ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS advance_proof_at timestamptz;
ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS advance_paid_at timestamptz;
ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS shipping_tracking text;
ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS shipped_at timestamptz;
ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS arrived_at timestamptz;
ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS pickup_code text;
ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS pickup_code_sent_at timestamptz;

INSERT INTO tags (name, color) VALUES ('Adelanto pendiente', '#b7791f'), ('Pago por validar', '#a05d02') ON CONFLICT (name) DO NOTHING;
ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS shipping_code text;
