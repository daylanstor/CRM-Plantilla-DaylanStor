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
const { parseCampaign, targetingSpec, toMinorUnits, spendEstimate, metaErrorText } = load("../src/lib/meta-campaign-rules.ts");

test("campaña válida: limpia datos y pone Perú si no hay lugares", () => {
  const r = parseCampaign({ name: " Perro robot ", dailyBudget: "20", days: "7", ageMin: "25", ageMax: "55", gender: "FEMALE", locations: "[]", primaryText: "Hola", headline: "", mediaKind: "VIDEO" });
  assert.equal(r.ok, true);
  assert.equal(r.value.name, "Perro robot");
  assert.deepEqual(r.value.locations, [{ key: "PE", name: "Todo Perú", type: "country" }]);
});

test("campaña inválida: presupuesto, edad y texto", () => {
  const r = parseCampaign({ name: "", dailyBudget: "1", ageMin: "40", ageMax: "20", primaryText: "" });
  assert.equal(r.ok, false);
  assert.equal(r.errors.length, 4);
});

test("sin días = sin fecha de fin", () => {
  const r = parseCampaign({ name: "x", dailyBudget: "10", days: "", primaryText: "t" });
  assert.equal(r.value.days, null);
  assert.match(spendEstimate(10, null).basis, /sin fecha de fin/);
  assert.equal(spendEstimate(20, 7).total, 140);
});

test("público: lugares, edad y sexo", () => {
  const t = targetingSpec({ ageMin: 25, ageMax: 55, gender: "MALE", locations: [{ key: "1", name: "Lima", type: "region" }, { key: "9", name: "Trujillo", type: "city" }] });
  assert.deepEqual(t.geo_locations, { regions: [{ key: "1" }], cities: [{ key: "9" }] });
  assert.deepEqual(t.genders, [1]);
  assert.equal(toMinorUnits(19.99), 1999);
});

test("errores de Meta en español", () => {
  assert.match(metaErrorText({ error: { code: 200, message: "x" } }, 403), /ads_management/);
  assert.match(metaErrorText({ error: { code: 190, message: "y" } }, 400), /token venció/);
});
