// La IA le ofrece al cliente de provincia las agencias Shalom de su ciudad (lista oficial) para que elija una.
// Así el pedido queda con la agencia exacta y no "por confirmar".
import { db } from "@/lib/database";
import { agencyAddress, agencyById, agencyChoicesFor, agencyLabel, agencyOptionsText, agencyShort, matchAgency, pickAgency, type AgencyChoice } from "@/lib/shalom/agencias";

const PROVINCE_CONTEXT = /\b(provincia|agencia|shalom|envio|envian|enviar|mandan|mandar|ciudad|soy de|vivo en|estoy en|desde)\b/;
const AI_ASKED_PLACE = /(lima o (?:de )?provincia|que ciudad|qu[eé] ciudad|provincia|agencia|distrito)/i;
const norm = (v: string) => v.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Devuelve el mensaje a enviar (y la IA no responde nada más en este turno), o null si no aplica. */
export async function agencyOfferStep(conversationId: string, batch: string, recentAiText: string): Promise<string | null> {
  const orders = await db()`SELECT id::text AS id, payment_method AS method, shalom_agency_sure AS sure FROM sales_orders
    WHERE conversation_id=${conversationId} AND status='PENDING' ORDER BY created_at DESC LIMIT 1`;
  const order = orders[0];
  if (order && (order.method !== "ADELANTO_YAPE" || order.sure)) return null;   // Lima, o agencia ya confirmada
  const [offer] = await db()`SELECT agency_ids AS ids, chosen_id AS chosen FROM shalom_agency_offers
    WHERE conversation_id=${conversationId} AND updated_at > now() - interval '3 days'`;

  // 1) Respuesta a las opciones que ya le dimos.
  const offered = ((offer?.ids ?? []) as number[]).map((id) => agencyById(id)).filter((a): a is NonNullable<typeof a> => Boolean(a));
  if (offer && !offer.chosen && offered.length) {
    const picked = pickAgency(batch, offered);
    if (picked) {
      await db()`UPDATE shalom_agency_offers SET chosen_id=${picked.id}, updated_at=now() WHERE conversation_id=${conversationId}`;
      const confirm = `✅ ¡Listo! Tu pedido irá a la agencia Shalom *${agencyShort(picked)}* — ${agencyAddress(picked)}.`;
      if (order) {
        await db()`UPDATE sales_orders SET shalom_agency_id=${picked.id}, shalom_agency_sure=true,
          delivery_address=${`Agencia Shalom ${agencyLabel(picked)}`}, updated_at=now() WHERE id=${order.id}`;
        await db()`INSERT INTO crm_audit_log(conversation_id,action,details,actor_name)
          VALUES (${conversationId},'AGENCY_CHOSEN',${JSON.stringify({ orderId: order.id, agencyId: picked.id })}::text::jsonb,'Cliente (WhatsApp)')`;
        return confirm;
      }
      const [dni] = await db()`SELECT 1 FROM messages WHERE conversation_id=${conversationId} AND direction='INBOUND' AND body ~ '(^|[^0-9])[0-9]{8}([^0-9]|$)' LIMIT 1`;
      return dni
        ? `${confirm}\n\n¿Confirmamos tu pedido? Responde *sí* y te paso el resumen con el adelanto 😊`
        : `${confirm}\n\nPara registrar tu envío me faltan tu *nombre completo* y tu *DNI* 🪪`;
    }
  }

  // 2) Nombró su ciudad o distrito (en contexto de envío a provincia): se le ofrecen las agencias de ahí.
  const text = norm(batch);
  if (!PROVINCE_CONTEXT.test(text) && !AI_ASKED_PLACE.test(recentAiText) && !order) return null;
  const choice = agencyChoicesFor(batch);
  if (!choice) return null;
  const ids = choice.kind === "one" ? [choice.agency.id] : choice.kind === "list" ? choice.agencies.map((a) => a.id) : [];
  if (offer?.chosen && ids.includes(Number(offer.chosen))) return null;          // ya eligió una de esas
  await db()`INSERT INTO shalom_agency_offers(conversation_id, agency_ids, chosen_id) VALUES (${conversationId}, ${ids}, NULL)
    ON CONFLICT (conversation_id) DO UPDATE SET agency_ids=EXCLUDED.agency_ids, chosen_id=NULL, updated_at=now()`;
  return agencyOptionsText(choice);
}


/** Recién registrado un pedido de provincia sin agencia exacta: opciones para que el cliente elija. Null si ya está confirmada. */
export async function offerForNewOrder(conversationId: string): Promise<string | null> {
  const [order] = await db()`SELECT delivery_city AS city, delivery_address AS address FROM sales_orders
    WHERE conversation_id=${conversationId} AND status='PENDING' AND payment_method='ADELANTO_YAPE' AND shalom_agency_sure=false
    ORDER BY created_at DESC LIMIT 1`;
  if (!order) return null;
  const said = `${String(order.address ?? "").replace(/^Agencia Shalom\s*/i, "")} ${order.city ?? ""}`;
  let choice: AgencyChoice | null = agencyChoicesFor(said);
  if (!choice) {
    const suggestions = matchAgency(said).suggestions.slice(0, 8);
    if (suggestions.length) choice = suggestions.length === 1 ? { kind: "one", agency: suggestions[0] } : { kind: "list", place: String(order.city ?? "tu ciudad"), agencies: suggestions };
  }
  if (!choice || choice.kind === "districts") return choice ? agencyOptionsText(choice) : null;
  const ids = choice.kind === "one" ? [choice.agency.id] : choice.agencies.map((a) => a.id);
  await db()`INSERT INTO shalom_agency_offers(conversation_id, agency_ids, chosen_id) VALUES (${conversationId}, ${ids}, NULL)
    ON CONFLICT (conversation_id) DO UPDATE SET agency_ids=EXCLUDED.agency_ids, chosen_id=NULL, updated_at=now()`;
  return `Para que tu pedido llegue sin problemas, confírmame la agencia exacta 👇\n\n${agencyOptionsText(choice)}`;
}
