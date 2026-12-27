-- Rol Motorizado: entra con un usuario (sin correo) y solo ve la Hoja de reparto.
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('ADMIN', 'ADVISOR', 'COURIER'));
