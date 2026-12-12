-- La IA ubica a cada cliente en una etapa del embudo según su conversación (Oportunidades).
ALTER TABLE conversation_summaries ADD COLUMN IF NOT EXISTS stage text;
ALTER TABLE conversation_summaries ADD COLUMN IF NOT EXISTS action text;
ALTER TABLE conversation_summaries ADD COLUMN IF NOT EXISTS reason text;
-- Cuándo un asesor movió la etapa a mano: la IA no la cambia hasta que haya mensajes nuevos.
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS lead_level_manual_at timestamptz;
