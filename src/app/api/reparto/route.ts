import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/database";
import { getSession } from "@/lib/auth";
import { isIsoDate, limaDate } from "@/lib/lima-time";
import { limaDistrict } from "@/lib/lima-order-rules";
import { listLines } from "@/lib/wa-lines";
import { loadForwarders, saveForwarders } from "@/lib/reparto-forward";
import { peruMobile } from "@/lib/reparto-rules";

// Hoja de reparto de Lima: pedidos contra entrega pendientes de un día (y paradas reenviadas por WhatsApp), agrupados por distrito.
// Sin día = todos los pendientes sin fecha o atrasados hasta hoy.
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const short = (v: unknown, n: number) => { const t = typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, n) : ""; return t || null; };

export async function GET(request: NextRequest) {
  const user = await getSession(request);
  if (!user) return NextResponse.json({ error: "Sesión requerida." }, { status: 401 });
  // Administrador y motorizado ven todas las entregas; el asesor, solo las de sus chats.
  const mine = user.role === "ADMIN" || user.role === "COURIER" ? null : user.id;
  const today = limaDate();
  const date = isIsoDate(request.nextUrl.searchParams.get("date")) ? request.nextUrl.searchParams.get("date")! : today;
  const rows = await db()`
    SELECT sale.id::text AS id, sale.conversation_id::text AS "conversationId", sale.items, sale.total_pen::float AS total,
      COALESCE(sale.customer_name, contact.display_name, contact.whatsapp_phone) AS name, '+' || contact.whatsapp_phone AS phone,
      sale.delivery_district AS district, sale.delivery_address AS address, sale.delivery_reference AS reference,
      sale.delivery_location_url AS "locationUrl", sale.delivery_day AS "deliveryDay", to_char(sale.delivery_date,'YYYY-MM-DD') AS "deliveryDate",
      sale.shipped_at AS "shippedAt", sale.delivery_attempts AS attempts, sale.delivery_note AS "lastNote"
    FROM sales_orders sale
    JOIN conversations conversation ON conversation.id = sale.conversation_id
    JOIN contacts contact ON contact.id = conversation.contact_id
    WHERE sale.status='PENDING' AND sale.payment_method='CONTRA_ENTREGA'
      AND (sale.delivery_date = ${date}::date OR (${date} = ${today} AND (sale.delivery_date IS NULL OR sale.delivery_date < ${today}::date)))
      AND (${mine}::uuid IS NULL OR conversation.assigned_user_id = ${mine}::uuid)
    ORDER BY sale.delivery_district NULLS LAST, sale.created_at`;
  // Paradas reenviadas por WhatsApp (ya aprobadas): solo para administrador y motorizado.
  const stops = mine ? [] : await db()`
    SELECT id::text AS id, name, phone, district, address, reference, location_url AS "locationUrl", total_pen::float AS total, items AS "itemsText",
      to_char(delivery_date,'YYYY-MM-DD') AS "deliveryDate", shipped_at AS "shippedAt", attempts, note AS "lastNote"
    FROM reparto_stops WHERE status='PENDING'
      AND (delivery_date = ${date}::date OR (${date} = ${today} AND (delivery_date IS NULL OR delivery_date < ${today}::date)))
    ORDER BY district NULLS LAST, created_at`.catch(() => []);
  const orders = [
    ...rows.map((r) => ({ ...r, kind: "order", total: Number(r.total) })),
    ...stops.map((s) => ({ ...s, kind: "stop", conversationId: null, deliveryDay: null, total: Number(s.total), name: s.name || "Sin nombre", phone: s.phone || "",
      items: s.itemsText ? [{ name: String(s.itemsText), quantity: 1 }] : [] })),
  ].sort((a, b) => String((a as { district?: string }).district ?? "~").localeCompare(String((b as { district?: string }).district ?? "~"), "es"));
  // Borradores (lo que reenviaste y falta revisar) y configuración: solo administrador.
  let inbox = null;
  if (user.role === "ADMIN") {
    const drafts = await db()`SELECT id::text AS id, name, phone, district, address, reference, location_url AS "locationUrl", total_pen::float AS total, items, texts,
      forwarded_by AS "forwardedBy", last_message_at AS "lastMessageAt" FROM reparto_stops WHERE status='DRAFT' ORDER BY last_message_at DESC LIMIT 30`.catch(() => []);
    const lines = await listLines().catch(() => []);
    inbox = { drafts: drafts.map((d) => ({ ...d, total: Number(d.total) })), forwarders: await loadForwarders(), lines: lines.map((l) => `+${l.phone.replace(/^\+/, "")}`) };
  }
  // Clave pública de MapTiler (estilo parecido a Google Maps). Es de navegador: se limita por dominio en MapTiler.
  const mapKey = /^[A-Za-z0-9]{10,64}$/.test(process.env.MAPTILER_KEY ?? "") ? process.env.MAPTILER_KEY! : null;
  return NextResponse.json({ date, today, role: user.role, name: user.name, mapKey, orders, inbox });
}

