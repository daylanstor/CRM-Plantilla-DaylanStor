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

const { asksToResend, requestedProductAsset, requestedProductColors, requestedProductVideo, wantsToBuy } = loadPureTypeScript("../src/lib/product-intent.ts");
const { parseKnowledgeInput } = loadPureTypeScript("../src/lib/knowledge-input.ts");
const { resolveProduct, isCatalogRequest, isProductInquiry, isLocationQuestion, isBusinessQuestion, isFreshCommercialIntent, isIndependentQuestion, finishWithQuestion } = loadPureTypeScript("../src/lib/agent-context.ts");
const { isComplaint, needsHumanForUnknown, parseAudioTranscript } = loadPureTypeScript("../src/lib/agent-escalation.ts");
const { escalationFollowup, isClosingMessage } = loadPureTypeScript("../src/lib/escalation-followup.ts");
const products = [
  { title: "Zapatillas Runner", content: "Par", mediaUrl: "/products/zapatillas.png" },
  { title: "Mochila Urbana", content: "Ligera", mediaUrl: "/products/mochila.png" },
  { title: "Camisa Clásica", content: "Algodón", mediaUrl: "/products/camisa.png" },
];

test("no confunde intención de compra con una foto ofrecida antes", () => {
  const message = "Me gusta\nQuiero comprar\n¿Cómo hago?";
  assert.equal(wantsToBuy(message), true);
  assert.equal(requestedProductAsset(message, "¿Te gustaría verla?"), false);
  assert.equal(wantsToBuy("No quiero comprar las zapatillas"), false);
});

test("una imagen entrante no solicita otra foto del catálogo", () => {
  assert.equal(requestedProductAsset("[Imagen recibida]\n¿Esto tienes?", "Imagen de Zapatillas Runner"), false);
});

test("sí reconoce solicitudes explícitas y afirmativas de imagen", () => {
  assert.equal(requestedProductAsset("Quisiera verla"), true);
  assert.equal(requestedProductAsset("Sí", "¿Te gustaría verla?"), true);
  assert.equal(requestedProductAsset("Quiero ver sobre las zapatillas"), false);
});

test("solo acepta fichas de conocimiento válidas y URL de imagen segura", () => {
  const entry = { title: "Producto", category: "PRODUCTO", content: "Ficha aprobada", status: "APPROVED", mediaUrl: "/products/producto.png" };
  assert.equal(parseKnowledgeInput(entry)?.mediaUrl, "/products/producto.png");
  assert.equal(parseKnowledgeInput({ ...entry, mediaUrl: "http://inseguro.example/imagen.png" }), null);
  assert.equal(parseKnowledgeInput({ ...entry, mediaUrl: "/products/../privado.png" }), null);
});

test("el producto mencionado ahora prevalece sobre la memoria anterior", () => {
  assert.equal(resolveProduct(products, "La mochila en imagen", products[0].title)?.title, products[1].title);
  assert.equal(resolveProduct(products, "La camisa. ¿Cómo es?", products[0].title)?.title, products[2].title);
});

test("consulta ajena al catálogo no hereda el producto de antes", () => {
  assert.equal(resolveProduct(products, "¿Tienen servicio de instalación?", products[0].title), null);
  assert.equal(resolveProduct(products, "Quiero verla en imagen", products[0].title)?.title, products[0].title);
  assert.equal(resolveProduct(products, "Tienes video", products[0].title)?.title, products[0].title);
  assert.equal(resolveProduct(products, "Tienes colores", products[0].title)?.title, products[0].title);
});

test("petición de catálogo no se confunde con otra foto", () => {
  assert.equal(isCatalogRequest("Dime tus productos. Todos los que tienes"), true);
  assert.equal(resolveProduct(products, "Otro más, o solo esos dos", products[1].title), null);
  assert.equal(isProductInquiry("Quiero ver cómo son las zapatillas"), true);
  assert.equal(finishWithQuestion("No vendemos eso.", "¿Buscas otro producto?"), "No vendemos eso. ¿Buscas otro producto?");
  assert.equal(finishWithQuestion("¿Te ayudo con el pedido? 😊 ✨", "¿En qué más puedo ayudarte?"), "¿Te ayudo con el pedido? 😊 ✨");
  assert.equal(finishWithQuestion("¡Claro que sí! 😊💛", "¿Qué color te gusta?"), "¡Claro que sí! 😊💛 ¿Qué color te gusta?");
  assert.equal(finishWithQuestion("Para tu envío a Arequipa, por favor compárteme tu nombre, DNI y agencia Shalom 😊✨", "¿Eres de Lima o de provincia? 😊"), "Para tu envío a Arequipa, por favor compárteme tu nombre, DNI y agencia Shalom 😊✨");
});

