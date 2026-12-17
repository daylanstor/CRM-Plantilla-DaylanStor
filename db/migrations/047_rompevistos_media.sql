-- Rompevistos: fotos y videos propios que el dueño sube (pedido del 16/12/2026).
-- Se guardan en la base para no perderlos al redesplegar; se sirven en /rv-media/<id>.<ext>.
-- Videos de hasta 16 MB salen dentro del chat; los más pesados (videos largos) salen como enlace.
CREATE TABLE IF NOT EXISTS rompevistos_media (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('image','video')),
  mime text NOT NULL,
  extension text NOT NULL,
  name text NOT NULL DEFAULT '',
  size_bytes integer NOT NULL,
  duration_seconds integer,
  bytes bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- Sin compresión: así se pueden leer trozos del video (reproducir y adelantar) sin cargarlo entero.
ALTER TABLE rompevistos_media ALTER COLUMN bytes SET STORAGE EXTERNAL;
