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
const { formatMoney } = loadPureTypeScript("../src/lib/money.ts");
const { createLoginGuard } = loadPureTypeScript("../src/lib/login-guard.ts");

test("dinero: un solo formato en todo el CRM", () => {
  assert.equal(formatMoney(1234.5), "S/ 1,234.50");
  assert.equal(formatMoney("119.9"), "S/ 119.90");
  assert.equal(formatMoney(1234.5, { decimals: 0 }), "S/ 1,235");
  assert.equal(formatMoney(12, { currency: "USD" }), "US$ 12.00");
  assert.equal(formatMoney(5, { currency: "PEN" }), "S/ 5.00");
  assert.equal(formatMoney(null), "S/ 0.00");
  assert.equal(formatMoney("abc"), "S/ 0.00");
});

test("login: bloquea tras 5 fallos y libera al pasar la ventana", () => {
  let t = 0;
  const guard = createLoginGuard({ max: 5, windowMs: 1000, now: () => t });
  for (let i = 0; i < 4; i++) guard.fail("ip|a@b.com");
  assert.equal(guard.blockedFor("ip|a@b.com"), 0);
  guard.fail("ip|a@b.com");
  assert.equal(guard.blockedFor("ip|a@b.com"), 1000);
  assert.equal(guard.blockedFor("otra|a@b.com"), 0);
  t = 400; assert.equal(guard.blockedFor("ip|a@b.com"), 600);
  t = 1000; assert.equal(guard.blockedFor("ip|a@b.com"), 0);
});

test("login: un acceso correcto borra los fallos", () => {
  const guard = createLoginGuard({ max: 2, now: () => 0 });
  guard.fail("k"); guard.succeed("k"); guard.fail("k");
  assert.equal(guard.blockedFor("k"), 0);
});

test("menú: cada enlace tiene su página y no se repite", async () => {
  const { existsSync } = await import("node:fs");
  const { ALL_NAV_ITEMS } = loadPureTypeScript("../src/lib/nav.ts");
  const paths = ALL_NAV_ITEMS.map((i) => i.href.split("?")[0]);
  for (const p of paths) {
    const file = p === "/" ? "../src/app/page.tsx" : `../src/app${p}/page.tsx`;
    assert.ok(existsSync(new URL(file, import.meta.url)), `falta la página de ${p}`);
  }
  const hrefs = ALL_NAV_ITEMS.map((i) => i.href);
  assert.equal(new Set(hrefs).size, hrefs.length);
});
