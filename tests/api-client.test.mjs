import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

function loadPureTypeScript(path) {
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const module = { exports: {} };
  new Function("module", "exports", outputText)(module, module.exports);
  return module.exports;
}
const { sendJson, sendForm, sendWithCostCheck, OFFLINE_ERROR } = loadPureTypeScript("../src/lib/api-client.ts");
const reply = (status, body) => new Response(body === undefined ? "no es json" : JSON.stringify(body), { status });
const fake = (...replies) => { const calls = []; return { calls, fetcher: async (url, init) => { calls.push({ url, init }); return replies.shift(); } }; };

test("api: éxito devuelve los datos y manda JSON", async () => {
  const f = fake(reply(200, { id: 7 }));
  const r = await sendJson("/api/x", { a: 1 }, { method: "PUT", fetcher: f.fetcher });
  assert.deepEqual(r, { ok: true, status: 200, data: { id: 7 }, error: null });
  assert.equal(f.calls[0].init.method, "PUT");
  assert.equal(f.calls[0].init.headers["Content-Type"], "application/json");
  assert.equal(f.calls[0].init.body, '{"a":1}');
});

test("api: error usa el mensaje del servidor, o el de respaldo", async () => {
  const a = await sendJson("/api/x", {}, { fetcher: fake(reply(400, { error: "Falta el nombre." })).fetcher });
  assert.equal(a.ok, false); assert.equal(a.error, "Falta el nombre.");
  const b = await sendJson("/api/x", {}, { fallback: "No se pudo crear.", fetcher: fake(reply(500)).fetcher });
  assert.equal(b.error, "No se pudo crear."); assert.deepEqual(b.data, {});
});

test("api: sin internet no lanza, avisa", async () => {
  const r = await sendJson("/api/x", {}, { fetcher: async () => { throw new TypeError("Failed to fetch"); } });
  assert.equal(r.status, 0); assert.equal(r.error, OFFLINE_ERROR);
});

test("api: sin cuerpo no manda Content-Type; formularios van tal cual", async () => {
  const f = fake(reply(200, {}), reply(200, {}));
  await sendJson("/api/x?id=1", undefined, { method: "DELETE", fetcher: f.fetcher });
  assert.equal(f.calls[0].init.body, undefined); assert.equal(f.calls[0].init.headers, undefined);
  const form = new FormData(); form.set("k", "v");
  await sendForm("/api/up", form, { fetcher: f.fetcher });
  assert.equal(f.calls[1].init.body, form); assert.equal(f.calls[1].init.method, "POST");
});

test("api: mensaje con costo pregunta y reenvía con confirmCost", async () => {
  const f = fake(reply(409, { costWarning: "Cuesta S/0.20" }), reply(200, { ok: true }));
  let asked = "";
  const r = await sendWithCostCheck("/api/send", { text: "hola" }, (w) => { asked = w; return true; }, { fetcher: f.fetcher });
  assert.equal(asked, "Cuesta S/0.20"); assert.equal(r.ok, true);
  assert.equal(f.calls[1].init.body, '{"text":"hola","confirmCost":true}');
  const g = fake(reply(409, { costWarning: "Cuesta" }));
  const no = await sendWithCostCheck("/api/send", { text: "hola" }, () => false, { fetcher: g.fetcher });
  assert.equal(no.declined, true); assert.equal(no.error, "Cuesta"); assert.equal(g.calls.length, 1);
  const h = fake(reply(409, { error: "Otro conflicto" }));
  const other = await sendWithCostCheck("/api/send", {}, () => { throw new Error("no debe preguntar"); }, { fetcher: h.fetcher });
  assert.equal(other.error, "Otro conflicto");
});
