-- Bot de Telegram para confirmar Yapes y enviar guías desde el celular.
CREATE TABLE IF NOT EXISTS telegram_links (
  chat_id bigint PRIMARY KEY,                 -- chat privado del dueño o asesor con el bot
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  telegram_name text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS telegram_link_codes (
  code text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);
-- Lo que el bot espera que escribas (guía o clave) y el valor ya escrito, por chat.
CREATE TABLE IF NOT EXISTS telegram_pending (
  chat_id bigint PRIMARY KEY,
  order_id uuid NOT NULL,
  action text NOT NULL,                       -- advance (guía) · paid (clave del saldo)
  value text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- Dirección pública del CRM (para el botón "Abrir chat"), guardada al conectar.
CREATE TABLE IF NOT EXISTS telegram_config (
  id int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  crm_url text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
