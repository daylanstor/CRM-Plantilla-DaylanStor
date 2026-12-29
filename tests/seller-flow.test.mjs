import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

const source = readFileSync(new URL("../src/lib/seller-flow-rules.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
const mod = { exports: {} }; new Function("module", "exports", outputText)(mod, mod.exports);
const r = mod.exports;

test("flujo de ejemplo: es válido y empieza por el saludo", () => {
  const out = r.cleanFlow(r.DEFAULT_FLOW);
  assert.equal(out.ok, true);
  assert.equal(r.orderedStages(out.flow)[0].kind, "entrada");
  assert.equal(r.orderedStages(out.flow).length, out.flow.stages.length);
});
test("flujo: exige un solo saludo y condición en cada paso", () => {
  const f = structuredClone(r.DEFAULT_FLOW);
  f.stages[1].kind = "entrada";
  assert.equal(r.cleanFlow(f).ok, false);
  const g = structuredClone(r.DEFAULT_FLOW);
  g.links[0].condition = "  ";
  assert.equal(r.cleanFlow(g).ok, false);
  assert.equal(r.cleanFlow({ stages: [], links: [] }).ok, false);
});
test("flujo: descarta pasos rotos y ids repetidos", () => {
  const f = structuredClone(r.DEFAULT_FLOW);
  f.links.push({ id: "x", from: "saludo", to: "no-existe", condition: "algo" });
  assert.equal(r.cleanFlow(f).flow.links.length, r.DEFAULT_FLOW.links.length);
  f.stages.push({ ...f.stages[1] });
  assert.equal(r.cleanFlow(f).ok, false);
});
test("flujo: el texto del prompt lista etapas y condiciones, y las reglas mandan", () => {
  const text = r.flowPrompt(r.DEFAULT_FLOW);
  assert.match(text, /mandan las reglas/);
  assert.match(text, /Pasa a «Recomendación de productos» cuando/);
  assert.ok(text.length < 9000);
});
test("flujo: sameFlow detecta cambios", () => {
  const f = structuredClone(r.DEFAULT_FLOW);
  assert.equal(r.sameFlow(f, r.DEFAULT_FLOW), true);
  f.stages[0].name = "Hola";
  assert.equal(r.sameFlow(f, r.DEFAULT_FLOW), false);
});
test("flujo: el orden automático da posición a todas y mover no cuenta como cambio", () => {
  const laid = r.autoLayout(r.DEFAULT_FLOW);
  assert.ok(laid.stages.every((s) => Number.isFinite(s.x) && Number.isFinite(s.y)));
  const entry = laid.stages.find((s) => s.kind === "entrada");
  assert.ok(laid.stages.filter((s) => s.id !== entry.id).every((s) => s.y > entry.y || s.anywhere));
  assert.equal(r.sameFlow(laid, r.DEFAULT_FLOW), true);
  assert.equal(r.cleanFlow(laid).flow.stages[0].x, laid.stages[0].x);
});
test("flujo: analizar avisa de etapas sueltas", () => {
  assert.equal(r.analyzeFlow(r.DEFAULT_FLOW).some((f) => f.level === "warn"), false);
  const f = structuredClone(r.DEFAULT_FLOW);
  f.links = f.links.filter((l) => l.to !== "entrega");
  assert.ok(r.analyzeFlow(f).some((x) => /«Entrega y envío» no tiene ningún paso/.test(x.text)));
});
test("flujo: la pregunta de etapa lista los ids y se lee la respuesta", () => {
  const text = r.stagePrompt(r.DEFAULT_FLOW, "Cliente: hola");
  assert.match(text, /id: catalogo/);
  assert.equal(r.parseStage('{"stage":"pedido"}', r.DEFAULT_FLOW), "pedido");
  assert.equal(r.parseStage('```json\n{"stage":"entrega"}\n```', r.DEFAULT_FLOW), "entrega");
  assert.equal(r.parseStage('{"stage":"inventada"}', r.DEFAULT_FLOW), null);
  assert.equal(r.parseStage("nada", r.DEFAULT_FLOW), null);
});
test("flujo: las ofertas de productos similares se limpian y entran al prompt con la ficha", () => {
  const f = structuredClone(r.DEFAULT_FLOW);
  f.upsells = [{ id: "a", product: "Crema X", when: "despues", instruction: "ofrécela como complemento" }, { id: "b", product: "", when: "durante", instruction: "x" }, { id: "c", product: "Pack Y", when: "raro", instruction: "" }];
  const out = r.cleanFlow(f).flow;
  assert.equal(out.upsells.length, 2);
  assert.equal(out.upsells[1].when, "durante");
  const text = r.flowPrompt(out, { "Crema X": "Crema hidratante 50 ml" });
  assert.match(text, /DESPUÉS de la compra/);
  assert.match(text, /Crema hidratante 50 ml/);
  assert.match(text, /UNA sola oferta/);
  assert.equal(r.afterSaleOffers(out).length, 1);
  assert.doesNotMatch(r.flowPrompt(r.DEFAULT_FLOW), /VENTA ADICIONAL/);
  assert.equal(r.sameFlow(out, r.DEFAULT_FLOW), false);
});
test("flujo: los bloques de la biblioteca son válidos y no traen datos del negocio", () => {
  assert.ok(r.BLOCK_TEMPLATES.length >= 10);
  const ids = new Set(r.BLOCK_TEMPLATES.map((t) => t.id));
  assert.equal(ids.size, r.BLOCK_TEMPLATES.length);
  assert.ok(r.BLOCK_TEMPLATES.every((t) => t.stage.kind !== "entrada"));
  const f = structuredClone(r.DEFAULT_FLOW);
  for (const [i, t] of r.BLOCK_TEMPLATES.entries()) if (f.stages.length < 12) f.stages.push(r.stageFromTemplate(t, `b${i}`, 10, 10));
  assert.equal(r.cleanFlow(f).ok, true);
  assert.ok(r.BLOCK_TEMPLATES.every((t) => !/S\/\s?\d/.test(JSON.stringify(t.stage))));
});
test("flujo: multimedia por etapa se limpia, se resuelve y entra al prompt", () => {
  const f = structuredClone(r.DEFAULT_FLOW);
  f.stages[1].media = ["foto", "video", "foto", "hack", "extra2"];
  const c = r.cleanFlow(f);
  assert.equal(c.ok, true);
  assert.deepEqual(c.flow.stages[1].media, ["foto", "video", "extra2"]);
  assert.equal(r.hasFlowMedia(c.flow), true);
  assert.equal(r.hasFlowMedia(r.DEFAULT_FLOW), false);
  const items = r.resolveMedia(c.flow.stages[1].media, { mediaUrl: "/a.jpg", videoUrl: "/v.mp4", followupImages: ["/x.jpg", "/y.jpg"] });
  assert.deepEqual(items, [{ kind: "image", url: "/a.jpg" }, { kind: "video", url: "/v.mp4" }, { kind: "image", url: "/y.jpg" }]);
  assert.deepEqual(r.resolveMedia(["video"], {}), []);
  assert.match(r.flowPrompt(c.flow), /Multimedia: en esta etapa el sistema envía solo/);
});
