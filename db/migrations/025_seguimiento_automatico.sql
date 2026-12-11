-- Seguimiento automático al cliente que deja de responder.
-- followup_anchor: último mensaje del cliente al que se refieren los pasos enviados.
-- followup_step: último paso enviado (0 = ninguno). Si el cliente vuelve a escribir, la secuencia reinicia.
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS followup_anchor timestamptz;
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS followup_step integer NOT NULL DEFAULT 0;

-- Imágenes que acompañan los seguimientos (pasos 3, 4 y 5 del mismo día y las promociones de 24-48 h).
ALTER TABLE knowledge_entries ADD COLUMN IF NOT EXISTS followup_images text[] NOT NULL DEFAULT '{}';
UPDATE knowledge_entries SET followup_images = ARRAY[
  '/products/perrito-robot-frente.jpg', '/products/perrito-robot-lado.jpg', '/products/perrito-robot-lado2.jpg',
  '/products/perrito-robot-rosado.jpg', '/products/perrito-robot-gris.jpg', '/products/perrito-robot-blanco.jpg']
WHERE title ILIKE '%PERRO ROBOT%' AND followup_images = '{}';
