import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/database";
import { getSession } from "@/lib/auth";

// Inventario: stock = ingresos y ajustes registrados − unidades de pedidos no cancelados desde que se empezó a contar.
// El nombre de un pedido puede llevar " · color X": cuenta para el producto igual.
const clean = (value: unknown, max: number) => typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, max) : "";

async function guard(request: NextRequest) {
  const user = await getSession(request);
  if (!user) return { error: NextResponse.json({ error: "Sesión requerida." }, { status: 401 }) };
  if (user.role !== "ADMIN") return { error: NextResponse.json({ error: "Solo administradores." }, { status: 403 }) };
  return { user };
}

export async function GET(request: NextRequest) {
  const { error } = await guard(request); if (error) return error;
  const [items, catalog, moves] = await Promise.all([
    db()`SELECT p.product, p.low_alert AS "lowAlert", p.started_at AS "startedAt",
        COALESCE((SELECT SUM(m.quantity) FROM inventory_moves m WHERE m.product=p.product),0)::int AS entered,
        COALESCE((SELECT SUM((i->>'quantity')::numeric) FROM sales_orders o, jsonb_array_elements(o.items) i
          WHERE o.status<>'CANCELLED' AND o.created_at >= p.started_at
            AND (i->>'name' = p.product OR left(i->>'name', length(p.product) + 9) = p.product || ' · color')),0)::int AS sold,
        COALESCE((SELECT SUM((i->>'quantity')::numeric) FROM sales_orders o, jsonb_array_elements(o.items) i
          WHERE o.status<>'CANCELLED' AND o.created_at > now() - interval '14 days' AND o.created_at >= p.started_at
            AND (i->>'name' = p.product OR left(i->>'name', length(p.product) + 9) = p.product || ' · color')),0)::int AS "sold14"
      FROM inventory_products p ORDER BY p.product`,
    db()`SELECT title FROM knowledge_entries WHERE category='PRODUCTO' AND status='APPROVED' ORDER BY title`,
    db()`SELECT product, quantity, note, actor_name AS actor, created_at AS "createdAt" FROM inventory_moves ORDER BY created_at DESC LIMIT 40`,
  ]);
  return NextResponse.json({
    items: items.map((r) => ({ product: String(r.product), lowAlert: Number(r.lowAlert), startedAt: r.startedAt, entered: Number(r.entered), sold: Number(r.sold),
      stock: Number(r.entered) - Number(r.sold), perDay: Number(r.sold14) / 14 })),
    catalog: catalog.map((r) => String(r.title)), moves });
}

export async function POST(request: NextRequest) {
  const { user, error } = await guard(request); if (error) return error;
  const body = await request.json().catch(() => null);
  const product = clean(body?.product, 180);
  if (!product) return NextResponse.json({ error: "Elige un producto." }, { status: 400 });
  const action = body?.action;
  if (action === "track") {
    const stock = Number(body?.stock), alert = Number(body?.lowAlert ?? 3);
    if (!Number.isInteger(stock) || stock < 0 || stock > 1_000_000) return NextResponse.json({ error: "Escribe cuántas unidades tienes hoy (0 o más)." }, { status: 400 });
    if (!Number.isInteger(alert) || alert < 0 || alert > 100_000) return NextResponse.json({ error: "El aviso de stock bajo debe ser un número entero." }, { status: 400 });
    const created = await db().begin(async (tx) => {
      const rows = await tx`INSERT INTO inventory_products (product, low_alert) VALUES (${product}, ${alert}) ON CONFLICT (product) DO NOTHING RETURNING product`;
      if (!rows.length) return false;
      if (stock > 0) await tx`INSERT INTO inventory_moves (product, quantity, note, actor_name) VALUES (${product}, ${stock}, 'Stock inicial', ${user!.name})`;
      return true;
    });
    if (!created) return NextResponse.json({ error: "Ese producto ya se está contando." }, { status: 409 });
    return NextResponse.json({ ok: true });
  }
  if (action === "move") {
    const quantity = Number(body?.quantity);
    if (!Number.isInteger(quantity) || quantity === 0 || Math.abs(quantity) > 1_000_000) return NextResponse.json({ error: "Escribe una cantidad entera distinta de cero." }, { status: 400 });
    const note = clean(body?.note, 160) || (quantity > 0 ? "Ingreso de mercadería" : "Ajuste");
    const rows = await db()`INSERT INTO inventory_moves (product, quantity, note, actor_name)
      SELECT ${product}, ${quantity}, ${note}, ${user!.name} WHERE EXISTS (SELECT 1 FROM inventory_products WHERE product=${product}) RETURNING id`;
    if (!rows.length) return NextResponse.json({ error: "Ese producto no se está contando." }, { status: 404 });
    return NextResponse.json({ ok: true });
  }
  if (action === "alert") {
    const alert = Number(body?.lowAlert);
    if (!Number.isInteger(alert) || alert < 0 || alert > 100_000) return NextResponse.json({ error: "El aviso debe ser un número entero." }, { status: 400 });
    await db()`UPDATE inventory_products SET low_alert=${alert} WHERE product=${product}`;
    return NextResponse.json({ ok: true });
  }
  if (action === "untrack") {
    await db()`DELETE FROM inventory_products WHERE product=${product}`;
    return NextResponse.json({ ok: true });
  }
  return NextResponse.json({ error: "Acción inválida." }, { status: 400 });
}
