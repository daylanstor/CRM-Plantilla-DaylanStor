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
const r = load("../src/lib/meta-campaign-rules.ts");

test("marketero: 1-1-4 y el resto a otra campaña", () => {
  assert.deepEqual(r.splitIntoCampaigns([1, 2, 3, 4]).map((g) => g.length), [4]);
  assert.deepEqual(r.splitIntoCampaigns([1, 2, 3, 4, 5, 6]).map((g) => g.length), [4, 2]);
  assert.deepEqual(r.splitIntoCampaigns([1, 2, 3, 4, 5, 6, 7, 8, 9]).map((g) => g.length), [4, 4, 1]);
  assert.deepEqual(r.splitIntoCampaigns([]), []);
  assert.equal(r.groupName("javon toshelli", 0, 1), "javon toshelli");
  assert.equal(r.groupName("javon toshelli", 1, 2), "javon toshelli 2");
});

test("marketero: ubicaciones como la campaña que funciona (FB + IG, sin Explorar)", () => {
  const p = r.marketeroPlacements();
  assert.deepEqual(p.publisher_platforms, ["facebook", "instagram"]);
  assert.deepEqual(p.instagram_positions, ["stream", "story", "reels", "profile_feed"]);
  assert.deepEqual(p.device_platforms, ["mobile"]);
  assert.ok(!JSON.stringify(p).includes("explore"));
  const t = r.marketeroTargeting({ ageMin: 18, ageMax: 65, gender: "ALL", locations: [{ key: "PE", type: "country", name: "Perú" }] });
  assert.equal(t.targeting_automation.advantage_audience, 1);
  assert.deepEqual(t.geo_locations, { countries: ["PE"], location_types: ["home", "recent"] });
});

test("marketero: mensajes de WhatsApp", () => {
  const m = r.parseMessages({ welcome: "", prefill: "quiero mas informacion acerca del jabón Teoshellí" }, "x");
  assert.equal(m.welcome, "¡Hola! ¿Cómo podemos ayudarte?");
  assert.equal(m.prefill, "quiero mas informacion acerca del jabón Teoshellí");
  assert.equal(r.parseMessages({}, "Jabón Teoshellí").prefill, "Hola, quiero más información de Jabón Teoshellí");
  assert.ok(r.parseMessages({ prefill: "x".repeat(200) }, "y").prefill.length <= 80);
  const spec = r.welcomeMessageSpec("Hola", "Quiero info");
  assert.equal(spec.text_format.message.autofill_message.content, "Quiero info");
  assert.equal(spec.text_format.customer_action_type, "autofill_message");
});

test("marketero: enlaces de Drive", () => {
  assert.deepEqual(r.parseDriveLink("https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view?usp=sharing"), { kind: "file", id: "1AbCdEfGhIjKlMnOp" });
  assert.deepEqual(r.parseDriveLink("https://drive.google.com/open?id=1AbCdEfGhIjKlMnOp"), { kind: "file", id: "1AbCdEfGhIjKlMnOp" });
  assert.deepEqual(r.parseDriveLink("https://drive.google.com/drive/folders/1FoLdErIdXyZ123?usp=drive_link"), { kind: "folder", id: "1FoLdErIdXyZ123" });
  assert.equal(r.parseDriveLink("https://evil.com/file/d/1AbCdEfGhIjKlMnOp"), null);
  const html = '<a href="https://drive.google.com/file/d/1VideoOne1234/view?usp=drive_web"><div class="flip-entry-title">video 1.mp4</div></a>'
    + '<a href="https://drive.google.com/file/d/1PhotoTwo1234/view"><div class="flip-entry-title">foto.jpg</div></a>';
  assert.deepEqual(r.driveFolderVideos(html), [{ id: "1VideoOne1234", name: "video 1.mp4" }]);
});

