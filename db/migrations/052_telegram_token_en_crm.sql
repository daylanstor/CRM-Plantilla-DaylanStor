-- El token del bot de Telegram se puede pegar desde Configuración (cifrado con AUTH_SECRET), sin tocar EasyPanel.
INSERT INTO telegram_config(id) VALUES (1) ON CONFLICT (id) DO NOTHING;
ALTER TABLE telegram_config ADD COLUMN IF NOT EXISTS bot_token_enc text;
ALTER TABLE telegram_config ADD COLUMN IF NOT EXISTS bot_username text;
