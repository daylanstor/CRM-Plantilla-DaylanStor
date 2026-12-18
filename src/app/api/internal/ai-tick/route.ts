import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { processNextAiJob } from "@/lib/ai-queue";
import { processFollowups } from "@/lib/followups";
import { processRompevistos } from "@/lib/rompevistos";
import { processLeadStages } from "@/lib/lead-stage";
import { processBroadcasts } from "@/lib/broadcasts";
import { processAutomations } from "@/lib/automations";
import { processNightlyReview } from "@/lib/ai-review";

export async function POST(request: Request) {
  const secret = process.env.AUTH_SECRET;
  const stamp = request.headers.get("x-worker-time") ?? "";
  const signature = request.headers.get("x-worker-signature") ?? "";
  if (!secret || !/^\d{10}$/.test(stamp) || Math.abs(Date.now() / 1000 - Number(stamp)) > 30 || !/^[a-f0-9]{64}$/.test(signature))
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  const expected = crypto.createHmac("sha256", secret).update(stamp).digest("hex");
  if (!crypto.timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(signature, "hex")))
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  const processed = await processNextAiJob();
  // Seguimientos automáticos (se revisan como máximo una vez por minuto); un fallo aquí no frena las respuestas.
  const followups = await processFollowups().catch((error) => {
    console.error("[followup] Revisión fallida:", error instanceof Error ? error.message.slice(0, 200) : "error desconocido");
    return 0;
  });
  const rompevistos = await processRompevistos().catch((error) => {
    console.error("[rompevistos] Revisión fallida:", error instanceof Error ? error.message.slice(0, 200) : "error desconocido");
    return 0;
  });
  // Etapa del cliente según su conversación (Oportunidades).
  const stages = await processLeadStages().catch((error) => {
    console.error("[etapa] Revisión fallida:", error instanceof Error ? error.message.slice(0, 200) : "error desconocido");
    return 0;
  });
  // Difusiones en curso (20 por minuto) y automatizaciones internas (cada 5 min).
  const broadcasts = await processBroadcasts().catch((error) => {
    console.error("[difusion] Revisión fallida:", error instanceof Error ? error.message.slice(0, 200) : "error desconocido");
    return 0;
  });
  const automations = await processAutomations().catch((error) => {
    console.error("[automatizacion] Revisión fallida:", error instanceof Error ? error.message.slice(0, 200) : "error desconocido");
    return 0;
  });
  // Revisión nocturna de la IA vendedora (desde las 10 p. m.): deja propuestas para aprobar en el Asistente.
  const review = await processNightlyReview().catch((error) => {
    console.error("[revision-ia] Revisión fallida:", error instanceof Error ? error.message.slice(0, 200) : "error desconocido");
    return 0;
  });
  return NextResponse.json({ processed, followups, rompevistos, stages, broadcasts, automations, review });
}
