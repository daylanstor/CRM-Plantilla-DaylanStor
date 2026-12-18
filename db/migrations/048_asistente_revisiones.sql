-- Revisión nocturna de la IA vendedora (pedido del 18/12/2026): cada noche el Asistente lee los chats del día
-- y deja propuestas de mejora para las fichas. Nada se aplica sin que el dueño toque "Aprobar".
CREATE TABLE IF NOT EXISTS assistant_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  review_date date NOT NULL,
  conversation_id uuid REFERENCES conversations(id) ON DELETE SET NULL,
  problem text NOT NULL,
  example text,
  proposal jsonb NOT NULL,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','DISMISSED')),
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS assistant_reviews_pending_idx ON assistant_reviews(status, created_at DESC);
CREATE TABLE IF NOT EXISTS assistant_review_runs (
  review_date date PRIMARY KEY,
  chats integer NOT NULL DEFAULT 0,
  proposals integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
