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
const n = load("../src/lib/niches.ts");

const entries = [
  { title: "Voz", category: "FORMA_DE_HABLAR", niche: null },
  { title: "Promociones de seguimiento", category: "REGLAS", niche: "Juguetes" },
  { title: "Estrategia belleza", category: "REGLAS", niche: "Belleza" },
  { title: "Perro robot", category: "PRODUCTO", niche: "Juguetes" },
  { title: "Jabón Teosheli", category: "PRODUCTO", niche: "Belleza" },
];

test("nichos: la IA de belleza no ve reglas ni productos de juguetes", () => {
  assert.deepEqual(n.forNiche(entries, "belleza").map((e) => e.title), ["Voz", "Estrategia belleza", "Jabón Teosheli"]);
  assert.deepEqual(n.forNiche(entries, "Juguetes").map((e) => e.title), ["Voz", "Promociones de seguimiento", "Perro robot"]);
});

test("nichos: sin nicho conocido solo reglas generales y todos los productos", () => {
  assert.deepEqual(n.forNiche(entries, null).map((e) => e.title), ["Voz", "Perro robot", "Jabón Teosheli"]);
});

test("nichos: productos del nicho y promociones solo en juguetes", () => {
  assert.deepEqual(n.productsOfNiche(entries.filter((e) => e.category === "PRODUCTO"), "BELLEZA").map((e) => e.title), ["Jabón Teosheli"]);
  assert.equal(n.productsOfNiche(entries.filter((e) => e.category === "PRODUCTO"), "Hogar").length, 2);
});

test("nichos: el seguimiento de belleza no manda promociones de juguetes", () => {
  const f = load("../src/lib/followup-steps.ts");
  assert.equal(f.promosAllowed("Juguetes"), true);
  assert.equal(f.promosAllowed(null), true);
  assert.equal(f.promosAllowed("Belleza"), false);
  assert.equal(f.dueFollowupStep(2200, 5, "Juguetes")?.template, "seguimiento_promo_36h");
  assert.equal(f.dueFollowupStep(2200, 5, "Belleza"), null);
  assert.match(f.FOLLOWUP_STEPS[1].text("el jabón", "Belleza"), /cómo se usa/);
  assert.match(f.FOLLOWUP_STEPS[1].text("el perro", "Juguetes"), /colores/);
});
