"use client";
import { useEffect, useRef, useState } from "react";

// Temas del CRM. Solo presentación: cambia colores con html[data-theme] (src/app/themes.css) y, en Navidad,
// dibuja nieve suave en un lienzo que NO recibe clics (pointer-events: none), así todo se sigue usando igual.
// La elección se guarda en este navegador (localStorage). Sin elección, en diciembre y hasta el 6 de enero sale Navidad.
export const THEMES = [
  { id: "cristal", label: "Cristal", icon: "◇" },
  { id: "clasico", label: "Clásico", icon: "◐" },
  { id: "navidad", label: "Navidad", icon: "🎄" },
] as const;
export type ThemeId = (typeof THEMES)[number]["id"];
// Clave nueva (v2): al estrenar el tema Cristal, todos empiezan en él; luego cada uno elige.
const THEME_KEY = "crm-theme-v2";
const SNOW_KEY = "crm-snow";
const EVENT = "crm-theme-change";

// Por defecto: Cristal. Navidad y Clásico se eligen en el menú.
export function seasonalDefault(_date = new Date()): ThemeId {
  return "cristal";
}
function readTheme(): ThemeId {
  try { const v = localStorage.getItem(THEME_KEY); if (THEMES.some((t) => t.id === v)) return v as ThemeId; } catch { /* sin almacenamiento */ }
  return seasonalDefault();
}
function readSnow() { try { return localStorage.getItem(SNOW_KEY) !== "off"; } catch { return true; } }

// Se ejecuta antes de pintar (en <head>) para que no parpadee el tema clásico.
export const THEME_BOOT = `try{var t=localStorage.getItem("${THEME_KEY}");var n=new Date(),m=n.getMonth(),d=n.getDate();if(t!=="clasico"&&t!=="navidad"&&t!=="cristal")t="cristal";document.documentElement.dataset.theme=t}catch(e){}`;

export function setTheme(theme: ThemeId) {
  try { localStorage.setItem(THEME_KEY, theme); } catch { /* sin almacenamiento */ }
  document.documentElement.dataset.theme = theme;
  window.dispatchEvent(new Event(EVENT));
}
export function setSnow(on: boolean) {
  try { localStorage.setItem(SNOW_KEY, on ? "on" : "off"); } catch { /* sin almacenamiento */ }
  window.dispatchEvent(new Event(EVENT));
}

export function useTheme() {
  const [theme, setT] = useState<ThemeId>("cristal");
  const [snow, setS] = useState(true);
  useEffect(() => {
    const sync = () => { setT(readTheme()); setS(readSnow()); };
    sync();
    window.addEventListener(EVENT, sync);
    window.addEventListener("storage", sync);
    return () => { window.removeEventListener(EVENT, sync); window.removeEventListener("storage", sync); };
  }, []);
  return { theme, snow };
}

/** Botones para elegir el tema (menú lateral y menú del celular). */
export function ThemePicker({ compact = false }: { compact?: boolean }) {
  const { theme, snow } = useTheme();
  return <div className={`theme-picker ${compact ? "compact" : ""}`} role="group" aria-label="Tema del CRM">
    {THEMES.map((t) => <button key={t.id} type="button" className={theme === t.id ? "on" : ""} aria-pressed={theme === t.id} onClick={() => setTheme(t.id)} title={`Tema ${t.label}`}>
      <span aria-hidden>{t.icon}</span>{t.label}</button>)}
    {theme === "navidad" && <button type="button" className={snow ? "on" : ""} aria-pressed={snow} onClick={() => setSnow(!snow)} title="Nieve">❄{compact ? "" : " Nieve"}</button>}
  </div>;
}

/** Aplica el tema y dibuja la nieve. Va una sola vez en el layout. */
export default function ThemeLayer() {
  const { theme, snow } = useTheme();
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);

  useEffect(() => {
    const el = canvas.current;
    if (!el || theme !== "navidad" || !snow) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const ctx = el.getContext("2d");
    if (!ctx) return;
    let width = 0, height = 0, frame = 0;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const resize = () => {
      width = window.innerWidth; height = window.innerHeight;
      el.width = Math.round(width * dpr); el.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    // Pocos copos, pequeños y lentos: decoran sin distraer.
    const count = width < 700 ? 28 : 55;
    const flakes = Array.from({ length: count }, () => ({
      x: Math.random() * width, y: Math.random() * height, r: 1.2 + Math.random() * 2.4,
      speed: 0.25 + Math.random() * 0.6, drift: Math.random() * Math.PI * 2, sway: 0.2 + Math.random() * 0.5, alpha: 0.35 + Math.random() * 0.45,
    }));
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(3, (now - last) / 16.7); last = now;
      ctx.clearRect(0, 0, width, height);
      for (const f of flakes) {
        f.y += f.speed * dt; f.drift += 0.01 * dt; f.x += Math.sin(f.drift) * f.sway * dt * 0.5;
        if (f.y > height + 5) { f.y = -5; f.x = Math.random() * width; }
        if (f.x > width + 5) f.x = -5; else if (f.x < -5) f.x = width + 5;
        // Centro blanco con borde y brillo azul: en lo blanco del CRM se ve azul, en el menú oscuro se ve blanco.
        ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.shadowColor = "rgba(37,99,235,.65)"; ctx.shadowBlur = 6;
        ctx.fillStyle = `rgba(239,246,255,${f.alpha + 0.15})`; ctx.fill();
        ctx.shadowBlur = 0; ctx.lineWidth = 1;
        ctx.strokeStyle = `rgba(59,130,246,${Math.min(0.9, f.alpha + 0.3)})`; ctx.stroke();
      }
      frame = requestAnimationFrame(tick);
    };
    const start = () => { cancelAnimationFrame(frame); last = performance.now(); frame = requestAnimationFrame(tick); };
    const visibility = () => { if (document.hidden) cancelAnimationFrame(frame); else start(); };
    start();
    window.addEventListener("resize", resize);
    document.addEventListener("visibilitychange", visibility);
    return () => { cancelAnimationFrame(frame); window.removeEventListener("resize", resize); document.removeEventListener("visibilitychange", visibility); ctx.clearRect(0, 0, width, height); };
  }, [theme, snow]);

  return theme === "navidad" && snow ? <canvas ref={canvas} className="theme-snow" aria-hidden /> : null;
}
