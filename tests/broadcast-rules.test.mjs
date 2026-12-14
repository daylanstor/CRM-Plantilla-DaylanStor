import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

function load(path) {
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const module = { exports: {} };
  new Function("module", "exports", outputText)(module, module.exports);
  return module.exports;
}
const { parseBroadcast, parseAudience, estimateCost, whatsappOrderLink, audienceSummary } = load("../src/lib/broadcast-rules.ts");
const { clampAutomationValue, automationNote, AUTOMATIONS } = load("../src/lib/automation-rules.ts");

test("público: valores por defecto y etapas válidas solamente", () => {
  const a = parseAudience({ levels: ["HOT", "XX", "HOT"], activeDays: 9999 });
  assert.deepEqual(a.levels, ["HOT"]);
  assert.equal(a.activeDays, 30);
  assert.equal(a.skipRecentDays, 7);
  assert.equal(a.bought, "ANY");
  assert.match(audienceSummary(a), /Caliente/);
});

test("difusión gratis: pide nombre y mensaje; valida el enlace", () => {
  assert.equal(typeof parseBroadcast({ mode: "FREE", message: "hola" }), "string");
  assert.equal(typeof parseBroadcast({ name: "x", mode: "FREE", message: "" }), "string");
  assert.equal(typeof parseBroadcast({ name: "x", mode: "FREE", message: "Hola {nombre}", mediaUrl: "http://inseguro" }), "string");
  const ok = parseBroadcast({ name: "Oferta", mode: "FREE", message: "Hola {nombre}", mediaUrl: "/products/a.jpg" });
  assert.equal(ok.mode, "FREE");
  assert.equal(ok.mediaUrl, "/products/a.jpg");
});

test("difusión con plantilla: nombre en formato Meta", () => {
  assert.equal(typeof parseBroadcast({ name: "x", mode: "TEMPLATE", templateName: "Mi Plantilla" }), "string");
  const ok = parseBroadcast({ name: "x", mode: "TEMPLATE", templateName: "promo_navidad", templateParam: "NOMBRE" });
  assert.equal(ok.templateLanguage, "es");
  assert.equal(ok.templateParam, "NOMBRE");
});

test("costo: sin precio no se estima", () => {
  assert.equal(estimateCost(100, null), 0);
  assert.equal(estimateCost(100, 0.0703), 7.03);
});

test("enlace de pedido por WhatsApp", () => {
  assert.equal(whatsappOrderLink("+51 999", "x", "y"), null);
  assert.equal(whatsappOrderLink("+51 987 654 321", "Hola, quiero el {producto}", "Perrito"), "https://wa.me/51987654321?text=Hola%2C%20quiero%20el%20Perrito");
});

test("automatizaciones: límites y notas", () => {
  assert.equal(clampAutomationValue("HOT_UNANSWERED", 1), 5);
  assert.equal(clampAutomationValue("HOT_UNANSWERED", 1.5), null);
  assert.equal(clampAutomationValue("NADA", 3), null);
  assert.match(automationNote("AGENCY_WAITING", "Ana"), /Ana/);
  assert.equal(new Set(AUTOMATIONS.map((a) => a.kind)).size, AUTOMATIONS.length);
});
