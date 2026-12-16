// Frena a quien prueba contraseñas: tras `max` intentos fallidos con la misma clave (IP + correo) en `windowMs`,
// bloquea esa clave hasta que pase la ventana. Vive en memoria: el CRM corre en un solo contenedor.
export type LoginGuard = {
  blockedFor(key: string): number; // milisegundos que faltan; 0 = puede intentar
  fail(key: string): void;
  succeed(key: string): void;
};

export function createLoginGuard({ max = 5, windowMs = 15 * 60_000, now = () => Date.now() } = {}): LoginGuard {
  const attempts = new Map<string, { count: number; first: number }>();
  const current = (key: string) => {
    const entry = attempts.get(key);
    if (entry && now() - entry.first >= windowMs) { attempts.delete(key); return undefined; }
    return entry;
  };
  return {
    blockedFor(key) {
      const entry = current(key);
      return entry && entry.count >= max ? entry.first + windowMs - now() : 0;
    },
    fail(key) {
      const entry = current(key);
      if (entry) entry.count += 1; else attempts.set(key, { count: 1, first: now() });
      if (attempts.size > 5000) attempts.delete(attempts.keys().next().value as string);
    },
    succeed(key) { attempts.delete(key); },
  };
}
