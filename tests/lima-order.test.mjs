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

const { nextShowcase } = loadPureTypeScript("../src/lib/showcase.ts");
const robot = { mediaUrl: "/products/principal.jpg", videoUrl: "/products/robot.mp4", colorsUrl: "/products/colores.jpg", followupImages: ["/products/frente.jpg", "/products/robot-rosado.jpg"] };

test("presentación visual: foto, luego video, luego fotos de seguimiento, sin repetir", () => {
  const base = { product: robot, customerText: "¿qué hace?", aiMessagesSoFar: 1, purchaseStage: false };
  assert.deepEqual(nextShowcase({ ...base, sentUrls: [] }), { kind: "image", url: "/products/principal.jpg" });
  assert.deepEqual(nextShowcase({ ...base, sentUrls: ["/products/principal.jpg"] }), { kind: "video", url: "/products/robot.mp4" });
  assert.deepEqual(nextShowcase({ ...base, sentUrls: ["/products/principal.jpg", "/products/robot.mp4"] }), { kind: "image", url: "/products/frente.jpg" });
  assert.deepEqual(nextShowcase({ ...base, customerText: "¿lo tienes en rosado?", sentUrls: ["/products/principal.jpg"] }), { kind: "image", url: "/products/robot-rosado.jpg" });
});

test("presentación visual: se detiene al comprar, tras varios mensajes o sin producto", () => {
  const base = { product: robot, customerText: "ok", sentUrls: [], aiMessagesSoFar: 1, purchaseStage: false };
  assert.equal(nextShowcase({ ...base, purchaseStage: true }), null);
  assert.equal(nextShowcase({ ...base, aiMessagesSoFar: 8 }), null);
  assert.equal(nextShowcase({ ...base, product: null }), null);
  assert.equal(nextShowcase({ ...base, sentUrls: ["/products/principal.jpg", "/products/robot.mp4", "/products/frente.jpg", "/products/robot-rosado.jpg", "/products/colores.jpg"] }), null);
});

const province = loadPureTypeScript("../src/lib/lima-order-rules.ts");
const rules = ["💜 PAGO POR YAPE\n- 📱 Número: 905930826\n- 👤 A nombre de: Claudia Gir.", "📦 PROVINCIA\n1️⃣ Haces un adelanto de S/ 30 por Yape"];
test("provincia: adelanto y Yape salen de las reglas aprobadas", () => {
  const payment = province.provincePaymentFromRules(rules);
  assert.deepEqual(payment, { advancePen: "30.00", yapeNumber: "905930826", yapeName: "Claudia Gir." });
  assert.equal(province.provincePaymentFromRules(["Pago contra entrega"]), null);
});
test("provincia: valida nombre, DNI y ciudad fuera de Lima", () => {
  const payment = province.provincePaymentFromRules(rules);
  const raw = { confirmed: true, shippingType: "PROVINCIA", city: "Arequipa", shalomAgency: "Arequipa - Av. Ejército", customerName: "Rosa Quispe", customerDocument: "4567 8912",
    items: [{ product: "🤩¡PERRO ROBOT 8 RUEDAS!", color: "Rosado", quantity: 1 }] };
  const order = province.validateProvinceOrder(raw, catalog, payment);
  assert.equal(order.balancePen, "79.90");
  assert.equal(order.customerDocument, "45678912");
  assert.equal(province.validateProvinceOrder({ ...raw, city: "Lima" }, catalog, payment), null);
  assert.equal(province.validateProvinceOrder({ ...raw, customerDocument: "123" }, catalog, payment), null);
  assert.equal(province.validateProvinceOrder(raw, catalog, null), null);
  const voucher = province.provinceVoucher(order, payment);
  assert.match(voucher, /Adelanto:\* S\/ 30\.00/);
  assert.match(voucher, /Saldo:\* S\/ 79\.90/);
  assert.match(voucher, /905930826/);
  assert.match(province.provincePickupMessage(order, "4821"), /Clave de retiro:\* 4821/);
  assert.equal(province.isPickupPin("4821"), true);
  assert.equal(province.isPickupPin("48a1"), false);
});

