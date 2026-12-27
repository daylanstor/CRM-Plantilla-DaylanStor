import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

const source = readFileSync(new URL("../src/lib/courier-access.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
const mod = { exports: {} }; new Function("module", "exports", outputText)(mod, mod.exports);
const r = mod.exports;

test("motorizado: solo entra a la hoja de reparto", () => {
  for (const ok of ["/reparto", "/api/reparto", "/api/orders/0b9c2f1e-1d2c-4a5b-9c8d-7e6f5a4b3c2d/delivery", "/api/auth/logout"]) assert.equal(r.courierAllowed(ok), true, ok);
  for (const no of ["/", "/pedidos", "/api/orders", "/api/orders/x/delivery", "/api/conversations", "/settings", "/reparto/../settings", "/api/users"]) assert.equal(r.courierAllowed(no), false, no);
});
test("motorizado: usuario sin correo", () => {
  assert.equal(r.validUsername("motorizado1"), true);
  assert.equal(r.validUsername("mo"), false);
  assert.equal(r.validUsername("moto rizado"), false);
});
