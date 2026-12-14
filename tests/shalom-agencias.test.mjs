import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

// Carga un .ts y sus importaciones relativas (./x) sin compilar el proyecto.
const cache = new Map();
function load(url) {
  const href = url.href;
  if (cache.has(href)) return cache.get(href).exports;
  const source = readFileSync(url, "utf8");
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const module = { exports: {} };
  cache.set(href, module);
  const req = (spec) => load(new URL(`${spec}.ts`, url));
  new Function("module", "exports", "require", outputText)(module, module.exports, req);
  return module.exports;
}
const { matchAgency, searchAgencies, destinationName, originName, checkMassRow, ORIGIN_AGENCIES, RECEIVING, sedeOf } = load(new URL("../src/lib/shalom/agencias.ts", import.meta.url));
const { massExcel } = load(new URL("../src/lib/shalom/excel-masivo.ts", import.meta.url));

test("lista de agencias cargada", () => {
  assert.ok(RECEIVING.length > 400);
  assert.ok(ORIGIN_AGENCIES.length > 300);
});

test("buscador encuentra por ciudad", () => {
  const r = searchAgencies("chiclayo");
  assert.ok(r.length > 0);
  assert.ok(r.every((a) => /CHICLAYO|LAMBAYEQUE/.test(a.nombre)));
});

test("ciudad con varias agencias: no adivina, sugiere", () => {
  const m = matchAgency("Arequipa", "Arequipa");
  assert.equal(m.sure, false);
  assert.ok(m.suggestions.length > 1);
});

test("sede nombrada con su ciudad: segura", () => {
  const sample = RECEIVING.find((a) => sedeOf(a).length > 8 && a.dist !== a.prov);
  const m = matchAgency(`agencia ${sedeOf(sample)}`, sample.prov);
  assert.equal(m.sure, true);
  assert.equal(m.agency.id, sample.id);
});

test("texto vacío", () => {
  assert.equal(matchAgency("", null).agency, null);
});

test("carga masiva: nombres y validación", () => {
  const a = RECEIVING.find((x) => destinationName(x.id));
  assert.ok(a);
  assert.ok(originName(ORIGIN_AGENCIES[0].id));
  assert.equal(checkMassRow({ customer: "x", document: "123", phone: "999", agencyId: null, quantity: 1 }).ok, false);
  const ok = checkMassRow({ customer: "x", document: "12345678", phone: "+51 987 654 321", agencyId: a.id, quantity: 1 });
  assert.equal(ok.ok, true);
  assert.equal(ok.phone, "987654321");
});

test("el Excel es un zip válido", () => {
  const bytes = massExcel([{ document: "12345678", phone: "987654321", origin: "X", destination: "Y", pkg: "PAQUETE S", quantity: 1 }]);
  assert.equal(bytes[0], 0x50); assert.equal(bytes[1], 0x4b);
});

test("Cusco tiene varias agencias: no se adivina", () => {
  assert.equal(matchAgency("Cusco", "Cusco").sure, false);
});
