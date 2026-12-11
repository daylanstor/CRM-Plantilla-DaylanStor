import { NextResponse } from "next/server";
import { configured } from "@/lib/env";
import { aiConfigured, aiProvider } from "@/lib/ai-provider";
import { databaseHealth } from "@/lib/database";

export async function GET() {
  const databaseConfigured = configured("DATABASE_URL");
  let database = "not_configured";
  if (databaseConfigured) {
    try {
      database = (await databaseHealth()) ? "ok" : "unavailable";
    } catch {
      database = "unavailable";
    }
  }
  const healthy = database === "ok";
  return NextResponse.json({
    status: healthy ? "ok" : "degraded",
    database,
    ycloud: configured("YCLOUD_API_KEY") && configured("YCLOUD_WEBHOOK_SECRET") ? "configured" : "not_configured",
    ai: aiConfigured() ? "configured" : "not_configured",
    aiProvider: aiProvider() ?? "none",
  }, { status: healthy ? 200 : 503 });
}
