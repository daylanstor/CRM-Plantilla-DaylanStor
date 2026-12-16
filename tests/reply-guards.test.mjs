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
const g = load("../src/lib/reply-guards.ts");

test("guardas: JSON roto del modelo se limpia (casos reales)", () => {
  assert.equal(g.salvageModelText('{ "messages": [ El precio de oferta es S/ 119.90 😊💛" ], "needsHuman": false }'), "El precio de oferta es S/ 119.90 😊💛");
  assert.equal(g.salvageModelText('{\n  "messages": [\n    Está genial 😊. El precio es S/ 119.90.\" ], \"ne'), "Está genial 😊. El precio es S/ 119.90.");
  assert.equal(g.salvageModelText('{"messages":["Hola","¿De qué distrito eres?"],"needsHuman":false}'), "Hola ¿De qué distrito eres?");
  assert.equal(g.salvageModelText("Texto normal { con llaves }"), "Texto normal { con llaves }");
});

test("guardas: cancelaciones", () => {
  for (const t of ["Disculpe no voy a poder comprarlo. Disculpe la molestia", "No podré comprarlo", "Disculpe pero por ahora no podré comprar", "cancela mi pedido por favor", "ya no lo quiero"])
    assert.equal(g.isCancellation(t), true, t);
  for (const t of ["Quiero 2 blancos", "No me entiendes te consulto si tienes entrega mañana", "Sí mañana hago el pedido gracias"])
    assert.equal(g.isCancellation(t), false, t);
});

test("guardas: rebaja no es compra", () => {
  for (const t of ["Quiero una rebaja", "Si compro dos a cuánto me deja?", "Deseo 3 unidades en cuanto me dejas", "Cuánto me dejan los 2"]) assert.equal(g.wantsDiscount(t), true, t);
  assert.equal(g.wantsDiscount("Quiero uno blanco"), false);
});

test("guardas: colores que no existen", () => {
  const ficha = "Colores: rosado, blanco y plomo/plateado";
  assert.deepEqual(g.unofferedColors("Solo uno, en azul con plateado", ficha), ["azul"]);
  assert.deepEqual(g.unofferedColors("Color gris", ficha), []);
  assert.deepEqual(g.unofferedColors("rosa por favor", ficha), []);
  assert.deepEqual(g.unofferedColors("azul", "sin colores en la ficha"), []);
  assert.deepEqual(g.offeredColors(ficha), ["rosado", "blanco", "plomo", "plateado"]);
});

test("guardas: presentación, foto y cierres", () => {
  assert.equal(g.hasAssistantIntro("¡Hola! Soy tu asistente virtual de Daylanstor"), true);
  assert.equal(g.hasAssistantIntro("¡Hola! Qué genial"), false);
  assert.equal(g.mentionsMedia("Tienes fotos y videos reales?"), true);
  assert.equal(g.mentionsMedia("Precio"), false);
  const opts = ["¿Qué te parece? 😊 Si te animas, te ayudo", "¿Te gustaría pedirlo? 😊", "¿Alguna otra duda? 😊"];
  assert.equal(g.pickClosing(opts, ["¿Qué te parece? 😊 Si te animas, te ayudo con tu pedido"]), opts[1]);
  assert.equal(g.pickClosing(opts, []), opts[0]);
});

test("guardas: black y negro son el mismo color", () => {
  assert.deepEqual(g.unofferedColors("lo quiero negro", "Color: black"), []);
  assert.deepEqual(g.unofferedColors("el black", "Colores: negro y blanco"), []);
  assert.deepEqual(g.unofferedColors("azul", "Color: black"), ["azul"]);
  assert.deepEqual(g.offeredColors("Colores: negro (black) y blanco"), ["blanco", "negro"]);
});

test("descuento: recuerda los packs aprobados y nunca dice que sí", () => {

  const ficha = "- PRECIOS:\n  • 1 jabón + 1 mascarilla de arroz: S/ 89\n  • 2 jabones + 2 mascarillas: S/ 129 (sale a S/ 64.50 cada jabón)\n  • 3 jabones + 3 mascarillas: S/ 159 ⭐ el más conveniente\n- Para todo tipo de piel";
  const reply = g.discountReply(ficha);
  assert.match(reply, /S\/ 129/);
  assert.match(reply, /S\/ 159/);
  assert.doesNotMatch(reply, /⭐|Claro/);
  assert.match(g.discountReply(null), /asesor/);
  assert.equal(g.packLines("- Precio: S/ 119.90").length, 0);
  assert.equal(g.packLines("  • PROMO 2 jabones + 2 mascarillas: S/ 129 (ahorras S/ 49)").length, 1);
  assert.match(g.discountReply(null), /^¡Claro! 😊 El precio por cantidad te lo confirma un asesor/);
});
