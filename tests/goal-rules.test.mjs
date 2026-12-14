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
const { goalPlan } = load("../src/lib/goal-rules.ts");
const { monthInfo, addDays, limaDate } = load("../src/lib/lima-time.ts");

test("meta del mes: ritmo, proyección y lo que falta por día", () => {
  const month = monthInfo("2026-12");
  assert.equal(month.days, 31); assert.equal(month.next, "2027-01-01");
  const plan = goalPlan(3100, [{ date: "2026-12-01", revenue: 500 }, { date: "2026-12-10", revenue: 500 }], month, "2026-12-10");
  assert.equal(plan.sold, 1000); assert.equal(plan.daysElapsed, 10); assert.equal(plan.daysLeft, 21);
  assert.equal(plan.pacePerDay, 100); assert.equal(plan.projected, 3100); assert.equal(plan.onTrack, true);
  assert.equal(plan.neededPerDay, 100);
  assert.equal(plan.series[9].actual, 1000); assert.equal(plan.series[10].actual, null); assert.equal(plan.series[30].ideal, 3100);
});

test("meta del mes: mes pasado completo y fechas de Lima", () => {
  const plan = goalPlan(1000, [{ date: "2026-11-30", revenue: 1200 }], monthInfo("2026-11"), "2026-12-14");
  assert.equal(plan.daysLeft, 0); assert.equal(plan.sold, 1200); assert.equal(plan.onTrack, true);
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(limaDate(Date.parse("2026-12-15T03:00:00Z")), "2026-12-14");
});
