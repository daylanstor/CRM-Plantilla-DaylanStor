import { db } from "@/lib/database";
import { decideFreeSend } from "@/lib/whatsapp-pricing";

// Revisa con los datos del chat si un envío sería gratis (ver decideFreeSend).
export async function checkFreeSend(conversationId: string, kind: "service" | "template") {
  const rows = await db()`SELECT entry_source AS "entrySource", referral_at AS "referralAt",
    free_entry_expires_at AS "freeEntryExpiresAt", last_inbound_at AS "lastInboundAt", business_phone AS "businessPhone"
    FROM conversations WHERE id=${conversationId} LIMIT 1`;
  if (!rows[0]) return { free: false, reason: "Conversación no encontrada." };
  // Los mensajes gratis se cuentan por número del negocio (el del chat; si no tiene, el principal).
  const businessPhone = String(rows[0].businessPhone || process.env.YCLOUD_WHATSAPP_NUMBER || "").replace(/\D/g, "");
  const used = await db()`SELECT COUNT(*)::int AS count FROM whatsapp_message_pricing
    WHERE business_phone=${businessPhone} AND pricing_type='free_customer_service' AND pricing_category='service'
      AND delivered_at >= (date_trunc('month', now() AT TIME ZONE 'America/Lima') AT TIME ZONE 'America/Lima')`;
  const toDate = (value: unknown) => value ? new Date(value as string) : null;
  return decideFreeSend({ kind, now: new Date(), entrySource: rows[0].entrySource ? String(rows[0].entrySource) : null,
    referralAt: toDate(rows[0].referralAt), freeEntryExpiresAt: toDate(rows[0].freeEntryExpiresAt),
    lastInboundAt: toDate(rows[0].lastInboundAt), freeServiceUsed: Number(used[0]?.count ?? 0) });
}
