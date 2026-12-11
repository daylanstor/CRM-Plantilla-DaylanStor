"use client";
import { useEffect, useState } from "react";
import { BRAND } from "@/lib/brand";

// Inicio en el celular: saludo, resultados de 30 días en tarjetas deslizables y tareas del día.
// Solo se muestra en pantallas chicas (ver mobile.css); en computadora sigue el panel completo.
type Counts = { attention: number; pendingOrders: number; overdueTasks: number; whatsappHandoff: number; conversations: number; userName?: string; role?: string };
type Kpis = { amount: number; conversionRate: number; withSale: number; orders: number; incoming: number };

const money = (value: number) => `S/ ${Number(value || 0).toLocaleString("es-PE", { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;
const pct = (value: number) => `${(Number(value || 0) * 100).toFixed(1)}%`;

export default function MobileHome() {
  const [counts, setCounts] = useState<Counts | null>(null);
  const [kpis, setKpis] = useState<{ now: Kpis; before: Kpis | null } | null>(null);
  const [greeting, setGreeting] = useState("Hola");

  useEffect(() => {
    const hour = Number(new Intl.DateTimeFormat("es-PE", { hour: "numeric", hour12: false, timeZone: "America/Lima" }).format(new Date()));
    setGreeting(hour < 12 ? "Buenos días" : hour < 19 ? "Buenas tardes" : "Buenas noches");
    fetch("/api/nav-counts", { cache: "no-store" }).then(r => r.ok ? r.json() : null).then(data => {
      if (!data) return;
      setCounts(data);
      if (data.role === "ADMIN") fetch("/api/analytics/panel?compare=1", { cache: "no-store" }).then(r => r.ok ? r.json() : null)
        .then(panel => { if (panel?.kpis) setKpis({ now: panel.kpis, before: panel.previous }); }).catch(() => {});
    }).catch(() => {});
  }, []);

  const name = (counts?.userName || BRAND.name).split(" ")[0];
  const diff = kpis?.before ? (kpis.now.conversionRate - kpis.before.conversionRate) * 100 : null;
  const tasks = [
    counts?.attention ? { text: `${counts.attention} ${counts.attention === 1 ? "chat te espera" : "chats te esperan"}`, href: "/?vista=atencion", cta: "Ver chats", icon: "💬" } : null,
    counts?.pendingOrders ? { text: `${counts.pendingOrders} ${counts.pendingOrders === 1 ? "pedido por confirmar" : "pedidos por confirmar"}`, href: "/pedidos", cta: "Ver pedidos", icon: "📦" } : null,
    counts?.overdueTasks ? { text: `${counts.overdueTasks} ${counts.overdueTasks === 1 ? "seguimiento vencido" : "seguimientos vencidos"}`, href: "/tasks", cta: "Ver", icon: "⏰" } : null,
    counts?.whatsappHandoff ? { text: `${counts.whatsappHandoff} para atender en tu WhatsApp`, href: "/mi-whatsapp", cta: "Ver", icon: "📱" } : null,
  ].filter(Boolean) as Array<{ text: string; href: string; cta: string; icon: string }>;

  return <section className="m-home" aria-label="Inicio">
    <header className="m-home-head">
      <h1>{greeting}, {name}</h1>
      <a href="/settings" className="m-home-avatar" aria-label="Configuración">{name.slice(0, 1).toUpperCase()}</a>
    </header>
    <div className="m-home-store"><span>{BRAND.name.slice(0, 2).toUpperCase()}</span>{BRAND.name}</div>

    {kpis && <>
      <div className="m-home-title"><h2>Tus resultados</h2><span>30 días</span></div>
      <div className="m-home-cards">
        <article><span>Monto en pedidos</span><b>{money(kpis.now.amount)}</b>{kpis.before ? <small>{money(kpis.before.amount)} antes</small> : null}</article>
        <article><span>Conversión</span><b>{pct(kpis.now.conversionRate)}</b>{diff !== null ? <small className={diff < 0 ? "down" : "up"}>{diff >= 0 ? "+" : ""}{diff.toFixed(1)} pp vs. antes</small> : null}</article>
        <article><span>Ventas</span><b>{kpis.now.withSale}</b><small>de {kpis.now.incoming} clientes</small></article>
        <article><span>Pedidos</span><b>{kpis.now.orders}</b><small>registrados</small></article>
      </div>
    </>}

    <article className="m-home-tasks">
      <header><h2>Tareas</h2>{tasks.length ? <b>{tasks.length}</b> : null}</header>
      {tasks.length ? tasks.map(task => <a key={task.href} href={task.href}><i>{task.icon}</i><span>{task.text}</span><em>{task.cta}</em></a>)
        : <p>Todo al día. No hay chats ni pedidos pendientes. ✨</p>}
    </article>
    {kpis && <p className="m-home-more">Más abajo tienes el panel completo ↓</p>}
  </section>;
}
