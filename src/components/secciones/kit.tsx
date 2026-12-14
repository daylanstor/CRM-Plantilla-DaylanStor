"use client";
import { useCallback, useEffect, useState } from "react";

// Piezas compartidas de las secciones nuevas (misma estructura que Rompevistos).
export const money = (value: number) => `S/ ${Number(value || 0).toLocaleString("es-PE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const ago = (iso?: string | null) => {
  if (!iso) return "";
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `hace ${hours} h` : `hace ${Math.round(hours / 24)} días`;
};
export const chatHref = (conversationId: string) => `/?conversation=${conversationId}`;

export function Hero({ kicker, title, text, children }: { kicker: string; title: string; text: string; children?: React.ReactNode }) {
  return <header className="sx-hero"><div><span className="sx-kicker">{kicker}</span><h1>{title}</h1><p>{text}</p></div>{children ? <div className="sx-kpis">{children}</div> : null}</header>;
}
export function Kpi({ label, value, tone }: { label: string; value: React.ReactNode; tone?: "warn" | "bad" }) {
  return <span><b className={tone ?? ""}>{value}</b>{label}</span>;
}
export function Help({ title = "¿Cómo funciona?", children }: { title?: string; children: React.ReactNode }) {
  return <details className="sx-help"><summary>{title}</summary><div>{children}</div></details>;
}

export function useJson<T>(url: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    if (!url) return;
    setLoading(true);
    try {
      const response = await fetch(url, { cache: "no-store" });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.error || "No se pudo cargar. Vuelve a intentar.");
      setData(body as T); setError("");
    } catch (e) { setError(e instanceof Error ? e.message : "No se pudo cargar."); }
    finally { setLoading(false); }
  }, [url]);
  useEffect(() => { void load(); }, [load]);
  return { data, error, loading, reload: load };
}
