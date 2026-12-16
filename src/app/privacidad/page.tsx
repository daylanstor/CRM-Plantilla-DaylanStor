import type { Metadata } from "next";
import { BRAND } from "@/lib/brand";

// Política de privacidad pública (la pide Meta para poner la app en modo Live). Sin sesión: está en PUBLIC_PATHS.
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Política de privacidad", robots: { index: true } };

export default function Privacidad() {
  const brand = process.env.CRM_BRAND_NAME?.trim() || BRAND.name;
  const email = process.env.CRM_CONTACT_EMAIL?.trim();
  const contact = email ? <>escríbenos a <a href={`mailto:${email}`}>{email}</a> o por nuestro WhatsApp</> : <>escríbenos por nuestro WhatsApp (el mismo número de nuestros anuncios)</>;
  const s = { maxWidth: 760, margin: "0 auto", padding: "40px 20px 64px", font: "16px/1.6 system-ui, sans-serif", color: "#1e293b" } as const;
  return <main style={s}>
    <h1 style={{ fontSize: 30, lineHeight: 1.15, letterSpacing: "-0.02em" }}>Política de privacidad de {brand}</h1>
    <p style={{ color: "#64748b" }}>Última actualización: 16 de diciembre de 2026</p>
    <p>{brand} es una tienda en línea de Perú. Esta política explica qué datos usamos cuando nos escribes por WhatsApp o respondes a nuestros anuncios de Facebook, y para qué.</p>
    <h2>Qué datos usamos</h2>
    <ul>
      <li>Tu nombre y número de WhatsApp, y los mensajes, fotos, audios y comprobantes de pago que nos envías.</li>
      <li>Los datos que nos das para tu pedido: dirección o agencia de envío, DNI cuando la agencia lo pide, producto y cantidad.</li>
      <li>De qué anuncio llegaste (Meta nos indica el anuncio), para saber qué producto te interesa.</li>
    </ul>
    <h2>Para qué los usamos</h2>
    <ul>
      <li>Responder tus consultas, tomar y entregar tu pedido y confirmar tus pagos.</li>
      <li>Enviarte mensajes de seguimiento sobre tu consulta o pedido.</li>
      <li>Medir qué anuncios funcionan mejor (con resultados agregados de Meta, sin publicar tus datos).</li>
    </ul>
    <p>Algunas respuestas las escribe un asistente de inteligencia artificial, que se presenta como tal. Un asesor humano revisa los pagos y los casos que lo necesitan.</p>
    <h2>Con quién se comparten</h2>
    <p>No vendemos tus datos. Solo se comparten con quienes hacen posible el servicio: WhatsApp/Meta y nuestro proveedor de mensajería, el proveedor de IA que redacta las respuestas, y la empresa de envíos (por ejemplo, Shalom) para entregar tu pedido.</p>
    <h2>Cuánto tiempo los guardamos</h2>
    <p>Mientras tengas consultas o pedidos con nosotros y el tiempo que exijan las normas contables y tributarias de Perú.</p>
    <h2 id="eliminar-datos">Tus derechos y cómo borrar tus datos</h2>
    <p>Puedes pedir ver, corregir o eliminar tus datos, o dejar de recibir mensajes, en cualquier momento: {contact} con el mensaje “Eliminar mis datos”. Lo atendemos en un máximo de 10 días hábiles, según la Ley N.° 29733 de Protección de Datos Personales del Perú.</p>
    <h2>Contacto</h2>
    <p>Para cualquier duda sobre esta política, {contact}.</p>
  </main>;
}
