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

test("reparto: puntos del mapa y ruta", () => {
  assert.deepEqual(r.linkCoords("https://maps.google.com/?q=-11.87,-77.13"), [-11.87, -77.13]);
  assert.equal(r.linkCoords("https://maps.google.com/?q=40.1,-3.7"), null);
  const pts = r.mapPoints([
    { id: "a", district: "Ventanilla", locationUrl: null },
    { id: "b", district: "ventanilla", locationUrl: null },
    { id: "c", district: "Comas", locationUrl: "https://maps.google.com/?q=-11.95,-77.06" },
    { id: "d", district: "Arequipa", locationUrl: null },
  ]);
  assert.equal(pts.length, 3);
  assert.equal(pts[0].exact, false);
  assert.notDeepEqual([pts[0].lat, pts[0].lng], [pts[1].lat, pts[1].lng]);
  assert.deepEqual([pts[2].n, pts[2].lat, pts[2].exact], [3, -11.95, true]);
  const route = r.routeUrl([{ address: "Av 1", district: "Comas", locationUrl: null }, { address: null, district: null, locationUrl: "https://maps.google.com/?q=-12.1,-77.0" }]);
  const u = new URL(route.url);
  assert.equal(u.searchParams.get("destination"), "-12.1,-77");
  assert.equal(u.searchParams.get("waypoints"), "Av 1, Comas, Lima, Perú");
  assert.equal(route.stops, 2);
});

test("reparto: texto reenviado por WhatsApp se convierte en parada", () => {
  const district = (v) => (/ventanilla/i.test(v) ? "Ventanilla" : /comas/i.test(v) ? "Comas" : /\blima\b/i.test(v) ? "Cercado de Lima" : null);
  const a = r.parseForward("Nombre: Rosa Pérez\nCel: 987 654 321\nDirección: Mz C2 Lote 15, Ventanilla\nRef: frente al parque\nCobrar: S/ 89.90\nProducto: Jabón x2", district);
  assert.deepEqual(a, { name: "Rosa Pérez", phone: "+51987654321", address: "Mz C2 Lote 15, Ventanilla", reference: "frente al parque", total: 89.9, items: "Jabón x2", district: "Ventanilla" });
  const b = r.parseForward("Juan Quispe\nAv. Túpac Amaru 123 Comas\n+51 912345678\ntotal 119.90\nhttps://maps.app.goo.gl/AbC123", district);
  assert.equal(b.name, "Juan Quispe");
  assert.equal(b.phone, "+51912345678");
  assert.equal(b.district, "Comas");
  assert.equal(b.total, 119.9);
  assert.equal(b.locationUrl, "https://maps.app.goo.gl/AbC123");
  assert.equal(r.parseForward("envío a Lima mañana", district).district, undefined);
  const m = r.mergeForward({ name: "Rosa", locationUrl: "https://maps.app.goo.gl/x" }, { name: "Otra", phone: "+51900000001", locationUrl: "https://maps.google.com/?q=-11.87,-77.13" });
  assert.deepEqual(m, { name: "Rosa", phone: "+51900000001", locationUrl: "https://maps.google.com/?q=-11.87,-77.13" });
  assert.deepEqual(r.forwarderPhones("987654321, +51 912 345 678, 123, 987654321"), ["+51987654321", "+51912345678"]);
});

test("reparto: la plantilla llena se lee bien", () => {
  const district = (v) => (/comas/i.test(v) ? "Comas" : null);
  const f = r.parseForward("🛵 NUEVA ENTREGA\nNombre: Ana Ruiz\nCelular: 912345678\nDirección: Av. Belaúnde 450\nDistrito: Comas\nReferencia: \nProducto: Jabón\nCobrar: S/ 89", district);
  assert.deepEqual(f, { name: "Ana Ruiz", phone: "+51912345678", address: "Av. Belaúnde 450", district: "Comas", items: "Jabón", total: 89 });
  assert.equal(r.parseForward("🛵 NUEVA ENTREGA\nNombre: \nCobrar: S/ ", district).name, undefined);
});