test("un reclamo cambia la prioridad aunque antes se hablara de un producto", () => {
  assert.equal(isComplaint("Quiero hacer un reclamo. ¿Con quién puedo comunicarme?"), true);
  assert.equal(isComplaint("Y para el reclamo?"), true);
  assert.equal(isComplaint("¿Cuánto cuesta la camisa?"), false);
});

test("información no confirmada solicita asesor en lugar de dejar al cliente esperando", () => {
  assert.equal(needsHumanForUnknown("Permíteme verificarlo para confirmarte.", false), true);
  assert.equal(needsHumanForUnknown("No tengo una confirmación de local físico.", false), true);
  assert.equal(needsHumanForUnknown("La tienda es online.", false), false);
  assert.equal(needsHumanForUnknown("Otra respuesta", true), true);
});

test("audio ininteligible no se transforma en la consulta anterior", () => {
  assert.equal(parseAudioTranscript({ intelligible: false, transcript: "zapatillas" }), null);
  assert.equal(parseAudioTranscript({ intelligible: true, transcript: "" }), null);
  assert.equal(parseAudioTranscript({ intelligible: true, transcript: "Quiero saber sobre la camisa" }), "Quiero saber sobre la camisa");
});

test("seguimiento escalado reconoce reclamo y nuevo interés sin volver a vender", () => {
  const response = escalationFollowup("el producto llegó 4 días después\nquiero comprar otro producto\nme puedes contestar?", true);
  assert.match(response, /retraso/);
  assert.match(response, /otro producto/);
  assert.match(response, /asesor/);
  assert.doesNotMatch(response, /S\/\d+|coordinar la compra/i);
});

test("seguimiento escalado acusa nuevos detalles y pide datos faltantes", () => {
  assert.match(escalationFollowup("Me puedes contestar?", true), /recibí tu mensaje/);
  assert.match(escalationFollowup("El producto llegó 4 días después", false), /número de pedido/);
  assert.match(escalationFollowup("Quiero comprar otro producto", false), /Qué producto te interesa/);
  const prior = escalationFollowup("Me puedes contestar?", true);
  assert.notEqual(escalationFollowup("Me puedes contestar?", true, prior), prior);
});

test("una pregunta de ubicación, incluso con errata, no es interés por la foto anterior", () => {
  assert.equal(isLocationQuestion("Ustwdws tienwn local fisixo?"), true);
  assert.equal(isLocationQuestion("Mi direccion es Av. Los Jardines 123, Urb. Canto Rey, referencia frente al parque"), false);
  assert.equal(isLocationQuestion("vivo en Jr. Lampa 450, Cercado"), false);
  assert.equal(isLocationQuestion("¿Dónde están ubicados?"), true);
  assert.equal(isBusinessQuestion("Mz B lote 12, AAHH Los Olivos"), false);
  assert.equal(isBusinessQuestion("¿Qué horario de atención tienen?"), true);
  assert.equal(isFreshCommercialIntent("Ustwdws tienwn local fisixo?", products.map((item) => item.title)), false);
  assert.equal(isFreshCommercialIntent("Quiero comprar otro producto", products.map((item) => item.title)), true);
  assert.equal(isFreshCommercialIntent("Quiero ver otro producto", products.map((item) => item.title)), true);
  assert.equal(isFreshCommercialIntent("La mochila urbana", products.map((item) => item.title)), true);
  assert.equal(isFreshCommercialIntent("La mochila llegó 4 días después", products.map((item) => item.title)), false);
  assert.equal(isIndependentQuestion("¿Tienen catálogo?"), true);
  assert.equal(isIndependentQuestion("¿Y mi reclamo?"), false);
  assert.equal(isIndependentQuestion("¿Me puedes contestar?"), false);
});

