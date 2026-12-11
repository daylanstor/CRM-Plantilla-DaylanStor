-- Imagen de colores por producto: la IA la envía cuando el cliente dice que lo quiere.
ALTER TABLE knowledge_entries ADD COLUMN IF NOT EXISTS colors_url text;
