-- Secciones nuevas (pedido del dueño, 14/12/2026): Meta del mes e Inventario. Migración aditiva.
CREATE TABLE IF NOT EXISTS business_goals (
  month date PRIMARY KEY,
  goal_pen numeric(14,2) NOT NULL CHECK (goal_pen > 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- Inventario: stock = ingresos/ajustes registrados − unidades vendidas (pedidos no cancelados) desde que se empezó a contar.
CREATE TABLE IF NOT EXISTS inventory_products (
  product text PRIMARY KEY,
  low_alert integer NOT NULL DEFAULT 3 CHECK (low_alert >= 0),
  started_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS inventory_moves (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product text NOT NULL REFERENCES inventory_products(product) ON DELETE CASCADE,
  quantity integer NOT NULL CHECK (quantity <> 0),
  note text,
  actor_name text NOT NULL DEFAULT 'Asesor',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS inventory_moves_product_idx ON inventory_moves(product, created_at DESC);
