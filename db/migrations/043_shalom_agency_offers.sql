-- Agencias Shalom que la IA le ofreció al cliente de provincia y la que eligió.
CREATE TABLE IF NOT EXISTS shalom_agency_offers (
  conversation_id uuid PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE,
  agency_ids int[] NOT NULL DEFAULT '{}',
  chosen_id int,
  updated_at timestamptz NOT NULL DEFAULT now()
);
