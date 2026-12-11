-- Pedidos de Lima contra entrega registrados por la IA (pedido del dueño, 11/12/2026).
-- Migración aditiva: solo agrega columnas de entrega y la etiqueta "Compró".
ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS delivery_city text;
ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS delivery_district text;
ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS delivery_address text;
ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS delivery_reference text;
ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS delivery_day text;
ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS delivery_date date;
ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS delivery_location_url text;
ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS payment_method text;
ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS customer_name text;

INSERT INTO tags (name, color) VALUES ('Compró', '#396244') ON CONFLICT (name) DO NOTHING;
