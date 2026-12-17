// Menú del CRM en un solo lugar: la barra lateral (computadora) y la hoja de menú (celular) se dibujan desde aquí.
// Para agregar una sección nueva basta con sumarla a su grupo; un test revisa que cada enlace tenga su página.
export type NavBadge = "pendingOrders" | "overdueTasks" | "whatsappHandoff" | "metaAds";
export type NavItem = { href: string; icon: string; label: string; badge?: NavBadge; alert?: boolean };
export type NavGroup = { title: string; items: NavItem[] };

// Arriba, sin título: lo del día a día. "Conversaciones" se dibuja aparte (tiene sus vistas).
export const NAV_TOP: NavItem[] = [
  { href: "/dashboard", icon: "⌂", label: "Inicio" },
  { href: "/mi-dia", icon: "☀", label: "Mi día" },
  { href: "/equipo-ia", icon: "🤖", label: "Equipo IA" },
];
export const NAV_AFTER_CHATS: NavItem[] = [
  { href: "/tasks", icon: "✓", label: "Seguimientos", badge: "overdueTasks", alert: true },
  { href: "/mi-whatsapp", icon: "✆", label: "Atender en mi WhatsApp", badge: "whatsappHandoff", alert: true },
];

export const NAV_GROUPS: NavGroup[] = [
  { title: "VENTAS Y ENVÍOS", items: [
    { href: "/pedidos", icon: "▤", label: "Pedidos", badge: "pendingOrders", alert: true },
    { href: "/por-cobrar", icon: "S/", label: "Por cobrar" },
    { href: "/reparto", icon: "🛵", label: "Hoja de reparto" },
    { href: "/envios-shalom", icon: "🚚", label: "Envíos Shalom" },
  ] },
  { title: "CATÁLOGO Y TIENDA", items: [
    { href: "/catalogo", icon: "◫", label: "Productos" },
    { href: "/inventario", icon: "▣", label: "Inventario" },
    { href: "/mi-tienda", icon: "🛍", label: "Tienda online" },
  ] },
  { title: "VENDEDOR IA Y MENSAJES", items: [
    { href: "/knowledge", icon: "✧", label: "Vendedor IA" },
    { href: "/probar-ia", icon: "💬", label: "Probar IA" },
    { href: "/rompevistos", icon: "↻", label: "Rompevistos" },
    { href: "/difusiones", icon: "📣", label: "Difusiones" },
    { href: "/automatizaciones", icon: "⚡", label: "Automatizaciones" },
    { href: "/insights", icon: "↗", label: "Métricas IA" },
  ] },
  { title: "ANUNCIOS META", items: [
    { href: "/meta-ads", icon: "▦", label: "Métricas Meta" },
    { href: "/campaigns", icon: "✦", label: "Campañas Meta" },
    { href: "/redactor", icon: "✍", label: "Redactor de anuncios" },
    { href: "/subir-campana", icon: "🚀", label: "Subir campaña" },
    { href: "/cuentas-meta", icon: "🗂", label: "Cuentas publicitarias" },
    { href: "/?vista=meta", icon: "💬", label: "Chats de anuncios", badge: "metaAds" },
  ] },
  { title: "CLIENTES Y RESULTADOS", items: [
    { href: "/contacts", icon: "◉", label: "Contactos" },
    { href: "/opportunities", icon: "◇", label: "Oportunidades" },
    { href: "/meta-del-mes", icon: "◎", label: "Meta del mes" },
    { href: "/reportes", icon: "▥", label: "Reportes" },
  ] },
];
export const NAV_SETTINGS: NavItem = { href: "/settings", icon: "⚙", label: "Configuración" };

export const ALL_NAV_ITEMS: NavItem[] = [...NAV_TOP, ...NAV_AFTER_CHATS, ...NAV_GROUPS.flatMap((g) => g.items), NAV_SETTINGS];
