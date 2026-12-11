-- Lista "Atender en mi WhatsApp": marca cuándo el dueño ya atendió el chat desde su celular.
-- El chat vuelve a la lista si el cliente escribe después de esa marca.
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS handoff_done_at timestamptz;
