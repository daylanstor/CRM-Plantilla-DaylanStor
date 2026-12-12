"use client";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { SimulatorChat } from "@/components/AiSimulator";

// Botón flotante "Prueba del bot" (abajo a la derecha) que abre el chat de prueba en un panel lateral,
// sin salir de la pantalla en la que estás. No envía nada por WhatsApp ni guarda pedidos.
export default function BotTestLauncher() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  if (pathname === "/probar-ia") return null;
  return <>
    {!open && <button className="bot-launcher" onClick={() => setOpen(true)} aria-label="Abrir prueba del bot">
      <span className="bot-launcher-avatar">🤖</span><span className="bot-launcher-label">Prueba del bot</span><i className="bot-launcher-dot" />
    </button>}
    {open && <div className="bot-drawer" role="dialog" aria-label="Prueba del bot">
      <SimulatorChat onClose={() => setOpen(false)} />
      <p className="bot-drawer-foot">Prueba: no se envía nada por WhatsApp ni se guarda ningún pedido.</p>
    </div>}
  </>;
}
