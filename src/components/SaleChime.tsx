"use client";
import { useEffect, useRef, useState } from "react";

// Sonido de caja registradora (un solo "cha-ching") cuando entra una compra nueva, con un aviso arriba a la derecha.
// Revisa el último pedido cada 15 s. La primera lectura solo marca el punto de partida: no suena por pedidos viejos.
type Latest = { id: string; totalPen: string; summary: string } | null;
const SEEN_KEY = "crm-last-sale-id";

export default function SaleChime() {
  const [toast, setToast] = useState<Latest>(null);
  const audio = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    audio.current = new Audio("/sounds/compra.mp3");
    audio.current.preload = "auto";
    let active = true;
    let hideTimer = 0;
    const check = async () => {
      try {
        const response = await fetch("/api/orders/latest", { cache: "no-store" });
        if (!response.ok || !active) return;
        const { latest } = await response.json() as { latest: Latest };
        if (!latest) return;
        const seen = localStorage.getItem(SEEN_KEY);
        localStorage.setItem(SEEN_KEY, latest.id);
        if (!seen || seen === latest.id) return;
        // Otra pestaña del CRM ya pudo sonar por este pedido: se usa la marca guardada para no repetir.
        audio.current!.currentTime = 0;
        void audio.current!.play().catch(() => { /* el navegador pide un clic en la página antes de poder sonar */ });
        setToast(latest);
        window.clearTimeout(hideTimer);
        hideTimer = window.setTimeout(() => setToast(null), 7000);
      } catch { /* sin conexión: se reintenta en la siguiente vuelta */ }
    };
    void check();
    const timer = window.setInterval(check, 15000);
    return () => { active = false; window.clearInterval(timer); window.clearTimeout(hideTimer); };
  }, []);

  if (!toast) return null;
  return <a className="sale-toast" href="/pedidos" onClick={() => setToast(null)}>
    <span>🛒</span><div><strong>¡Nueva compra! S/ {Number(toast.totalPen).toFixed(2)}</strong>{toast.summary && <small>{toast.summary}</small>}</div>
  </a>;
}
