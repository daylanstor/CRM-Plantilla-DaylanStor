// Reenvíos de reparto: lo que mandas desde tu celular (número autorizado) a un número del CRM se guarda como
// parada en borrador en la Hoja de reparto. No crea chat, no responde y no pasa por la IA.
import { db } from "@/lib/database";
import { limaDistrict } from "@/lib/lima-order-rules";
import { forwarderPhones, linkCoords, mergeForward, parseForward, peruMobile, type ForwardFields } from "@/lib/reparto-rules";

const GROUP_MINUTES = 15;
let cache: { at: number; phones: string[] } | null = null;
export function forgetForwarders() { cache = null; }

export async function loadForwarders() {
  if (cache && Date.now() - cache.at < 30_000) return cache.phones;
  let phones: string[] = [];
  try { const [row] = await db()`SELECT forwarders FROM reparto_config WHERE id = 1`; phones = forwarderPhones(row?.forwarders); } catch { /* tabla aún no creada */ }
  cache = { at: Date.now(), phones };
  return phones;
}
export async function saveForwarders(list: unknown) {
  const phones = forwarderPhones(list);
  await db()`INSERT INTO reparto_config (id, forwarders) VALUES (1, ${JSON.stringify(phones)}::text::jsonb) ON CONFLICT (id) DO UPDATE SET forwarders = EXCLUDED.forwarders, updated_at = now()`;
  forgetForwarders();
  return phones;
}
export async function isForwarder(sender: string | null) {
  const phone = sender ? peruMobile(sender) : null;
  return !!phone && (await loadForwarders()).includes(phone);
}

/** Enlaces cortos de Google Maps (maps.app.goo.gl) no traen coordenadas: se sigue la redirección para obtenerlas. */
async function expand(url: string) {
  if (linkCoords(url) || !/^https:\/\/(maps\.app\.goo\.gl|goo\.gl\/maps)\//i.test(url)) return url;
  try {
    let current = url;
    for (let hop = 0; hop < 3; hop++) {
      const r = await fetch(current, { redirect: "manual", signal: AbortSignal.timeout(6000) });
      const next = r.headers.get("location");
      if (!next) break;
      current = new URL(next, current).toString();
      if (linkCoords(current)) return current;
    }
  } catch { /* se queda el enlace corto */ }
  return url;
}

type Inbound = { type?: string; text?: { body?: string }; location?: { latitude?: unknown; longitude?: unknown; name?: unknown; address?: unknown };
  contacts?: { name?: { formatted_name?: string }; phones?: { phone?: string; wa_id?: string }[] }[]; image?: { caption?: string } };

/** Guarda un mensaje reenviado: se junta con el borrador del mismo número si llegó hace menos de 15 minutos. */
export async function saveForward(sender: string, message: Inbound) {
  const forwardedBy = peruMobile(sender)!;
  let fields: ForwardFields = {}, note = "";
  if (message.type === "location" && message.location) {
    const lat = Number(message.location.latitude), lng = Number(message.location.longitude);
    if (Number.isFinite(lat) && Number.isFinite(lng)) fields.locationUrl = `https://maps.google.com/?q=${lat},${lng}`;
    const place = [message.location.name, message.location.address].filter((v) => typeof v === "string" && v.trim()).join(" · ");
    if (place) { fields.address = String(place).slice(0, 200); fields.district = limaDistrict(String(place)) ?? undefined; }
    note = `📍 Ubicación${place ? `: ${place}` : ""}`;
  } else if (message.type === "contacts" && message.contacts?.[0]) {
    const c = message.contacts[0];
    if (c.name?.formatted_name) fields.name = c.name.formatted_name.slice(0, 80);
    const phone = c.phones?.map((p) => peruMobile(p.wa_id ?? p.phone ?? "")).find(Boolean); if (phone) fields.phone = phone;
    note = `👤 Contacto: ${[fields.name, fields.phone].filter(Boolean).join(" · ")}`;
  } else {
    note = String(message.type === "text" ? message.text?.body ?? "" : message.image?.caption ?? "").slice(0, 2000);
    if (!note.trim()) return null;
    fields = parseForward(note, (v) => limaDistrict(v));
  }
  if (fields.locationUrl) fields.locationUrl = await expand(fields.locationUrl);
  return db().begin(async (tx) => {
    const [draft] = await tx`SELECT id, name, phone, address, district, reference, location_url AS "locationUrl", total_pen::float AS total, items FROM reparto_stops
      WHERE status = 'DRAFT' AND forwarded_by = ${forwardedBy} AND last_message_at > now() - make_interval(mins => ${GROUP_MINUTES}) ORDER BY last_message_at DESC LIMIT 1 FOR UPDATE`;
    const prev: ForwardFields = draft ? { name: draft.name ?? undefined, phone: draft.phone ?? undefined, address: draft.address ?? undefined, district: draft.district ?? undefined,
      reference: draft.reference ?? undefined, locationUrl: draft.locationUrl ?? undefined, total: Number(draft.total) || undefined, items: draft.items ?? undefined } : {};
    const f = mergeForward(prev, fields);
    const values = { name: f.name ?? null, phone: f.phone ?? null, address: f.address ?? null, district: f.district ?? null, reference: f.reference ?? null, location: f.locationUrl ?? null, total: f.total ?? 0, items: f.items ?? null };
    if (draft) {
      await tx`UPDATE reparto_stops SET name=${values.name}, phone=${values.phone}, address=${values.address}, district=${values.district}, reference=${values.reference}, location_url=${values.location},
        total_pen=${values.total}, items=${values.items}, texts = texts || ${JSON.stringify([note])}::text::jsonb, last_message_at=now(), updated_at=now() WHERE id=${draft.id}`;
      return String(draft.id);
    }
    const [row] = await tx`INSERT INTO reparto_stops (name, phone, address, district, reference, location_url, total_pen, items, texts, forwarded_by)
      VALUES (${values.name}, ${values.phone}, ${values.address}, ${values.district}, ${values.reference}, ${values.location}, ${values.total}, ${values.items}, ${JSON.stringify([note])}::text::jsonb, ${forwardedBy}) RETURNING id`;
    return String(row.id);
  });
}