export async function POST(request: NextRequest) {
  const user = await getSession(request);
  if (!user) return NextResponse.json({ error: "Sesión requerida." }, { status: 401 });
  const body = await request.json().catch(() => ({})) as Record<string, unknown>;
  const action = String(body.action ?? ""), id = String(body.id ?? "");
  const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });
  const audit = (what: string, details: unknown) => db()`INSERT INTO crm_audit_log(action,details,actor_name) VALUES (${what}, ${JSON.stringify(details)}::text::jsonb, ${user.name})`.catch(() => null);

  // Pasos de entrega de una parada reenviada: administrador o motorizado.
  if (action === "dispatched" || action === "delivered" || action === "failed") {
    if (user.role !== "ADMIN" && user.role !== "COURIER") return fail("Solo administrador o motorizado.", 403);
    if (!uuid.test(id)) return fail("Parada inválida.");
    const note = short(body.note, 200);
    if (action === "failed" && !note) return fail("Escribe por qué no se entregó.");
    const rows = action === "dispatched"
      ? await db()`UPDATE reparto_stops SET shipped_at=now(), updated_at=now() WHERE id=${id} AND status='PENDING' RETURNING id`
      : action === "failed"
        ? await db()`UPDATE reparto_stops SET shipped_at=NULL, attempts=attempts+1, note=${note}, updated_at=now() WHERE id=${id} AND status='PENDING' AND shipped_at IS NOT NULL RETURNING id`
        : await db()`UPDATE reparto_stops SET status='DONE', shipped_at=COALESCE(shipped_at,now()), updated_at=now() WHERE id=${id} AND status='PENDING' RETURNING id`;
    if (!rows.length) return fail(action === "failed" ? "Primero marca que salió a reparto." : "La parada cambió mientras tanto. Recarga la página.", 409);
    await audit(`REPARTO_STOP_${action.toUpperCase()}`, { id, note: note ?? undefined });
    return NextResponse.json({ ok: true });
  }

  if (user.role !== "ADMIN") return fail("Solo administradores.", 403);
  if (action === "saveForwarders") {
    const phones = await saveForwarders(body.phones);
    await audit("REPARTO_FORWARDERS_SAVE", { count: phones.length });
    return NextResponse.json({ ok: true, forwarders: phones });
  }
  if (action === "approve") {
    if (!uuid.test(id)) return fail("Parada inválida.");
    const date = isIsoDate(String(body.date ?? "")) ? String(body.date) : null;
    const total = Number(String(body.total ?? "0").replace(",", "."));
    const phoneRaw = short(body.phone, 30), phone = phoneRaw ? peruMobile(phoneRaw) : null;
    if (phoneRaw && !phone) return fail("El celular debe ser de 9 dígitos y empezar con 9.");
    if (!Number.isFinite(total) || total < 0 || total > 100000) return fail("El monto a cobrar no es válido.");
    const name = short(body.name, 80), address = short(body.address, 200);
    if (!name || !address) return fail("Falta el nombre y la dirección.");
    const district = limaDistrict(short(body.district, 60)) ?? short(body.district, 60);
    const location = short(body.locationUrl, 500);
    if (location && !/^https:\/\//.test(location)) return fail("El enlace de ubicación debe empezar con https://");
    const rows = await db()`UPDATE reparto_stops SET status='PENDING', name=${name}, phone=${phone}, address=${address}, district=${district}, reference=${short(body.reference, 200)},
      location_url=${location}, total_pen=${Math.round(total * 100) / 100}, items=${short(body.items, 200)}, delivery_date=${date}, updated_at=now()
      WHERE id=${id} AND status='DRAFT' RETURNING id`;
    if (!rows.length) return fail("Este borrador ya no existe.", 409);
    await audit("REPARTO_STOP_APPROVE", { id, date });
    return NextResponse.json({ ok: true });
  }
  if (action === "discard") {
    if (!uuid.test(id)) return fail("Parada inválida.");
    await db()`UPDATE reparto_stops SET status='DISCARDED', updated_at=now() WHERE id=${id} AND status IN ('DRAFT','PENDING')`;
    await audit("REPARTO_STOP_DISCARD", { id });
    return NextResponse.json({ ok: true });
  }
  return fail("Acción inválida.");
}
