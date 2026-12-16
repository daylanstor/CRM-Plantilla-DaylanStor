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
const t = loadPureTypeScript("../src/lib/telegram-rules.ts");
const id = "8ae58fe7-b19c-4342-bc83-9342aacdd3ee";

test("telegram: botones ida y vuelta, y rechaza basura", () => {
  const data = t.packCallback("v", id);
  assert.ok(Buffer.byteLength(data) <= 64);
  assert.deepEqual(t.parseCallback(data), { action: "v", orderId: id });
  assert.equal(t.parseCallback("z|" + id), null);
  assert.equal(t.parseCallback("v|no-es-uuid"), null);
  assert.equal(t.parseCallback(`v|${id}|extra`), null);
  assert.equal(t.parseCallback(42), null);
});

test("telegram: código de /start", () => {
  assert.equal(t.parseStartCode("/start Ab12Cd34"), "Ab12Cd34");
  assert.equal(t.parseStartCode("/start@MiBot Ab12Cd34"), "Ab12Cd34");
  assert.equal(t.parseStartCode("/start"), null);
  assert.equal(t.parseStartCode("/start ab"), null);
  assert.equal(t.parseStartCode("hola"), null);
});

test("telegram: aviso de captura muestra lo que debe pagar y escapa el nombre", () => {
  const base = { customerName: "Ana <b>", phone: "+51 999", products: "1 × Perro robot", totalPen: 119.9, advancePen: 30, agency: "BARRANCA", balanceStage: false };
  const adv = t.proofCaption(base);
  assert.match(adv, /ADELANTO/); assert.match(adv, /S\/ 30\.00/); assert.match(adv, /Ana &lt;b&gt;/);
  const bal = t.proofCaption({ ...base, balanceStage: true });
  assert.match(bal, /SALDO/); assert.match(bal, /S\/ 89\.90/);
});

test("telegram: guía y clave", () => {
  assert.deepEqual(t.cleanReply("advance", "  1234  5678 "), { value: "1234 5678" });
  assert.ok("error" in t.cleanReply("advance", ""));
  assert.ok("error" in t.cleanReply("advance", "/start"));
  assert.deepEqual(t.cleanReply("paid", "0427"), { value: "0427" });
  assert.ok("error" in t.cleanReply("paid", "12345"));
  assert.equal(t.isValidWebhookSecret("abc_DEF-123"), true);
  assert.equal(t.isValidWebhookSecret("con espacio"), false);
});