test("marketero: variedad creativa de la tanda", () => {
  const A = ["0f0f0f0f0f0f0f0f", "00ff00ff00ff00ff"], B = ["f0f0f0f0f0f0f0f0", "ff00ff00ff00ff00"];
  const ok = r.batchVariety([{ name: "1", fingerprint: A, angle: "DEMO" }, { name: "2", fingerprint: B, angle: "TESTIMONIO" }]);
  assert.equal(ok.score, 100);
  const twin = r.batchVariety([{ name: "1", fingerprint: A, angle: "DEMO" }, { name: "2", fingerprint: A, angle: "DEMO" }]);
  assert.equal(twin.similar.length, 1);
  assert.equal(twin.repeatedAngles[0].angle, "DEMO");
  assert.ok(twin.score < 50);
  assert.ok(twin.needMore >= 1);
  assert.equal(r.parseAngles({ videos: [{ angle: "xx" }, { angle: "antes_despues", hook: "h" }] }, 3)[1].angle, "ANTES_DESPUES");
  assert.equal(r.parseAngles(null, 2).length, 2);
});

test("redactor: el pedido lleva los datos reales y los 3 ángulos; la respuesta se limpia", () => {
  const prompt = r.adVariantsPrompt({ product: { title: "Jabón", content: "1 jabón S/ 89" }, guides: [{ title: "Estrategia", content: "vender por dolor" }], notes: "", avoid: ["texto viejo"], angles: r.DEFAULT_AD_ANGLES });
  assert.match(prompt, /1 jabón S\/ 89/);
  assert.match(prompt, /vender por dolor/);
  assert.match(prompt, /NO inventes precios/);
  assert.match(prompt, /3\) Deseo/);
  const out = r.parseAdVariants({ variants: [
    { angle: "Dolor", headline: "x".repeat(90), primaryText: "¿Manchas que no se van? Escríbenos por WhatsApp 💛", prefill: "" },
    { angle: "corto", headline: "h", primaryText: "muy corto" },
  ] }, "Jabón Teosheli");
  assert.equal(out.length, 1);
  assert.equal(out[0].headline.length, 60);
  assert.equal(out[0].prefill, "Hola, quiero más información de Jabón Teosheli");
  assert.deepEqual(r.parseAdVariants(null, "x"), []);
  const text = "¿Piel opaca? Escríbenos por WhatsApp y te contamos 💛";
  assert.equal(r.parseAdVariants([{ angle: "A", headline: "t", primaryText: text }], "x").length, 1);
  assert.equal(r.parseAdVariants({ versiones: [{ titulo: "t", texto: text }] }, "x")[0].headline, "t");
});

test("whatsapp: clientes con @usuario (sin número) se reciben y se les responde por su ID", () => {
  const { recipientOf, inboundSender, inboundName, isWhatsappUserId } = load("../src/lib/wa-recipient.ts");
  assert.deepEqual(recipientOf("51986348154"), { to: "+51986348154" });
  assert.deepEqual(recipientOf("+51986348154"), { to: "+51986348154" });
  assert.deepEqual(recipientOf("PE.1168643452738928"), { recipient: "PE.1168643452738928" });
  assert.equal(isWhatsappUserId("US.ENT.abc123"), true);
  assert.equal(inboundSender({ from: "+51986348154", fromUserId: "PE.1" }), "+51986348154");
  assert.equal(inboundSender({ fromUserId: "PE.1168643452738928" }), "PE.1168643452738928");
  assert.equal(inboundSender({ fromUserId: "hola" }), null);
  assert.equal(inboundName({ name: "Ostin", username: "Ostin.dg" }), "Ostin (@Ostin.dg)");
  assert.equal(inboundName({ username: "@greciatina190" }), "@greciatina190");
  assert.equal(inboundName(undefined), undefined);
});