test("al cerrar un reclamo deja de pedir datos y no silencia una compra nueva", () => {
  const closing = escalationFollowup("Nada más. Espero entonces", true);
  assert.match(closing, /no necesitas enviar más datos/i);
  assert.doesNotMatch(closing, /\?/);
  assert.equal(escalationFollowup("Gracias", true, closing), null);
  assert.equal(isClosingMessage("Gracias, quiero comprar otro producto"), false);
  assert.equal(isClosingMessage("Gracias, tengo otra consulta"), false);
  assert.doesNotMatch(escalationFollowup("¿Y mi reclamo?", true), /\?/);
});

test("la transcripción vale aunque el modelo omita 'intelligible', y se descarta si dice que no se entiende", () => {
  assert.equal(parseAudioTranscript({ transcript: "Hola, quiero información" }), "Hola, quiero información");
  assert.equal(parseAudioTranscript({ transcript: "Sí" }), "Sí");
  assert.equal(parseAudioTranscript({ intelligible: false, transcript: "ruido" }), null);
  assert.equal(parseAudioTranscript({ intelligible: true, transcript: "" }), null);
});

test("detecta cuando el cliente pide el video del producto", () => {
  assert.equal(requestedProductVideo("¿Tienes video del perrito?"), true);
  assert.equal(requestedProductVideo("¿Cómo funciona?"), true);
  assert.equal(requestedProductVideo("quiero verlo en acción"), true);
  assert.equal(requestedProductVideo("¿Cuánto cuesta?"), false);
  assert.equal(requestedProductVideo("quiero comprar el del video"), false);
  assert.equal(requestedProductColors("Tienes colores"), true);
  assert.equal(asksToResend("mándame la foto otra vez"), true);
  assert.equal(asksToResend("no me cargó el video"), true);
  assert.equal(asksToResend("Tienes colores"), false);
  assert.equal(asksToResend("muéstrame la foto"), false);
  assert.equal(requestedProductColors("¿En qué color viene?"), true);
  assert.equal(requestedProductColors("¿Cuánto cuesta?"), false);
  assert.equal(requestedProductColors("lo quiero en rosado, qué colores hay"), false);
});

test("acepta video MP4 seguro y rechaza otros formatos", () => {
  const entry = { title: "Perrito Robot", content: "Ficha", category: "PRODUCTO", status: "APPROVED" };
  assert.equal(parseKnowledgeInput({ ...entry, videoUrl: "/products/perrito-robot.mp4" })?.videoUrl, "/products/perrito-robot.mp4");
  assert.equal(parseKnowledgeInput({ ...entry, videoUrl: "https://cdn.example.com/v.mp4" })?.videoUrl, "https://cdn.example.com/v.mp4");
  assert.equal(parseKnowledgeInput({ ...entry, videoUrl: "/products/video.exe" }), null);
  assert.equal(parseKnowledgeInput({ ...entry, videoUrl: "/products/../x.mp4" }), null);
  assert.equal(parseKnowledgeInput({ ...entry, videoUrl: "http://inseguro.example/v.mp4" }), null);
  assert.equal(parseKnowledgeInput(entry)?.videoUrl, null);
});

test("reconoce cuando el cliente dice que lo quiere", () => {
  assert.equal(wantsToBuy("Sí, lo quiero"), true);
  assert.equal(wantsToBuy("si quiero"), true);
  assert.equal(wantsToBuy("quiero uno"), true);
  assert.equal(wantsToBuy("sí quiero verlo"), false);
  assert.equal(wantsToBuy("quiero saber el precio"), false);
  assert.equal(requestedProductAsset("sí quiero verla", "¿Te gustaría verla?"), true);
});

