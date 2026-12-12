import { NextResponse } from "next/server";
import { db } from "@/lib/database";
import { getSession } from "@/lib/auth";

// Último pedido registrado (para el sonido de "compra" en el CRM). Solo lectura y liviano.
export async function GET(request: Request) {
  const user = await getSession(request);
  if (!user) return NextResponse.json({ error: "Sesión requerida." }, { status: 401 });
  const assignedUserId = user.role === "ADMIN" ? null : user.id;
  const [row] = await db()`SELECT sale.id::text AS id, sale.total_pen::text AS "totalPen", sale.items, sale.created_at AS "createdAt"
    FROM sales_orders sale JOIN conversations conversation ON conversation.id = sale.conversation_id
    WHERE sale.status <> 'CANCELLED' AND (${assignedUserId}::uuid IS NULL OR conversation.assigned_user_id = ${assignedUserId}::uuid)
    ORDER BY sale.created_at DESC LIMIT 1`;
  if (!row) return NextResponse.json({ latest: null });
  const items = Array.isArray(row.items) ? row.items : [];
  const first = items[0] as { name?: string; quantity?: number } | undefined;
  return NextResponse.json({ latest: { id: row.id, totalPen: row.totalPen, createdAt: row.createdAt,
    summary: first ? `${first.quantity ?? 1} × ${String(first.name ?? "").slice(0, 60)}${items.length > 1 ? ` y ${items.length - 1} más` : ""}` : "" } });
}
