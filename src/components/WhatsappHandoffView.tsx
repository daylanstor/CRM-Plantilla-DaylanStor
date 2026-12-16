"use client";
import { useEffect, useState } from "react";
import AppSidebar from "@/components/AppSidebar";
import { sendJson } from "@/lib/api-client";

type Item = { id: string; name: string; phone: string; source: string; leadLevel: string; product: string | null; lastInbound: string; lastMessage: string | null; bucket: "late" | "other" };

const sourceLabel: Record<string, string> = {
  META_AD: "Anuncio de Meta", META_POST: "Publicación de Meta", META_ENTRY_UNSPECIFIED: "Meta (sin detalle)", UNKNOWN: "Otro origen (TikTok, directo…)",
};

function elapsed(iso: string) {
  const hours = (Date.now() - new Date(iso).getTime()) / 3_600_000;
  if (hours < 1) return `hace ${Math.max(1, Math.round(hours * 60))} min`;
  if (hours < 48) return `hace ${Math.floor(hours)} h`;
  return `hace ${Math.floor(hours / 24)} días`;
}

// Lista para seguir la conversación desde el WhatsApp del celular (gratis), con botón directo al chat.
export default function WhatsappHandoffView() {
  const [items, setItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(true);
  const load = async () => {
    const response = await fetch("/api/mi-whatsapp", { cache: "no-store" });
    setItems(response.ok ? (await response.json()).items ?? [] : []);
    setLoading(false);
  };
  useEffect(() => { void load(); const timer = setInterval(() => void load(), 60_000); return () => clearInterval(timer); }, []);
  const done = async (item: Item) => {
    const r = await sendJson("/api/mi-whatsapp", { conversationId: item.id }, { fallback: "No se pudo marcar como atendido." });
    if (!r.ok) { window.alert(r.error); return; }
    setItems((current) => current.filter((row) => row.id !== item.id));
  };
  const row = (item: Item) => (
    <article className="wa-handoff-row" key={item.id}>
      <div className="wa-handoff-info">
        <b>{item.name}</b>
        <span>+{item.phone} · {sourceLabel[item.source] ?? "Otro origen"} · {elapsed(item.lastInbound)}</span>
        {item.lastMessage && <small>“{item.lastMessage}”</small>}
      </div>
      <div className="wa-handoff-actions">
        <a className="wa-handoff-open" href={`https://wa.me/${item.phone.replace(/\D/g, "")}`} target="_blank" rel="noopener noreferrer">💬 Abrir en mi WhatsApp</a>
        <a className="wa-handoff-chat" href={`/?conversation=${encodeURIComponent(item.id)}`}>Ver en CRM</a>
        <button onClick={() => void done(item)}>✓ Ya lo atendí</button>
      </div>
    </article>
  );
  const late = items.filter((item) => item.bucket === "late");
  const other = items.filter((item) => item.bucket === "other");
  return <main className="app-shell"><AppSidebar /><section className="crm-page">
    <header className="module-head"><div><p>ATENCIÓN DESDE EL CELULAR</p><h1>Atender en mi WhatsApp</h1>
      <span>Clientes que no vienen de tus anuncios de Meta (TikTok, directo…). Toca “Abrir en mi WhatsApp” para seguir la conversación desde tu celular, sin costo. “Ya lo atendí” lo quita de la lista hasta que el cliente vuelva a escribir.</span></div></header>
    <section className="task-grid">
      <article className="task-column"><h2>⏰ 12 horas o más sin escribir ({late.length})</h2>
        {loading ? <p className="wa-handoff-empty">Cargando…</p> : late.length ? late.map(row) : <p className="wa-handoff-empty">No hay clientes con 12 h o más sin escribir.</p>}</article>
      <article className="task-column"><h2>📲 Recientes, menos de 12 h ({other.length})</h2>
        {loading ? <p className="wa-handoff-empty">Cargando…</p> : other.length ? other.map(row) : <p className="wa-handoff-empty">No hay clientes recientes.</p>}</article>
    </section>
  </section></main>;
}
