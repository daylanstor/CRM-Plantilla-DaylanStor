-- Provincia: el adelanto se valida aparte (sin mensaje) y el pedido queda "por despachar" con su fecha de despacho.
ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS dispatch_date date;
