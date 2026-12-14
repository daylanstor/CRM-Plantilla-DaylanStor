import { db } from "@/lib/database";
import { limaDate } from "@/lib/lima-time";
import { AUTOMATIONS, automationNote, type AutomationKind } from "@/lib/automation-rules";

// Revisa las automatizaciones activas (máx. cada 5 min) y crea seguimientos internos. No envía mensajes.
// Un chat que ya tiene un seguimiento automático abierto no recibe otro hasta que se cierre.
let lastRun = 0;

type Candidate = { ref: string; conversationId: string; name: string | null; assignedUserId: string | null };

async function candidates(kind: AutomationKind, value: number): Promise<Candidate[]> {
  const today = limaDate();
  const limaHour = (new Date().getUTCHours() + 19) % 24;
  let rows: any[] = [];
  if (kind === "LIMA_NOT_DISPATCHED") {
    if (limaHour < value) return [];
    rows = await db()`SELECT o.id::text || ':' || ${today} AS ref, o.conversation_id::text AS "conversationId", ct.display_name AS name, c.assigned_user_id::text AS "assignedUserId"
      FROM sales_orders o JOIN conversations c ON c.id = o.conversation_id JOIN contacts ct ON ct.id = c.contact_id
      WHERE o.status = 'PENDING' AND o.payment_method = 'CONTRA_ENTREGA' AND o.shipped_at IS NULL
        AND (o.delivery_date IS NULL OR o.delivery_date <= ${today}::date) LIMIT 20`;
  } else if (kind === "DELIVERY_FAILED") {
    rows = await db()`SELECT o.id::text || ':' || o.delivery_failed_at::text AS ref, o.conversation_id::text AS "conversationId", ct.display_name AS name, c.assigned_user_id::text AS "assignedUserId"
      FROM sales_orders o JOIN conversations c ON c.id = o.conversation_id JOIN contacts ct ON ct.id = c.contact_id
      WHERE o.status = 'PENDING' AND o.payment_method = 'CONTRA_ENTREGA' AND o.shipped_at IS NULL
        AND o.delivery_failed_at IS NOT NULL AND o.delivery_failed_at <= now() - make_interval(hours => ${value}) LIMIT 20`;
  } else if (kind === "ADVANCE_WAITING") {
    rows = await db()`SELECT o.id::text AS ref, o.conversation_id::text AS "conversationId", ct.display_name AS name, c.assigned_user_id::text AS "assignedUserId"
      FROM sales_orders o JOIN conversations c ON c.id = o.conversation_id JOIN contacts ct ON ct.id = c.contact_id
      WHERE o.status = 'PENDING' AND o.payment_method = 'ADELANTO_YAPE' AND o.advance_paid_at IS NULL
        AND o.created_at <= now() - make_interval(hours => ${value}) AND o.created_at > now() - interval '30 days' LIMIT 20`;
  } else if (kind === "AGENCY_WAITING") {
    rows = await db()`SELECT o.id::text AS ref, o.conversation_id::text AS "conversationId", ct.display_name AS name, c.assigned_user_id::text AS "assignedUserId"
      FROM sales_orders o JOIN conversations c ON c.id = o.conversation_id JOIN contacts ct ON ct.id = c.contact_id
      WHERE o.status = 'PENDING' AND o.arrived_at IS NOT NULL AND o.arrived_at <= now() - make_interval(days => ${value}) LIMIT 20`;
  } else if (kind === "HOT_UNANSWERED") {
    rows = await db()`SELECT c.id::text || ':' || c.last_inbound_at::text AS ref, c.id::text AS "conversationId", ct.display_name AS name, c.assigned_user_id::text AS "assignedUserId"
      FROM conversations c JOIN contacts ct ON ct.id = c.contact_id
      WHERE c.lead_level IN ('HOT','PAYMENT_PENDING') AND c.last_inbound_at IS NOT NULL
        AND c.last_inbound_at > COALESCE(c.last_outbound_at, 'epoch'::timestamptz)
        AND c.last_inbound_at <= now() - make_interval(mins => ${value}) AND c.last_inbound_at > now() - interval '2 days' LIMIT 20`;
  } else if (kind === "COLD_FOLLOWUP") {
    rows = await db()`SELECT c.id::text || ':' || c.last_inbound_at::text AS ref, c.id::text AS "conversationId", ct.display_name AS name, c.assigned_user_id::text AS "assignedUserId"
      FROM conversations c JOIN contacts ct ON ct.id = c.contact_id
      WHERE c.lead_level IN ('INTERESTED','POTENTIAL') AND c.last_outbound_at IS NOT NULL AND c.last_inbound_at IS NOT NULL
        AND c.last_outbound_at > c.last_inbound_at
        AND c.last_inbound_at <= now() - make_interval(days => ${value})
        AND c.last_inbound_at > now() - make_interval(days => ${value + 7}) LIMIT 20`;
  }
  return rows.map((r) => ({ ref: String(r.ref), conversationId: String(r.conversationId), name: r.name ? String(r.name) : null, assignedUserId: r.assignedUserId ? String(r.assignedUserId) : null }));
}

export async function processAutomations() {
  if (Date.now() - lastRun < 5 * 60_000) return 0;
  lastRun = Date.now();
  if (process.env.AUTOMATIONS_ENABLED === "false") return 0;
  const active = await db()`SELECT kind, value FROM automation_rules WHERE active`;
  let created = 0;
  for (const rule of active) {
    const def = AUTOMATIONS.find((a) => a.kind === rule.kind);
    if (!def) continue;
    for (const c of await candidates(def.kind, Number(rule.value))) {
      const open = await db()`SELECT 1 FROM follow_up_tasks WHERE conversation_id = ${c.conversationId} AND status = 'OPEN' AND note LIKE '[Automático]%' LIMIT 1`;
      if (open.length) continue;
      const claimed = await db()`INSERT INTO automation_runs (kind, ref, conversation_id) VALUES (${def.kind}, ${c.ref}, ${c.conversationId})
        ON CONFLICT DO NOTHING RETURNING kind`;
      if (!claimed.length) continue;
      const note = automationNote(def.kind, c.name);
      await db().begin(async (tx) => {
        await tx`INSERT INTO follow_up_tasks (conversation_id, assigned_user_id, due_at, priority, note)
          VALUES (${c.conversationId}, ${c.assignedUserId}, now(), ${def.priority}, ${note})`;
        await tx`INSERT INTO crm_audit_log (conversation_id, action, details, actor_name)
          VALUES (${c.conversationId}, 'AUTOMATION', ${JSON.stringify({ kind: def.kind })}::text::jsonb, 'Automatización')`;
      });
      created++;
    }
  }
  return created;
}
