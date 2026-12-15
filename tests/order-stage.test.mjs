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
const { orderStage, daysSince } = loadPureTypeScript("../src/lib/order-stage.ts");
const base = { totalPen: "119.90", createdAt: "2026-12-10T15:00:00Z" };

test("envíos: Lima contra entrega", () => {
  const ship = orderStage({ ...base, status: "PENDING", paymentMethod: "CONTRA_ENTREGA" });
  assert.equal(ship.key, "TO_SHIP"); assert.equal(ship.owedPen, 119.9);
  const route = orderStage({ ...base, status: "PENDING", paymentMethod: "CONTRA_ENTREGA", shippedAt: "2026-12-11T10:00:00Z" });
  assert.equal(route.key, "IN_ROUTE"); assert.equal(route.group, "ON_THE_WAY"); assert.equal(route.since, "2026-12-11T10:00:00Z");
  const done = orderStage({ ...base, status: "PAID", paymentMethod: "CONTRA_ENTREGA" });
  assert.equal(done.group, "DONE"); assert.equal(done.owedPen, 0);
});

test("envíos: provincia Shalom cobra adelanto y luego el saldo", () => {
  const p = { ...base, status: "PENDING", paymentMethod: "ADELANTO_YAPE", advancePen: "30" };
  assert.equal(orderStage(p).key, "WAITING_ADVANCE"); assert.equal(orderStage(p).owedPen, 119.9); assert.match(orderStage(p).owedLabel, /30\.00/);
  const transit = orderStage({ ...p, advancePaidAt: "2026-12-11T00:00:00Z", shippedAt: "2026-12-11T00:00:00Z" });
  assert.equal(transit.key, "IN_TRANSIT"); assert.equal(transit.owedPen, 89.9);
  const agency = orderStage({ ...p, advancePaidAt: "2026-12-11T00:00:00Z", arrivedAt: "2026-12-13T00:00:00Z" });
  assert.equal(agency.key, "AT_AGENCY"); assert.equal(agency.group, "TO_COLLECT"); assert.equal(agency.since, "2026-12-13T00:00:00Z");
  assert.equal(orderStage({ ...p, status: "PAID" }).label, "Retirado en agencia");
});

test("envíos: cancelados y pedidos sin método", () => {
  assert.equal(orderStage({ ...base, status: "CANCELLED", paymentMethod: "CONTRA_ENTREGA" }).owedPen, 0);
  assert.equal(orderStage({ ...base, status: "PENDING" }).key, "TO_CONFIRM");
  assert.equal(daysSince("2026-12-10T15:00:00Z", Date.parse("2026-12-13T16:00:00Z")), 3);
  assert.equal(daysSince("nada"), 0);
});

test("provincia con adelanto validado y sin enviar: por despachar, se debe el saldo", () => {
  const s = orderStage({ status: "PENDING", paymentMethod: "ADELANTO_YAPE", totalPen: "119.90", advancePen: "30", advancePaidAt: "2026-12-14T15:00:00Z", shippedAt: null, arrivedAt: null, createdAt: "2026-12-14T14:00:00Z" });
  assert.equal(s.key, "TO_SHIP");
  assert.equal(s.owedPen, 89.9);
});

test("provincia con captura enviada: dice que pagó y falta validar", () => {
  const s = orderStage({ status: "PENDING", paymentMethod: "ADELANTO_YAPE", totalPen: "119.90", advancePen: "30", advancePaidAt: null, proofAt: "2026-12-14T14:14:00Z", createdAt: "2026-12-14T14:00:00Z" });
  assert.match(s.label, /captura por validar/);
});
