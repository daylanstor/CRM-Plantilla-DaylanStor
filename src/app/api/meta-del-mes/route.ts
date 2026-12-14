import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/database";
import { getSession } from "@/lib/auth";
import { goalPlan } from "@/lib/goal-rules";
import { limaDate, limaStart, monthInfo } from "@/lib/lima-time";

// Meta del mes: cuánto quieres vender y cómo vas. Cuenta los pedidos no cancelados por su fecha de registro (hora de Lima).
const isMonth = (value: unknown): value is string => typeof value === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);

export async function GET(request: NextRequest) {
  const user = await getSession(request);
  if (!user) return NextResponse.json({ error: "Sesión requerida." }, { status: 401 });
  if (user.role !== "ADMIN") return NextResponse.json({ error: "Solo administradores." }, { status: 403 });
  const today = limaDate();
  const asked = request.nextUrl.searchParams.get("month");
  const month = isMonth(asked) ? asked : today.slice(0, 7);
  const info = monthInfo(month);
  const [goalRow] = await db()`SELECT goal_pen::float AS goal FROM business_goals WHERE month=${info.first}::date`;
  const [days, totals] = await Promise.all([
    db()`SELECT to_char(created_at AT TIME ZONE 'America/Lima','YYYY-MM-DD') AS date, SUM(total_pen)::float AS revenue, COUNT(*)::int AS orders
      FROM sales_orders WHERE status<>'CANCELLED' AND created_at >= ${limaStart(info.first)}::timestamptz AND created_at < ${limaStart(info.next)}::timestamptz
      GROUP BY 1 ORDER BY 1`,
    db()`SELECT COUNT(*)::int AS orders, COALESCE(SUM(total_pen) FILTER (WHERE status='PAID'),0)::float AS paid,
        COUNT(*) FILTER (WHERE status='PAID')::int AS "paidOrders"
      FROM sales_orders WHERE status<>'CANCELLED' AND created_at >= ${limaStart(info.first)}::timestamptz AND created_at < ${limaStart(info.next)}::timestamptz`,
  ]);
  const goal = goalRow ? Number(goalRow.goal) : 0;
  const plan = goalPlan(goal, days.map((d) => ({ date: String(d.date), revenue: Number(d.revenue) })), info, today);
  return NextResponse.json({ month, today, hasGoal: goal > 0, plan, orders: Number(totals[0].orders), paid: Number(totals[0].paid), paidOrders: Number(totals[0].paidOrders),
    days: days.map((d) => ({ date: String(d.date), revenue: Number(d.revenue), orders: Number(d.orders) })) });
}

export async function PUT(request: NextRequest) {
  const user = await getSession(request);
  if (!user) return NextResponse.json({ error: "Sesión requerida." }, { status: 401 });
  if (user.role !== "ADMIN") return NextResponse.json({ error: "Solo administradores." }, { status: 403 });
  const body = await request.json().catch(() => null);
  const goal = Number(body?.goalPen);
  if (!isMonth(body?.month)) return NextResponse.json({ error: "Mes inválido." }, { status: 400 });
  if (!Number.isFinite(goal) || goal <= 0 || goal > 100_000_000) return NextResponse.json({ error: "Escribe una meta mayor a cero." }, { status: 400 });
  const first = monthInfo(body.month).first;
  await db()`INSERT INTO business_goals (month, goal_pen) VALUES (${first}::date, ${goal.toFixed(2)}::numeric)
    ON CONFLICT (month) DO UPDATE SET goal_pen=EXCLUDED.goal_pen, updated_at=now()`;
  await db()`INSERT INTO crm_audit_log(action,details,actor_name) VALUES ('GOAL_SET',${JSON.stringify({ month: body.month, goalPen: goal })}::text::jsonb,${user.name})`;
  return NextResponse.json({ ok: true });
}
