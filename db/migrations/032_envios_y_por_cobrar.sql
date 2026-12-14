-- Envíos y Por cobrar (pedido del dueño, 14/12/2026). Migración aditiva: solo agrega columnas.
-- Lima contra entrega: "salió a reparto" usa shipped_at (ya existe); aquí se guardan los intentos fallidos.
ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS delivery_attempts integer NOT NULL DEFAULT 0;
ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS delivery_note text;
ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS delivery_failed_at timestamptz;
CREATE INDEX IF NOT EXISTS sales_orders_pending_idx ON sales_orders(created_at DESC) WHERE status = 'PENDING';
