-- Fotos y videos del catálogo ya subidos a WhatsApp (YCloud): se envían por id, sin que WhatsApp tenga que descargarlos de nuestro servidor.
CREATE TABLE IF NOT EXISTS whatsapp_media_cache (
  url text PRIMARY KEY,
  media_id text NOT NULL,
  uploaded_at timestamptz NOT NULL DEFAULT now()
);
