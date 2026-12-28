-- El flujo del vendedor solo se aplica al rubro elegido (NULL = a ninguno).
ALTER TABLE seller_flow ADD COLUMN IF NOT EXISTS applies_to text;
