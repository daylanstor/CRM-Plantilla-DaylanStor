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
const { parseRompevisto, fillRompevisto, delayLabel, isVideoUrl, checkRvUpload, rvSendMode, isRvMediaUrl, durationLabel, withVideoLink, RV_MEDIA_LIMITS } = loadPureTypeScript("../src/lib/rompevistos-rules.ts");

test("rompevistos: fotos y videos propios", () => {
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const mp4 = new Uint8Array([0, 0, 0, 0x20, ...Buffer.from("ftypisom")]);
  const mov = new Uint8Array([0, 0, 0, 0x14, ...Buffer.from("ftypqt  ")]);
  assert.equal(checkRvUpload(jpg).kind, "image");
  assert.equal(checkRvUpload(mp4).extension, "mp4");
  assert.match(checkRvUpload(mov), /MP4/);
  assert.match(checkRvUpload(new Uint8Array([1, 2, 3, 4])), /JPG o PNG/);
  assert.equal(rvSendMode("image", 4_000_000), "image");
  assert.equal(rvSendMode("video", RV_MEDIA_LIMITS.chatVideo), "video");
  assert.equal(rvSendMode("video", RV_MEDIA_LIMITS.chatVideo + 1), "link");
  const id = "0f8fad5b-d9cb-469f-a165-70867728950e";
  assert.equal(isRvMediaUrl(`/rv-media/${id}.mp4`), true); assert.equal(isRvMediaUrl(`/rv-media/../x.mp4`), false);
  assert.equal(parseRompevisto({ name: "R", trigger: "SEEN", delayMinutes: 60, mediaUrl: `/rv-media/${id}.mp4` }, 0).mediaUrl, `/rv-media/${id}.mp4`);
  assert.match(parseRompevisto({ name: "R", trigger: "SEEN", delayMinutes: 60, mediaUrl: "/rv-media/nada.exe" }, 0), /imagen/);
  assert.equal(durationLabel(75), "1:15"); assert.equal(durationLabel(59.6), "1:00"); assert.equal(durationLabel(null), "");
  assert.equal(withVideoLink("Hola", "https://x/v.mp4"), "Hola\n\n▶️ Mira el video aquí: https://x/v.mp4");
});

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