test("seguimiento automático: pasos, ventana de 24 h, nombre corto y horario", () => {
  const { dueFollowupStep, shortProductName, isQuietHourLima } = loadPureTypeScript("../src/lib/followup-steps.ts");
  assert.equal(dueFollowupStep(5, 0), null);
  assert.equal(dueFollowupStep(11, 0).step, 1);
  assert.equal(dueFollowupStep(11, 1), null);
  assert.equal(dueFollowupStep(65, 1).step, 2);
  // Si se atrasaron varios pasos (horario de descanso), solo sale el más reciente.
  assert.equal(dueFollowupStep(400, 1).step, 4);
  assert.equal(dueFollowupStep(700, 4).step, 5);
  assert.equal(dueFollowupStep(1000, 5), null);
  // Pasado el día ya no se mandan mensajes libres: corresponde el tipo 2 (plantillas).
  assert.equal(dueFollowupStep(1450, 5).stage, 2);
  assert.equal(dueFollowupStep(2200, 6).step, 7);
  assert.equal(dueFollowupStep(2900, 7).step, 8);
  assert.equal(dueFollowupStep(3000, 8), null);
  assert.equal(shortProductName("🤩¡PERRO ROBOT 8 RUEDAS! GIRA 360°, BAILA"), "el perro robot 8 ruedas");
  assert.equal(shortProductName(null), "nuestros productos");
  assert.equal(isQuietHourLima(new Date("2026-12-11T03:00:00Z")), true);  // 10 p. m. Lima
  assert.equal(isQuietHourLima(new Date("2026-12-11T15:00:00Z")), false); // 10 a. m. Lima
  assert.equal(isQuietHourLima(new Date("2026-12-11T12:30:00Z")), true);  // 7:30 a. m. Lima
});

test("imágenes de seguimiento: una por línea, solo imágenes válidas", () => {
  const base = { title: "Perro", content: "Ficha", category: "PRODUCTO", status: "APPROVED" };
  assert.deepEqual(parseKnowledgeInput({ ...base, followupImages: "/products/a.jpg\n\n /products/b.png " }).followupImages, ["/products/a.jpg", "/products/b.png"]);
  assert.equal(parseKnowledgeInput({ ...base, followupImages: ["/products/video.mp4"] }), null);
  assert.deepEqual(parseKnowledgeInput(base).followupImages, []);
});

test("promociones de seguimiento: plantillas a las 24, 36 y 48 h", () => {
  const { dueFollowupStep, promoText } = loadPureTypeScript("../src/lib/followup-steps.ts");
  assert.equal(dueFollowupStep(1450, 5).template, "seguimiento_promo_24h");
  assert.equal(dueFollowupStep(2200, 6).template, "seguimiento_promo_36h");
  assert.equal(dueFollowupStep(2900, 7).template, "seguimiento_promo_48h");
  assert.match(promoText("seguimiento_promo_24h", "el perro robot 8 ruedas"), /te interesó el perro robot 8 ruedas 💛 Tenemos un \*5 % de descuento\*/);
  assert.match(promoText("seguimiento_promo_48h", "el perro robot 8 ruedas"), /10 % de descuento\* en el perro robot/);
});

test("solo envíos gratis: ventana de anuncio, 24 h y 1.000 mensajes del mes", () => {
  const { decideFreeSend } = loadPureTypeScript("../src/lib/whatsapp-pricing.ts");
  const now = new Date("2026-12-11T15:00:00Z");
  const hoursAgo = (h) => new Date(now.getTime() - h * 3600_000);
  const base = { now, entrySource: "UNKNOWN", referralAt: null, freeEntryExpiresAt: null, lastInboundAt: hoursAgo(1), freeServiceUsed: 10 };
  assert.equal(decideFreeSend({ ...base, kind: "service" }).free, true);
  assert.equal(decideFreeSend({ ...base, kind: "service", freeServiceUsed: 990 }).free, false);
  assert.equal(decideFreeSend({ ...base, kind: "service", lastInboundAt: hoursAgo(25) }).free, false);
  assert.equal(decideFreeSend({ ...base, kind: "template" }).free, false);
  // Cliente de anuncio con ventana activa: todo gratis, incluso plantillas y sin cupo mensual.
  const ad = { ...base, entrySource: "META_AD", referralAt: hoursAgo(30), freeEntryExpiresAt: new Date(now.getTime() + 4 * 86400_000), freeServiceUsed: 5000 };
  assert.equal(decideFreeSend({ ...ad, kind: "template", lastInboundAt: hoursAgo(30) }).free, true);
  assert.equal(decideFreeSend({ ...ad, kind: "service" }).free, true);
  // Recién llegado del anuncio (aún sin ventana confirmada): la primera respuesta es gratis.
  assert.equal(decideFreeSend({ ...base, kind: "service", entrySource: "META_AD", referralAt: hoursAgo(0.1), freeServiceUsed: 5000 }).free, true);
  // Ventana de anuncio vencida: la plantilla se cobra.
  assert.equal(decideFreeSend({ ...ad, kind: "template", freeEntryExpiresAt: hoursAgo(1) }).free, false);
});
