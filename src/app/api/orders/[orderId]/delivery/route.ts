import { NextResponse } from "next/server";
import { db } from "@/lib/database";
import { canAccessConversation, getSession } from "@/lib/auth";
import { notify } from "@/lib/push";
import { formatMoney } from "@/lib/money";

// Envío de un pedido de Lima contra entrega, desde la página Pedidos. No envía mensajes al cliente.
//  dispatched → salió a reparto      failed → no se entregó (vuelve a "por despachar", guarda el motivo)
//  delivered  → entregado y cobrado (pedido Pagado, como al marcarlo pagado en el chat)
// Los pasos de provincia (Shalom) siguen en el chat porque cada uno le escribe al cliente.
type Context = { params: Promise<{ orderId: string }> };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACTIONS = new Set(["dispatched", "failed", "delivered"]);

export async function POST(request: Request, { params }: Context) {
  const { orderId } = await params;
  if (!uuid.test(orderId)) return NextResponse.json({ error: "Pedido inválido." }, { status: 400 });
  const user = await getSession(request); if (!user) return NextResponse.json({ error: "Sesión requerida." }, { status: 401 });
  const body = await request.json().catch(() => null);
  const action = String(body?.action ?? "");
  if (!ACTIONS.has(action)) return NextResponse.json({ error: "Paso inválido." }, { status: 400 });
  const note = typeof body?.note === "string" ? body.note.trim().replace(/\s+/g, " ").slice(0, 200) : "";
  const [order] = await db()`SELECT conversation_id::text AS "conversationId", status, payment_method AS "paymentMethod", shipped_at AS "shippedAt", items, total_pen::float AS total
    FROM sales_orders WHERE id=${orderId} LIMIT 1`;
  if (!order) return NextResponse.json({ error: "Pedido no encontrado." }, { status: 404 });
  if (user.role !== "COURIER" && !await canAccessConversation(user, order.conversationId)) return NextResponse.json({ error: "No tienes acceso a este pedido." }, { status: 403 });
  if (order.paymentMethod !== "CONTRA_ENTREGA") return NextResponse.json({ error: "Este paso es solo para pedidos de Lima contra entrega." }, { status: 409 });
  if (order.status !== "PENDING") return NextResponse.json({ error: "Este pedido ya no está pendiente." }, { status: 409 });
  if (action === "failed" && !note) return NextResponse.json({ error: "Escribe por qué no se entregó." }, { status: 400 });
  if (action === "failed" && !order.shippedAt) return NextResponse.json({ error: "Primero marca que salió a reparto." }, { status: 409 });
  const conversationId = order.conversationId as string;
  const lat = Number(body?.location?.lat), lng = Number(body?.location?.lng);
  const location = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : undefined;

  const changed = await db().begin(async (tx) => {
    if (action === "dispatched") {
      const rows = await tx`UPDATE sales_orders SET shipped_at=now(), updated_at=now() WHERE id=${orderId} AND status='PENDING' RETURNING id`;
      if (!rows.length) return false;
    } else if (action === "failed") {
      const rows = await tx`UPDATE sales_orders SET shipped_at=NULL, delivery_attempts=delivery_attempts+1, delivery_note=${note},
        delivery_failed_at=now(), updated_at=now() WHERE id=${orderId} AND status='PENDING' AND shipped_at IS NOT NULL RETURNING id`;
      if (!rows.length) return false;
    } else {
      const rows = await tx`UPDATE sales_orders SET status='PAID', paid_at=now(), shipped_at=COALESCE(shipped_at,now()), version=version+1, updated_at=now() WHERE id=${orderId} AND status='PENDING' RETURNING id`;
      if (!rows.length) return false;
      await tx`UPDATE conversations SET lead_level='WON', pipeline_stage='VENTA', updated_at=now() WHERE id=${conversationId}`;
      for (const item of Array.isArray(order.items) ? order.items : []) {
        if (typeof item?.name !== "string" || !item.name) continue;
        await tx`INSERT INTO contact_memories(contact_id,conversation_id,kind,subject)
          SELECT contact_id,id,'PURCHASE_COMPLETED',${item.name} FROM conversations WHERE id=${conversationId}
          ON CONFLICT(contact_id,kind,subject) DO UPDATE SET last_seen_at=now(),conversation_id=EXCLUDED.conversation_id`;
      }
    }
    await tx`INSERT INTO crm_audit_log(conversation_id,action,details,actor_name)
      VALUES (${conversationId},${`DELIVERY_${action.toUpperCase()}`},${JSON.stringify({ orderId, note: note || undefined, location })}::text::jsonb,${user.name})`;
    return true;
  });
  if (!changed) return NextResponse.json({ error: "El pedido cambió mientras tanto. Recarga la página." }, { status: 409 });
  if (action === "delivered") notify("ORDER", { title: "✅ Entrega confirmada", body: `{cliente} · ${formatMoney(Number(order.total ?? 0))} cobrado por ${user.name}` }, conversationId);
  return NextResponse.json({ ok: true });
}
