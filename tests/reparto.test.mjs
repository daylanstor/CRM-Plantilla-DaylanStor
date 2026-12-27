import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

const source = readFileSync(new URL("../src/lib/reparto-rules.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
const mod = { exports: {} }; new Function("module", "exports", outputText)(mod, mod.exports);
const r = mod.exports;

test("reparto: mapa con la ubicación del cliente o con la dirección", () => {
  assert.deepEqual(r.mapsUrl({ locationUrl: "https://maps.google.com/?q=-12,-77", address: "x", district: "y" }), { url: "https://maps.google.com/?q=-12,-77", exact: true });
  const m = r.mapsUrl({ locationUrl: null, address: "Mz C2  lote 15", district: "Ventanilla" });
  assert.equal(m.exact, false);
  assert.equal(new URL(m.url).searchParams.get("query"), "Mz C2 lote 15, Ventanilla, Lima, Perú");
  assert.equal(r.mapsUrl({ locationUrl: "javascript:x", address: "", district: null }), null);
});

test("reparto: texto para el motorizado con totales", () => {
  const o = { name: "A", phone: "+51900000001", district: "Comas", address: "Av 1", reference: null, locationUrl: null, total: 89, items: [{ name: "Jabón", quantity: 2 }] };
  const t = r.shareText("Reparto hoy", [o, { ...o, total: 30.5 }]);
  assert.match(t, /^Reparto hoy\n2 entregas · Total a cobrar: S\/ 119\.50/);
  assert.match(t, /🗺 https:\/\/www\.google\.com\/maps\/search/);
  assert.match(t, /Cobrar: S\/ 89\.00\n2 × Jabón/);
});
