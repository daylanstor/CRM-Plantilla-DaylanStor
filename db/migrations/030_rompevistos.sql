-- Rompevistos: mensajes de seguimiento configurables por el dueño (pedido del 12/12/2026).
-- Activadores: SEEN (el cliente no respondió), STAGE (lleva tiempo en una etapa) y SCHEDULED (a una hora del día).
CREATE TABLE IF NOT EXISTS rompevistos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL DEFAULT 'Rompevistos',
  folder text,
  active boolean NOT NULL DEFAULT false,
  position integer NOT NULL DEFAULT 0,
  trigger text NOT NULL DEFAULT 'SEEN' CHECK (trigger IN ('SEEN','STAGE','SCHEDULED')),
  delay_minutes integer NOT NULL DEFAULT 180 CHECK (delay_minutes BETWEEN 1 AND 20160),
  stage text,
  schedule_hour integer CHECK (schedule_hour BETWEEN 0 AND 23),
  coverage text NOT NULL DEFAULT 'ALL' CHECK (coverage IN ('ALL','LIMA','PROVINCIA')),
  tag text,
  product text,
  message text NOT NULL DEFAULT '',
  media_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- Un envío por rompevistos, chat y "momento" (último mensaje del cliente, entrada a la etapa o día programado).
CREATE TABLE IF NOT EXISTS rompevistos_sends (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rompevisto_id uuid NOT NULL REFERENCES rompevistos(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  anchor text NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (rompevisto_id, conversation_id, anchor)
);
CREATE INDEX IF NOT EXISTS rompevistos_sends_rv ON rompevistos_sends (rompevisto_id, sent_at);

-- Desde cuándo el chat está en su etapa actual (para el activador "permanencia en etapa").
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS lead_level_since timestamptz;
UPDATE conversations SET lead_level_since = COALESCE(updated_at, created_at) WHERE lead_level_since IS NULL;
CREATE OR REPLACE FUNCTION set_lead_level_since() RETURNS trigger AS $$
BEGIN
  IF NEW.lead_level IS DISTINCT FROM OLD.lead_level THEN NEW.lead_level_since := now(); END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS conversations_lead_level_since ON conversations;
CREATE TRIGGER conversations_lead_level_since BEFORE UPDATE OF lead_level ON conversations
  FOR EACH ROW EXECUTE FUNCTION set_lead_level_since();

-- Tres ejemplos, apagados, para que el dueño los edite y los active.
INSERT INTO rompevistos (name, position, trigger, delay_minutes, message)
SELECT 'Rompevistos 1', 1, 'SEEN', 180, '¡Hola {nombre}! 😊 ¿Pudiste ver la información de {producto}? Si te quedó alguna duda, aquí estoy para ayudarte 💛'
WHERE NOT EXISTS (SELECT 1 FROM rompevistos);
INSERT INTO rompevistos (name, position, trigger, delay_minutes, message)
SELECT 'Rompevistos 2', 2, 'SEEN', 1200, '{nombre}, ¿sigues interesado en {producto}? 😊 Cuéntame si eres de Lima o de provincia y te explico cómo te llega 📦'
WHERE (SELECT COUNT(*) FROM rompevistos) = 1;
INSERT INTO rompevistos (name, position, trigger, delay_minutes, stage, message)
SELECT 'Recordatorio de recojo', 3, 'STAGE', 720, 'ORDER_AGENCY', 'Hola {nombre} 😊 Tu pedido ya está en la agencia Shalom 📦 Envíanos la captura del saldo y te damos tu clave de retiro 🔑'
WHERE (SELECT COUNT(*) FROM rompevistos) = 2;
