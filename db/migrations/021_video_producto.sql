-- Video opcional por producto: la IA lo envía por WhatsApp cuando el cliente pide ver un video.
-- Migración aditiva: no altera ni elimina datos.
ALTER TABLE knowledge_entries ADD COLUMN IF NOT EXISTS video_url text;
