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
const { parseCampaign, targetingSpec, toMinorUnits, spendEstimate, metaErrorText, hamming, fingerprintDistance, compareMedia, parseFingerprint, parsePreset, adCopyPrompt, parsePostId, adResult, bestTests } = load("../src/lib/meta-campaign-rules.ts");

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

test("filtro de videos: idéntico por archivo, parecido por imagen, distinto", () => {
  const a = ["f0e1d2c3b4a59687", "0123456789abcdef", "ffff0000ffff0000", "1111222233334444"];
  assert.equal(hamming("0000000000000000", "000000000000000f"), 4);
  assert.deepEqual(compareMedia("abc", [], { sha: "abc", fingerprint: [] }), { kind: "IDENTICAL", distance: 0 });
  const reexport = a.map((h) => h.slice(0, 15) + (h[15] === "0" ? "1" : "0"));
  assert.equal(compareMedia("x", reexport, { sha: "y", fingerprint: a })?.kind, "SIMILAR");
  const other = ["8f3a1b2c9d4e5f60", "aaaaaaaa55555555", "13579bdf02468ace", "fedcba9876543210"];
  assert.equal(compareMedia("x", other, { sha: "y", fingerprint: a }), null);
  assert.equal(fingerprintDistance(["0000000000000000"], a), 64);
  assert.deepEqual(parseFingerprint("ABCDEF0123456789, mal, 0000000000000001"), ["abcdef0123456789", "0000000000000001"]);
});

test("configuración guardada válida y sin nombre", () => {
  const ok = parsePreset({ presetName: "Perú 20", dailyBudget: "20", days: "7", ageMin: "25", ageMax: "55", gender: "ALL", locations: "[]", aiAuto: true, aiNotes: "tono divertido" });
  assert.equal(ok.ok, true); assert.equal(ok.value.aiAuto, true); assert.equal(ok.value.locations[0].key, "PE");
  assert.equal(parsePreset({ presetName: "", dailyBudget: "20" }).ok, false);
});

test("prompt de IA: no inventar y dar variedad", () => {
  const p = adCopyPrompt({ campaignName: "Perro robot", mediaKind: "VIDEO", products: [{ title: "Perro robot", content: "S/ 119.90" }], notes: "", avoid: ["Texto viejo"] });
  assert.match(p, /NO inventes precios/); assert.match(p, /Texto viejo/); assert.match(p, /S\/ 119.90/);
});

test("Post ID: completo, solo número, enlace y basura", () => {
  assert.equal(parsePostId("1350459564823624_987654321", "1350459564823624"), "1350459564823624_987654321");
  assert.equal(parsePostId(" 987654321 ", "1350459564823624"), "1350459564823624_987654321");
  assert.equal(parsePostId("https://www.facebook.com/JocaVi/posts/987654321", "1350459564823624"), "1350459564823624_987654321");
  assert.equal(parsePostId("hola", "1"), null);
});

test("resultados y ganadores del testeo", () => {
  const r = adResult({ spend: "30", impressions: "3000", inline_link_clicks: "60", actions: [{ action_type: "onsite_conversion.messaging_conversation_started_7d", value: "10" }] });
  assert.deepEqual([r.conversations, r.costPerConversation, r.ctr], [10, 3, 2]);
  const rows = [
    { id: "a", result: adResult({ spend: "30", actions: [{ action_type: "onsite_conversion.messaging_conversation_started_7d", value: "10" }] }) },
    { id: "b", result: adResult({ spend: "10", actions: [{ action_type: "onsite_conversion.messaging_conversation_started_7d", value: "5" }] }) },
    { id: "c", result: adResult({ spend: "1", actions: [{ action_type: "onsite_conversion.messaging_conversation_started_7d", value: "1" }] }) },
    { id: "d", result: null },
  ];
  assert.deepEqual(bestTests(rows), ["b", "a"]);
});
