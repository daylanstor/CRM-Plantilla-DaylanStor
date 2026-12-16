function normalize(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

export function wantsToBuy(customerMessage: string) {
  const customer = normalize(customerMessage);
  if (/\b(no quiero comprar|no voy a comprar|ya no quiero comprar|no me interesa comprar)\b/.test(customer)) return false;
  // "Quiero una rebaja", "quiero un descuento": pide precio, todavía no compra.
  if (/\b(rebaja|descuento)\b/.test(customer)) return false;
  if (/\b(comprar|comprarlo|comprarla|compra|pedido|pedirlo|pedirla|adquirir|lo llevo|la llevo|me lo llevo|me la llevo|como compro)\b/.test(customer)) return true;
  // "Sí, lo quiero", "quiero uno": quiere el producto (no "quiero verlo" ni "quiero saber").
  return /\b(lo quiero|la quiero|los quiero|las quiero|quiero uno|quiero una|quiero 1|si,? quiero|si me interesa)\b(?!\s+(?:ver|saber|conocer|mas|informacion|info|preguntar))/.test(customer);
}

// El cliente pide ver el producto en video o funcionando ("¿tienes video?", "¿cómo funciona?", "verlo en acción").
export function requestedProductVideo(customerMessage: string) {
  const customer = normalize(customerMessage).replace(/\[(?:video|imagen) recibid[oa]\]/g, "").trim();
  if (wantsToBuy(customer)) return false;
  return /\b(videos?|videito|en accion|como funciona|funcionando|moviendose|en movimiento)\b/.test(customer);
}

// El cliente pide que se le reenvíe un archivo que ya se mandó ("mándala otra vez", "no me cargó el video").
export function asksToResend(customerMessage: string) {
  return /\b(otra vez|de nuevo|nuevamente|reenvi\w*|vuelve(?:s)? a (?:mandar|enviar)\w*|no (?:me )?(?:llego|cargo|carga|abre|abrio|se ve|veo))\b/.test(normalize(customerMessage));
}

// El cliente pregunta por los colores ("¿tienes colores?", "¿en qué colores viene?").
export function requestedProductColors(customerMessage: string) {
  const customer = normalize(customerMessage);
  if (wantsToBuy(customer)) return false;
  return /\b(colou?r(?:es)?|tonos)\b/.test(customer);
}

export function requestedProductAsset(customerMessage: string, lastAssistantMessage = "") {
  // El marcador interno del webhook describe un archivo recibido; no es una petición de foto.
  const customer = normalize(customerMessage).replace(/\[imagen recibida\]/g, "").trim();
  if (wantsToBuy(customer)) return false;
  if (/\b(imagen(?:es)?|foto(?:s)?|fotografia(?:s)?|verla|verlo|verlas|verlos|muestrame|ensename|como se ven?|como luce(?:n)?)\b/.test(customer)) return true;
  if (/\bver\s+(?:el|la|los|las)\s+\S+/.test(customer)) return true;
  const offeredImage = /\b(ver(?:la|lo|las|los)?|imagen(?:es)?|foto(?:s)?|mostrar(?:la|lo|las|los)?)\b/.test(normalize(lastAssistantMessage));
  return offeredImage && /^(?:\s*(?:si|claro|dale|ok|por favor|me gustaria|quisiera|quiero)[\s,.!¡¿?]*)+$/i.test(customer);
}
