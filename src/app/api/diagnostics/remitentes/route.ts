import { NextResponse } from "next/server";
import { db } from "@/lib/database";
import { adminOnly } from "@/lib/auth";

// Diagnóstico (solo lectura): mensajes entrantes de los últimos días cuyo remitente no trae un número normal
// (p. ej. clientes con nombre de usuario @ de WhatsApp). Muestra solo los campos de identidad, nunca el texto.
export async function GET(request: Request) {
  const denied = await adminOnly(request); if (denied) return denied;
  const rows = await db()`SELECT received_at AS "receivedAt", processing_error AS error, (CASE WHEN jsonb_typeof(payload)='string' THEN (payload #>> '{}')::jsonb ELSE payload END)->'whatsappInboundMessage' AS m
    FROM webhook_events WHERE event_type='whatsapp.inbound_message.received' AND received_at > now() - interval '10 days'
      AND COALESCE((CASE WHEN jsonb_typeof(payload)='string' THEN (payload #>> '{}')::jsonb ELSE payload END)->'whatsappInboundMessage'->>'from','') !~ '^\\+?[0-9]{6,15}$'
    ORDER BY received_at DESC LIMIT 15`;
  const totals = await db()`SELECT COUNT(*)::int AS total,
      COUNT(*) FILTER (WHERE COALESCE((CASE WHEN jsonb_typeof(payload)='string' THEN (payload #>> '{}')::jsonb ELSE payload END)->'whatsappInboundMessage'->>'from','') !~ '^\\+?[0-9]{6,15}$')::int AS "sinNumero"
    FROM webhook_events WHERE event_type='whatsapp.inbound_message.received' AND received_at > now() - interval '10 days'`;
  const skip = new Set(["text", "image", "video", "audio", "document", "sticker", "location", "contacts", "interactive", "button", "reaction"]);
  const events = rows.map((r) => {
    const m = (r.m ?? {}) as Record<string, unknown>;
    const identity: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(m)) if (!skip.has(k)) identity[k] = k === "referral" && v && typeof v === "object" ? Object.keys(v as object) : v;
    return { receivedAt: r.receivedAt, error: r.error, type: m.type ?? null, keys: Object.keys(m), identity };
  });
  return NextResponse.json({ totals: totals[0], events });
}
