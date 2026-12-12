"use client";
import { useEffect, useMemo, useState } from "react";
import AppSidebar from "@/components/AppSidebar";

type Item = {
  id: string; conversationId: string; name: string; phone: string; city: string | null; leadLevel: string; product: string | null;
  lastInboundAt: string | null; lastOutboundAt: string | null; waitingReply: boolean; summary: string | null; nextStep: string | null;
  action: string | null; reason: string | null; classifiedAt: string | null; tags: string[];
};
const lanes = ["NEW", "INTERESTED", "POTENTIAL", "HOT", "PAYMENT_PENDING", "WON", "LOST"] as const;
const laneName: Record<string, string> = { NEW: "Nuevos", INTERESTED: "Interesados", POTENTIAL: "Potenciales", HOT: "Calientes", PAYMENT_PENDING: "Pago pendiente", WON: "Ganados", LOST: "Perdidos" };
const actionName: Record<string, string> = { llamar: "📞 Llamar", escribir: "💬 Escribir", esperar: "⏳ Esperar", cerrado: "✔ Cerrado" };
const filters = [["all", "Todos"], ["llamar", "📞 Llamar"], ["escribir", "💬 Escribir"], ["esperar", "⏳ Esperar"]] as const;

function ago(value: string | null) {
  if (!value) return "";
  const minutes = Math.max(0, Math.round((Date.now() - new Date(value).getTime()) / 60000));
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `hace ${hours} h` : `hace ${Math.round(hours / 24)} d`;
}

export function OpportunitiesBoard() {
  const [items, setItems] = useState<Item[]>([]);
  const [pending, setPending] = useState(0);
  const [canClassify, setCanClassify] = useState(false);
  const [filter, setFilter] = useState<string>("all");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const load = async () => {
    const response = await fetch("/api/opportunities", { cache: "no-store" });
    if (!response.ok) return;
    const data = await response.json();
    setItems(data.items ?? []); setPending(Number(data.pending ?? 0)); setCanClassify(Boolean(data.canClassify));
  };
  useEffect(() => { void load(); const timer = setInterval(() => void load(), 60000); return () => clearInterval(timer); }, []);
  const move = async (item: Item, leadLevel: string) => {
    await fetch(`/api/conversations/${item.conversationId}/workspace`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "update", leadLevel }) });
    void load();
  };
  const classify = async () => {
    setBusy(true); setNotice(null);
    const response = await fetch("/api/opportunities", { method: "POST" });
    const data = await response.json().catch(() => null);
    setBusy(false);
    setNotice(response.ok ? `La IA revisó ${data?.done ?? 0} conversaciones.` : data?.error ?? "No se pudo clasificar ahora.");
    void load();
  };
  const visible = useMemo(() => items.filter((item) => filter === "all" || item.action === filter), [items, filter]);
  const toCall = items.filter((item) => item.action === "llamar" && !["WON", "LOST"].includes(item.leadLevel)).length;
  const toWrite = items.filter((item) => item.action === "escribir").length;
  const hot = items.filter((item) => ["HOT", "PAYMENT_PENDING"].includes(item.leadLevel)).length;

  return <main className="app-shell"><AppSidebar /><section className="crm-page opp-page">
    <header className="module-head"><div><p>GESTIÓN COMERCIAL</p><h1>Oportunidades</h1>
      <span>Solo chats que llegaron por anuncios de Meta. La IA lee cada conversación y ubica al cliente en su etapa, con el motivo y qué hacer. Si mueves a alguien a mano, se respeta hasta que vuelva a escribir.</span></div>
      {canClassify && <button className="primary-button" onClick={() => void classify()} disabled={busy}>{busy ? "Clasificando…" : `Clasificar ahora${pending ? ` (${pending} pendientes)` : ""}`}</button>}
    </header>
    {notice && <p className="opp-notice">{notice}</p>}
    <div className="module-kpis opp-kpis">
      <article><span>Para llamar</span><b>{toCall}</b></article>
      <article><span>Para escribir</span><b>{toWrite}</b></article>
      <article><span>Calientes y pago pendiente</span><b>{hot}</b></article>
    </div>
    <div className="opp-filters">{filters.map(([key, label]) => <button key={key} className={filter === key ? "on" : ""} onClick={() => setFilter(key)}>{label}</button>)}</div>
    <div className="kanban">{lanes.map((lane) => {
      const cards = visible.filter((item) => item.leadLevel === lane);
      return <section key={lane} className={`kanban-lane lane-${lane.toLowerCase()}`}><header><b>{laneName[lane]}</b><span>{cards.length}</span></header>
        {cards.map((item) => <article key={item.conversationId} className={`deal-card opp-card ${item.action ? `act-${item.action}` : ""}`}>
          <div className="opp-top"><strong>{item.name}</strong>{item.action && <em className={`opp-action ${item.action}`}>{actionName[item.action]}</em>}</div>
          <small>{[item.product, item.city].filter(Boolean).join(" · ") || item.phone}</small>
          {item.reason && <p className="opp-reason">{item.reason}</p>}
          {item.nextStep && item.action !== "cerrado" && <p className="opp-next">→ {item.nextStep}</p>}
          <p className="opp-time">{item.waitingReply ? <b>Espera respuesta · </b> : null}Cliente escribió {ago(item.lastInboundAt) || "—"}</p>
          {!item.classifiedAt && <p className="opp-time">Aún sin revisar por la IA</p>}
          <div>{item.tags.map((tag) => <i key={tag}>{tag}</i>)}</div>
          <div className="opp-buttons"><a href={`tel:${item.phone}`}>📞 Llamar</a><a href={`/?conversation=${encodeURIComponent(item.conversationId)}`}>Abrir chat</a></div>
          <select value={item.leadLevel} onChange={(event) => void move(item, event.target.value)} aria-label={`Mover a etapa para ${item.name}`}>{lanes.map((value) => <option key={value} value={value}>{laneName[value]}</option>)}</select>
        </article>)}
      </section>;
    })}</div>
  </section></main>;
}
