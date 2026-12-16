import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

const cache = new Map();
function load(path) {
  const url = new URL(path, import.meta.url);
  if (cache.has(url.href)) return cache.get(url.href);
  const source = readFileSync(url, "utf8");
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const module = { exports: {} };
  cache.set(url.href, module.exports);
  const req = (p) => load(new URL(p.endsWith(".ts") ? p : `${p}.ts`, url).pathname.replace(/^\/([A-Za-z]:)/, "file:///$1"));
  new Function("module", "exports", "require", outputText)(module, module.exports, (p) => { const r = load(new URL(`${p}.ts`, url)); return r; });
  return module.exports;
}
const s = load("../src/lib/shalom/agencias.ts");

test("ofrecer: Lima y Callao no van por Shalom", () => {
  assert.equal(s.agencyChoicesFor("soy de lima"), null);
  assert.equal(s.agencyChoicesFor("vivo en callao"), null);
  assert.equal(s.agencyChoicesFor("hola"), null);
});

test("ofrecer: ciudad con varias agencias da lista numerada o distritos", () => {
  const c = s.agencyChoicesFor("Soy de El Tambo");
  assert.ok(c && (c.kind === "list" || c.kind === "one"), JSON.stringify(c?.kind));
  if (c.kind === "list") {
    const text = s.agencyOptionsText(c);
    assert.match(text, /1️⃣/); assert.match(text, /Responde con el número/);
    assert.equal(s.pickAgency("2", c.agencies)?.id, c.agencies[1].id);
    assert.equal(s.pickAgency("la 1", c.agencies)?.id, c.agencies[0].id);
    assert.equal(s.pickAgency("2️⃣", c.agencies)?.id, c.agencies[1].id);
    assert.equal(s.pickAgency("9", c.agencies), null);
  }
  const h = s.agencyChoicesFor("me lo mandas a huancayo");
  assert.ok(h && h.kind !== "one");
  if (h.kind === "districts") assert.ok(h.districts.length > 1);
});

test("ofrecer: una sola agencia se confirma con sí", () => {
  const c = s.agencyChoicesFor("Barranca");
  assert.ok(c);
  if (c.kind === "one") {
    assert.match(s.agencyOptionsText(c), /Responde \*sí\*/);
    assert.equal(s.pickAgency("Sí", [c.agency])?.id, c.agency.id);
  }
  assert.equal(s.pickAgency("sí", []), null);
});

test("ofrecer: distritos de Lima con nombre repetido no ofrecen agencias de provincia", () => {
  for (const t of ["vivo en Independencia", "soy de San Martín de Porres", "Ventanilla", "comas"]) assert.equal(s.agencyChoicesFor(t), null, t);
});
