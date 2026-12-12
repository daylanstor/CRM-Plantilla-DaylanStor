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
const { parseRompevisto, fillRompevisto, delayLabel, isVideoUrl } = loadPureTypeScript("../src/lib/rompevistos-rules.ts");

test("rompevistos: campos del mensaje", () => {
  assert.equal(fillRompevisto("¡Hola {nombre}! 😊 ¿Viste {producto}?", { nombre: "Rosa Quispe", producto: "el perro robot" }), "¡Hola Rosa! 😊 ¿Viste el perro robot?");
  assert.equal(fillRompevisto("¡Hola {nombre}! ¿Viste {producto}?", { nombre: null, producto: null }), "¡Hola! ¿Viste nuestros productos?");
  assert.equal(fillRompevisto("{nombre}, ¿sigues interesado?", { nombre: "" }), "¿sigues interesado?");
});
test("rompevistos: validación del formulario", () => {
  const ok = parseRompevisto({ name: "R1", active: true, trigger: "SEEN", delayMinutes: 180, message: "Hola {nombre}" }, 0);
  assert.equal(ok.trigger, "SEEN"); assert.equal(ok.delayMinutes, 180); assert.equal(ok.position, 1);
  assert.match(parseRompevisto({ name: "R", active: true, trigger: "SEEN", delayMinutes: 60, message: "" }, 0), /mensaje/);
  assert.match(parseRompevisto({ name: "R", trigger: "STAGE", delayMinutes: 60, stage: "NADA" }, 0), /etapa/);
  assert.match(parseRompevisto({ name: "R", trigger: "SCHEDULED", scheduleHour: 23 }, 0), /hora/);
  assert.match(parseRompevisto({ name: "R", trigger: "SEEN", delayMinutes: 60, mediaUrl: "javascript:alert(1)" }, 0), /imagen/);
  assert.equal(parseRompevisto({ name: "R", trigger: "STAGE", delayMinutes: 720, stage: "ORDER_AGENCY", message: "x" }, 2).stage, "ORDER_AGENCY");
});
test("rompevistos: etiquetas de tiempo y video", () => {
  assert.equal(delayLabel(180), "3 horas"); assert.equal(delayLabel(1440), "1 día"); assert.equal(delayLabel(90), "1 h 30 min"); assert.equal(delayLabel(30), "30 min");
  assert.equal(isVideoUrl("/products/perrito-robot.mp4"), true); assert.equal(isVideoUrl("/products/a.jpg"), false);
});