test("asistente: herramientas, propuestas y ediciones de ficha", () => {
  const m = load("../src/lib/asistente-rules.ts");
  const step = m.parseAgentStep({ decir: "", herramienta: { nombre: "ver_pedidos", args: { estado: "hoy" } } });
  assert.equal(step.call?.name, "ver_pedidos");
  assert.equal(m.parseAgentStep({ decir: "hola", herramienta: { nombre: "borrar_todo", args: {} } }).call, null);
  assert.equal(m.isWriteTool("agregar_a_ficha"), true);
  assert.equal(m.isWriteTool("leer_chat"), false);
  const id = "8e2a8354-1111-2222-3333-444455556666";
  assert.equal(m.describeProposal("agregar_a_ficha", { id: "x", texto: "hola" }), null);
  const add = m.describeProposal("agregar_a_ficha", { id, texto: "Nueva regla" }, "Jabón");
  assert.equal(m.applyEntryEdit("Línea 1\n", add), "Línea 1\n\nNueva regla");
  const rep = m.describeProposal("reemplazar_en_ficha", { id, buscar: "S/ 9", reemplazar: "S/ 10" }, "Jabón");
  assert.equal(m.applyEntryEdit("Envío S/ 9 en Lima", rep), "Envío S/ 10 en Lima");
  assert.equal(m.applyEntryEdit("S/ 9 y S/ 9", rep), null);
  assert.equal(m.applyEntryEdit("nada", rep), null);
  assert.equal(m.describeProposal("cambiar_modo_chat", { conversationId: id, modo: "ai" })?.args.modo, "AI");
  assert.equal(m.maskPhones("llamar al +51 986 348 154"), "llamar al ***154");
});

test("asistente: revisión nocturna valida hallazgos y evita repetidos", () => {
  const m = load("../src/lib/asistente-rules.ts");
  const id = "482b5dae-1111-2222-3333-444455556666";
  const data = { hallazgos: [
    { problema: "Preguntó si tenía más dudas tras el pedido", ejemplo: "¿Tienes alguna otra duda?", fichaId: id, regla: "Después del voucher no hagas preguntas de relleno." },
    { problema: "Ficha inventada", fichaId: "otro", regla: "Regla larga cualquiera para probar" },
    { problema: "Prometió", fichaId: id, regla: "Di que garantizamos la entrega siempre" },
  ] };
  const out = m.parseReview(data, [id]);
  assert.equal(out.length, 1);
  assert.equal(out[0].entryId, id);
  assert.equal(m.similarRule("Después del voucher no hagas preguntas de relleno", "Tras el voucher no hagas preguntas de relleno nunca"), true);
  assert.equal(m.similarRule("Explica el adelanto de 30 soles", "No repitas el saludo"), false);
  assert.match(m.reviewPrompt({ transcript: "CLIENTE: hola", product: "Jabón", guides: [{ id, title: "Estrategia", content: "x" }] }), /\[482b5dae/);
});

test("números de WhatsApp: elige la línea del chat y valida lo que se agrega", () => {
  const w = load("../src/lib/wa-lines-rules.ts");
  const lines = [{ phone: "51925392227", apiKey: "A", main: true }, { phone: "51911111111", apiKey: "B" }, { phone: "51922222222", apiKey: "B" }];
  assert.equal(w.pickLine(lines, "+51 911 111 111").phone, "51911111111");
  assert.equal(w.pickLine(lines, null).phone, "51925392227");
  assert.equal(w.pickLine(lines, "51999999999").phone, "51925392227");
  assert.equal(w.pickLine([], "1"), null);
  assert.deepEqual(w.lineTryOrder(lines, "51922222222").map((l) => l.phone), ["51922222222", "51925392227"]);
  const choices = w.toNumberChoices({ items: [{ phoneNumber: "+51 911 111 111", verifiedName: "Juguetes", status: "CONNECTED", qualityRating: "GREEN", wabaId: "W1" }, { phoneNumber: "" }] });
  assert.deepEqual(choices, [{ phone: "51911111111", name: "Juguetes", status: "CONNECTED", quality: "GREEN", wabaId: "W1" }]);
  assert.deepEqual(w.toNumberChoices(null), []);
  assert.equal(w.lineTag("Jabón", "51925392227"), "Jabón · …2227");
  assert.equal(w.validateNewLines({ apiKey: "corta", label: "x", phones: ["51911111111"] }), "Pega la API key completa de esa cuenta de YCloud.");
  assert.equal(w.validateNewLines({ apiKey: "a".repeat(32), label: "", phones: ["51911111111"] }), "Ponle un nombre corto a la línea (por ejemplo: Juguetes).");
  assert.equal(w.validateNewLines({ apiKey: "a".repeat(32), label: "Juguetes", phones: [] }), "Elige al menos un número.");
  assert.equal(w.validateNewLines({ apiKey: "a".repeat(32), label: "Juguetes", phones: ["51911111111"] }), null);
  assert.ok(w.LINE_WEBHOOK_EVENTS.includes("whatsapp.inbound_message.received"));
});