test("jabón: el voucher cobra la promo por cantidad y el envío de la ficha (S/ 9 por 1 en Lima, gratis desde 2)", () => {
  const rules = loadPureTypeScript("../src/lib/lima-order-rules.ts");
  const soap = { title: "Jabón Teosheli", content: [
    "- PRECIOS (cada jabón viene con una Mascarilla de arroz de REGALO):",
    "  • 1 jabón + 1 mascarilla de arroz: S/ 89",
    "  • PROMO 2 jabones + 2 mascarillas de arroz: S/ 129 (en vez de S/ 178, ahorras S/ 49) · ENVÍO GRATIS",
    "  • PROMO 3 jabones + 3 mascarillas de arroz: S/ 159 (en vez de S/ 267, ahorras S/ 108) · ENVÍO GRATIS",
    "- ENVÍO EN LIMA: 1 jabón paga S/ 9 de envío (total S/ 98, pago contra entrega). Desde 2 jabones el envío es GRATIS.",
  ].join("\n") };
  assert.deepEqual([...rules.bundlePrices(soap.content)], [[1, 89], [2, 129], [3, 159]]);
  assert.equal(rules.limaShippingFromContent(soap.content, 1), 9);
  assert.equal(rules.limaShippingFromContent(soap.content, 2), 0);
  assert.equal(rules.limaShippingFromContent("PRECIO OFERTA: S/ 119.90", 1), 0);
  const base = { confirmed: true, district: "San Juan de Lurigancho", address: "Av. Próceres 123", deliveryDate: "2026-12-18", customerName: "Ana Ríos" };
  const one = rules.validateLimaOrder({ ...base, items: [{ product: "Jabón Teosheli", quantity: 1 }] }, [soap], "2026-12-16");
  assert.equal(one.totalPen, "98.00");
  assert.equal(one.shippingPen, "9.00");
  const v1 = rules.limaVoucher(one, false);
  assert.match(v1, /Envío:\* S\/ 9\.00/);
  assert.match(v1, /Total a pagar:\* S\/ 98\.00/);
  const waived = rules.validateLimaOrder({ ...base, freeShipping: true, items: [{ product: "Jabón Teosheli", quantity: 1 }] }, [soap], "2026-12-16");
  assert.equal(waived.totalPen, "89.00");
  assert.match(rules.limaVoucher(waived, false), /Envío:\* gratis/);
  const two = rules.validateLimaOrder({ ...base, items: [{ product: "Jabón Teosheli", quantity: 2 }] }, [soap], "2026-12-16");
  assert.equal(two.totalPen, "129.00");
  assert.match(rules.limaVoucher(two, false), /S\/ 129\.00 \(promo x2\)/);
  const payment = { advancePen: "30.00", yapeNumber: "900000000", yapeName: null };
  const prov = rules.validateProvinceOrder({ confirmed: true, city: "Arequipa", shalomAgency: "Arequipa Centro", customerName: "Rosa Quispe", customerDocument: "45678912",
    items: [{ product: "Jabón Teosheli", quantity: 3 }] }, [soap], payment);
  assert.equal(prov.totalPen, "159.00");
  assert.equal(prov.balancePen, "129.00");
  assert.match(rules.provinceVoucher(prov, payment), /Saldo:\* S\/ 129\.00/);
});

test("fecha pedida: Lima entrega ese día y provincia programa el envío para esa fecha", () => {
  const rules = loadPureTypeScript("../src/lib/lima-order-rules.ts");
  assert.equal(rules.requestedDate("2026-12-21", "2026-12-16"), "2026-12-21");
  assert.equal(rules.requestedDate("2026-12-10", "2026-12-16"), null);
  assert.equal(rules.requestedDate("2027-03-01", "2026-12-16"), null);
  const soap = { title: "Jabón", content: "• 1 jabón: S/ 89\n• PROMO 2 jabones: S/ 129" };
  const payment = { advancePen: "30.00", yapeNumber: null, yapeName: null };
  const raw = { confirmed: true, city: "Cusco", customerName: "Luis Mamani", customerDocument: "12345678", items: [{ product: "Jabón", quantity: 2 }] };
  const later = rules.validateProvinceOrder({ ...raw, deliveryDate: "2026-12-21" }, [soap], payment, "2026-12-16");
  assert.equal(later.shipDate, "2026-12-21");
  const v = rules.provinceVoucher(later, payment);
  assert.match(v, /Fecha de envío:\* lunes 21 de diciembre/);
  assert.doesNotMatch(v, /el mismo día/);
  const now = rules.validateProvinceOrder({ ...raw, deliveryDate: "2026-12-16" }, [soap], payment, "2026-12-16");
  assert.equal(now.shipDate, null);
  assert.match(rules.provinceVoucher(now, payment), /el mismo día/);
});

test("calendario para la IA: hoy, mañana y +5 con su día de la semana", () => {
  const { calendarText } = loadPureTypeScript("../src/lib/lima-order-rules.ts");
  const cal = calendarText("2026-12-16", 30);
  assert.match(cal, /^hoy=miércoles 16 de diciembre; mañana=jueves 17 de diciembre/);
  assert.match(cal, /\+5=lunes 21 de diciembre/);
  assert.match(cal, /\+30=viernes 15 de enero$/);
});
