"use client";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { BRAND } from "@/lib/brand";

// Menú lateral agrupado: operación diaria arriba, equipo y negocio abajo.
type Counts = { conversations: number; attention: number; sales: number; metaAds: number; pendingOrders: number; overdueTasks: number; whatsappHandoff: number };
type Item = { href: string; icon: string; label: string; badge?: keyof Counts; alert?: boolean };

const main: Item[] = [
  { href: "/dashboard", icon: "⌂", label: "Inicio" },
];
const afterChats: Item[] = [
  { href: "/pedidos", icon: "▤", label: "Pedidos", badge: "pendingOrders", alert: true },
  { href: "/catalogo", icon: "◫", label: "Productos" },
  { href: "/tasks", icon: "✓", label: "Seguimientos", badge: "overdueTasks", alert: true },
  { href: "/mi-whatsapp", icon: "✆", label: "Atender en mi WhatsApp", badge: "whatsappHandoff", alert: true },
];
const team: Item[] = [
  { href: "/knowledge", icon: "✧", label: "Vendedor IA" },
];
const business: Item[] = [
  { href: "/campaigns", icon: "✦", label: "Campañas Meta" },
  { href: "/contacts", icon: "◉", label: "Contactos" },
  { href: "/opportunities", icon: "◇", label: "Oportunidades" },
  { href: "/insights", icon: "↗", label: "Métricas IA" },
];
const chatViews = [
  { view: "", label: "Todas", badge: "conversations" as const },
  { view: "atencion", label: "Necesita atención", badge: "attention" as const, alert: true },
  { view: "ventas", label: "Ventas", badge: "sales" as const },
  { view: "meta", label: "Anuncios Meta", badge: "metaAds" as const },
];

export default function AppSidebar() {
  const pathname = usePathname();
  const [counts, setCounts] = useState<Counts | null>(null);
  const [currentView, setCurrentView] = useState("");
  const [open, setOpen] = useState(false);

  useEffect(() => {
    setCurrentView(new URLSearchParams(window.location.search).get("vista") ?? "");
    let active = true;
    const load = () => fetch("/api/nav-counts", { cache: "no-store" }).then(r => r.ok ? r.json() : null).then(data => { if (active && data) setCounts(data); }).catch(() => {});
    load();
    const timer = window.setInterval(load, 60000);
    return () => { active = false; window.clearInterval(timer); };
  }, []);

  const badge = (key?: keyof Counts, alert?: boolean) => {
    const value = key && counts ? counts[key] : 0;
    return value ? <b className={`nav-badge ${alert ? "alert" : ""}`}>{value > 999 ? "999+" : value}</b> : null;
  };
  const link = (item: Item) => <a key={item.href} href={item.href} className={pathname === item.href ? "active" : ""}><i className="nav-icon">{item.icon}</i><span>{item.label}</span>{badge(item.badge, item.alert)}</a>;
  const onChats = pathname === "/";

  return <nav className={`global-sidebar ys-sidebar ${open ? "open" : ""}`} aria-label="Navegación principal">
    <div className="ys-top">
      <a className="sidebar-brand" href="/dashboard" aria-label={BRAND.name}><strong>{BRAND.product}</strong></a>
      <button className="ys-menu-toggle" aria-label="Abrir menú" aria-expanded={open} onClick={() => setOpen(v => !v)}>☰</button>
    </div>
    <span className="sidebar-tagline">{BRAND.tagline.toUpperCase()}</span>
    <div className="ys-links">
      {main.map(link)}
      <a href="/" className={onChats ? "active" : ""}><i className="nav-icon">◌</i><span>Conversaciones</span>{badge("attention", true)}</a>
      {onChats && <div className="ys-sub">{chatViews.map(item => <a key={item.view} href={item.view ? `/?vista=${item.view}` : "/"} className={currentView === item.view ? "active" : ""}><span>{item.label}</span>{badge(item.badge, item.alert)}</a>)}</div>}
      {afterChats.map(link)}
      <p className="ys-group">MI EQUIPO</p>
      {team.map(link)}
      <p className="ys-group">MI NEGOCIO</p>
      {business.map(link)}
      {link({ href: "/settings", icon: "⚙", label: "Configuración" })}
    </div>
    <div className="ys-store"><span className="ys-store-avatar">{BRAND.name.slice(0, 1).toUpperCase()}</span><span><strong>{BRAND.name}</strong><small><i className="online" />Sistema operativo</small></span></div>
  </nav>;
}
