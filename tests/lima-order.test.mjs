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
const { limaDistrict, priceFromContent, mayContainOrderData, validateLimaOrder, limaVoucher } = loadPureTypeScript("../src/lib/lima-order-rules.ts");
const catalog = [{ title: "🤩¡PERRO ROBOT 8 RUEDAS!", content: "🎨COLORES DISPONIBLES:\n💗Rosado\n🤍Blanco\n💰PRECIO OFERTA: S/109.90" }];
const base = { confirmed: true, city: "Lima", district: "SJL", address: "Av. Los Jardines 123, Urb. Canto Rey", reference: "frente al parque",
  deliveryDate: "2026-12-12", deliveryDayText: "mañana", items: [{ product: "🤩¡PERRO ROBOT 8 RUEDAS!", color: "Rosado", quantity: 1 }] };

test("reconoce distritos de Lima y Callao, no provincias", () => {
  assert.equal(limaDistrict("SJL"), "San Juan de Lurigancho");
  assert.equal(limaDistrict("vivo en surco"), "Santiago de Surco");
  assert.equal(limaDistrict("Callao"), "Callao");
  assert.equal(limaDistrict("Arequipa"), null);
  assert.equal(limaDistrict("Trujillo"), null);
  assert.equal(limaDistrict("Comas", ["Comas"]), null);
});

test("toma el precio de la línea de oferta de la ficha", () => {
  assert.equal(priceFromContent(catalog[0].content), 109.9);
  assert.equal(priceFromContent("Sin precio"), null);
});

test("solo consulta a la IA si el mensaje puede traer datos del pedido", () => {
  assert.equal(mayContainOrderData("Av. Perú 450, Comas"), true);
  assert.equal(mayContainOrderData("sí, para mañana"), true);
  assert.equal(mayContainOrderData("¿cuánto cuesta?"), false);
});

test("registra el pedido de Lima confirmado con precio aprobado", () => {
  const order = validateLimaOrder(base, catalog, "2026-12-11");
  assert.ok(order);
  assert.equal(order.district, "San Juan de Lurigancho");
  assert.equal(order.totalPen, "109.90");
  assert.equal(order.deliveryDay, "sábado 12 de diciembre");
  assert.equal(order.items[0].color, "Rosado");
  const two = validateLimaOrder({ ...base, items: [{ ...base.items[0], quantity: 2 }] }, catalog, "2026-12-11");
  assert.equal(two.totalPen, "219.80");
});

test("no registra si falta confirmación, dirección, día o si es de provincia", () => {
  assert.equal(validateLimaOrder({ ...base, confirmed: false }, catalog, "2026-12-11"), null);
  assert.equal(validateLimaOrder({ ...base, address: null }, catalog, "2026-12-11"), null);
  assert.equal(validateLimaOrder({ ...base, deliveryDate: null, deliveryDayText: null }, catalog, "2026-12-11"), null);
  assert.equal(validateLimaOrder({ ...base, city: "Arequipa", district: "Cayma", address: "Calle Real 12, Cayma" }, catalog, "2026-12-11"), null);
  assert.equal(validateLimaOrder({ ...base, items: [{ product: "Otro producto", quantity: 1 }] }, [...catalog, { title: "Mochila", content: "S/ 50" }], "2026-12-11"), null);
});

test("el voucher trae producto, cantidad, día, dirección, horario y pide ubicación", () => {
  const order = validateLimaOrder(base, catalog, "2026-12-11");
  const voucher = limaVoucher(order, true);
  for (const part of ["Rosado", "Cantidad:* 1", "S/ 109.90", "sábado 12 de diciembre", "Av. Los Jardines 123", "frente al parque", "11:00 a. m.", "6:00 p. m.", "motorizado", "ubicación"])
    assert.ok(voucher.includes(part), part);
  assert.ok(!limaVoucher(order, false).includes("Ubicación)"));
});
