"use client";
import BotTestLauncher from "@/components/BotTestLauncher";
import { ThemePicker } from "@/components/ThemeLayer";
import SaleChime from "@/components/SaleChime";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { BRAND } from "@/lib/brand";

// Menú lateral agrupado: operación diaria arriba, equipo y negocio abajo.
type Counts = { conversations: number; attention: number; sales: number; metaAds: number; pendingOrders: number; overdueTasks: number; whatsappHandoff: number; userName?: string };
type Item = { href: string; icon: string; label: string; badge?: keyof Counts; alert?: boolean };

const main: Item[] = [
  { href: "/dashboard", icon: "⌂", label: "Inicio" },
  { href: "/mi-dia", icon: "☀", label: "Mi día" },
];
const afterChats: Item[] = [
  { href: "/pedidos", icon: "▤", label: "Pedidos", badge: "pendingOrders", alert: true },
  { href: "/por-cobrar", icon: "S/", label: "Por cobrar" },
  { href: "/reparto", icon: "🛵", label: "Hoja de reparto" },
  { href: "/envios-shalom", icon: "🚚", label: "Envíos Shalom" },
  { href: "/catalogo", icon: "◫", label: "Productos" },
  { href: "/inventario", icon: "▣", label: "Inventario" },
  { href: "/mi-tienda", icon: "🛍", label: "Tienda online" },
  { href: "/tasks", icon: "✓", label: "Seguimientos", badge: "overdueTasks", alert: true },
  { href: "/mi-whatsapp", icon: "✆", label: "Atender en mi WhatsApp", badge: "whatsappHandoff", alert: true },
];
const team: Item[] = [
  { href: "/knowledge", icon: "✧", label: "Vendedor IA" },
  { href: "/probar-ia", icon: "💬", label: "Probar IA" },
  { href: "/rompevistos", icon: "↻", label: "Rompevistos" },
  { href: "/difusiones", icon: "📣", label: "Difusiones" },
  { href: "/automatizaciones", icon: "⚡", label: "Automatizaciones" },
];
const business: Item[] = [
  { href: "/meta-del-mes", icon: "◎", label: "Meta del mes" },
  { href: "/reportes", icon: "▥", label: "Reportes" },
  { href: "/meta-ads", icon: "▦", label: "Métricas Meta" },
  { href: "/subir-campana", icon: "🚀", label: "Subir campaña" },
  { href: "/cuentas-meta", icon: "🗂", label: "Cuentas publicitarias" },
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
  const [sheet, setSheet] = useState(false);
  useEffect(() => { document.body.classList.toggle("m-sheet-open", sheet); }, [sheet]);

  useEffect(() => {
    setCurrentView(new URLSearchParams(window.location.search).get("vista") ?? "");
    let active = true;
    const load = () => fetch("/api/nav-counts", { cache: "no-store" }).then(r => r.ok ? r.json() : null).then(data => { if (active && data) setCounts(data); }).catch(() => {});
    load();
    const timer = window.setInterval(load, 60000);
    return () => { active = false; window.clearInterval(timer); };
  }, []);

  const badge = (key?: keyof Counts, alert?: boolean) => {
    const value = key && counts ? Number(counts[key] ?? 0) : 0;
    return value ? <b className={`nav-badge ${alert ? "alert" : ""}`}>{value > 999 ? "999+" : value}</b> : null;
  };
  const link = (item: Item) => <a key={item.href} href={item.href} className={pathname === item.href ? "active" : ""}><i className="nav-icon">{item.icon}</i><span>{item.label}</span>{badge(item.badge, item.alert)}</a>;
  const onChats = pathname === "/";

  const count = (key: keyof Counts) => (counts?.[key] as number | undefined) ?? 0;
  const dot = (value: number) => value ? <b className="m-badge">{value > 99 ? "99+" : value}</b> : null;
  const tab = (href: string, icon: React.ReactNode, label: string, active: boolean, value = 0) => <a href={href} className={`m-tab ${active ? "active" : ""}`}><span className="m-tab-icon">{icon}{dot(value)}</span><small>{label}</small></a>;
  const sheetLink = (href: string, icon: string, label: string, value = 0) => <a key={href} href={href} className={pathname === href ? "active" : ""}><i>{icon}</i><span>{label}</span>{value ? <b>{value}</b> : <em>›</em>}</a>;
  const pendingWork = count("attention") + count("overdueTasks") + count("whatsappHandoff");

  return <>
  <BotTestLauncher />
  <SaleChime />
  {/* Celular: barra inferior tipo app (Inicio · Chats · Menú · Pedidos · Productos) y menú completo en hoja. */}
  <nav className="m-tabbar" aria-label="Navegación del celular">
    {tab("/dashboard", <svg viewBox="0 0 24 24"><path d="M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6h-6v6H5a1 1 0 0 1-1-1z"/></svg>, "Inicio", pathname === "/dashboard")}
    {tab("/", <svg viewBox="0 0 24 24"><path d="M4 12a8 8 0 1 1 3.3 6.5L4 20l1.2-3.4A8 8 0 0 1 4 12z"/><circle cx="8.5" cy="12" r=".6"/><circle cx="12" cy="12" r=".6"/><circle cx="15.5" cy="12" r=".6"/></svg>, "Chats", onChats, count("attention"))}
    <button className="m-tab-center" aria-label="Abrir menú" onClick={() => setSheet(true)}><svg viewBox="0 0 24 24"><rect x="4" y="4" width="6.5" height="6.5" rx="2"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="2"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="2"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="2"/></svg>{pendingWork ? <b className="m-badge yellow">{pendingWork > 99 ? "99+" : pendingWork}</b> : null}</button>
    {tab("/pedidos", <svg viewBox="0 0 24 24"><rect x="3.5" y="6" width="17" height="12" rx="2.5"/><path d="M3.5 10h17M8 14h3"/></svg>, "Pedidos", pathname === "/pedidos", count("pendingOrders"))}
    {tab("/catalogo", <svg viewBox="0 0 24 24"><path d="M5 9h14l-1.2 9.2a2 2 0 0 1-2 1.8H8.2a2 2 0 0 1-2-1.8z"/><path d="M8.5 9V7.5a3.5 3.5 0 0 1 7 0V9"/></svg>, "Productos", pathname === "/catalogo")}
  </nav>
  {sheet && <div className="m-sheet" role="dialog" aria-label="Menú">
    <header><a href="/dashboard" className="m-sheet-brand">{BRAND.product}</a><button aria-label="Cerrar menú" onClick={() => setSheet(false)}>✕</button></header>
    <div className="m-sheet-store"><span>{BRAND.name.slice(0, 2).toUpperCase()}</span><strong>{BRAND.name}</strong></div>
    <a className="m-sheet-cta" href="/mi-dia"><span>☀ Mi día: lo que toca hoy</span><em>›</em></a>
    <a className="m-sheet-tasks" href="/tasks"><span>📋 Seguimientos</span>{count("overdueTasks") ? <b>{count("overdueTasks")}</b> : <em>›</em>}</a>
    <a className="m-sheet-cta" href="/?vista=atencion"><span>💬 Chats que te esperan</span>{count("attention") ? <b>{count("attention")}</b> : <em>›</em>}</a>
    <p>MI EQUIPO</p>
    <div className="m-sheet-team"><a href="/knowledge"><span>IA</span><small>Vendedor IA</small></a><a href="/probar-ia"><span>💬</span><small>Probar IA</small></a><a href="/rompevistos"><span>↻</span><small>Rompevistos</small></a><a href="/settings"><span>+</span><small>Sumar</small></a></div>
    <p>MI NEGOCIO</p>
    <div className="m-sheet-links">
      {sheetLink("/mi-whatsapp", "✆", "Atender en mi WhatsApp", count("whatsappHandoff"))}
      {sheetLink("/?vista=meta", "✦", "Chats de anuncios Meta", count("metaAds"))}
      {sheetLink("/por-cobrar", "💰", "Por cobrar")}
      {sheetLink("/reparto", "🛵", "Hoja de reparto")}
      {sheetLink("/envios-shalom", "🚚", "Envíos Shalom")}
      {sheetLink("/inventario", "📦", "Inventario")}
      {sheetLink("/mi-tienda", "🛍", "Tienda online")}
      {sheetLink("/difusiones", "📣", "Difusiones")}
      {sheetLink("/automatizaciones", "⚡", "Automatizaciones")}
      {sheetLink("/meta-del-mes", "🎯", "Meta del mes")}
      {sheetLink("/reportes", "📈", "Reportes")}
      {sheetLink("/meta-ads", "📊", "Métricas Meta")}
      {sheetLink("/subir-campana", "🚀", "Subir campaña")}
      {sheetLink("/cuentas-meta", "🗂", "Cuentas publicitarias")}
      {sheetLink("/campaigns", "📣", "Campañas Meta")}
      {sheetLink("/contacts", "👥", "Contactos")}
      {sheetLink("/opportunities", "◇", "Oportunidades")}
      {sheetLink("/insights", "📈", "Métricas IA")}
      {sheetLink("/settings", "⚙", "Configuración")}
    </div>
    <p>TEMA</p>
    <ThemePicker compact />
    <footer><span>{(counts?.userName || BRAND.name).slice(0, 2).toUpperCase()}</span>{counts?.userName || BRAND.name}<button onClick={() => fetch("/api/auth/logout", { method: "POST" }).finally(() => { window.location.href = "/login"; })}>Salir</button></footer>
  </div>}
  <nav className={`global-sidebar ys-sidebar ${open ? "open" : ""}`} aria-label="Navegación principal">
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
    <ThemePicker />
  </nav></>;
}
