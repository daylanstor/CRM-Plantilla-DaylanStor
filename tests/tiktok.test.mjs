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
const r = load("../src/lib/tiktok-rules.ts");
const group = (extra) => ({ promotion_type: r.WHATSAPP_PROMOTION, messaging_app_type: "WHATSAPP", ...extra });
const base = { advertiserId: "1", campaignId: "2", name: "prueba", requestId: "3", dailyBudget: 20, phone: "" };
const template = { campaignId: "9", campaignName: "pestañas etiketa", identities: [], cta: null,
  adgroup: group({ phone_info: { phone_region_code: "PE", phone_region_calling_code: "+51", phone_number: "900000001" }, message_event_set_id: "77", targeting_spec: { location_ids: ["3932488"], gender: null, languages: [] } }) };

test("tiktok: valores por defecto y validaciones", () => {
  const d = r.parseDefaults({});
  assert.equal(d.value.dailyBudget, 20);
  assert.equal(d.value.message, "Envíos a Todo Lima y Provincia.");
  assert.equal(r.parseDefaults({ dailyBudget: 0 }).ok, false);
  assert.equal(r.parseDefaults({ message: "a".repeat(101) }).ok, false);
  assert.equal(r.parseDefaults({ phone: "123" }).ok, false);
  assert.equal(r.parseDefaults({ phone: "+51 900 000 001" }).value.phone, "900000001");
  assert.equal(r.parseNewCampaign({ name: "😍 pestañas" }, d.value).value.name, "pestañas");
  assert.equal(r.parseNewCampaign({ name: "😍" }, d.value).ok, false);
});

test("tiktok: la foto debe ser 750 × 421 y pesar menos de 2 MB", () => {
  const png = (w, h) => { const b = new Uint8Array(30); b.set([0x89, 0x50, 0x4e, 0x47]); b[18] = w >> 8; b[19] = w & 255; b[22] = h >> 8; b[23] = h & 255; return b; };
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 17, 8, 421 >> 8, 421 & 255, 750 >> 8, 750 & 255, 3, 0, 0]);
  assert.equal(r.checkCard(png(750, 421)), null);
  assert.equal(r.checkCard(jpg), null);
  assert.match(r.checkCard(png(800, 800)), /750/);
  assert.match(r.checkCard(new Uint8Array(10)), /JPG o PNG/);
  assert.match(r.checkCard(new Uint8Array(2 * 1024 * 1024 + 1)), /2 MB/);
});

test("tiktok: elige la campaña modelo por nombre o la más reciente de WhatsApp", () => {
  const list = [group({ campaign_name: "otra", create_time: "2026-12-01" }), group({ campaign_name: "Pestañas Etiketa", create_time: "2026-01-01" }), { campaign_name: "web", promotion_type: "WEBSITE", create_time: "2027-01-01" }];
  assert.equal(r.pickTemplate(list, "pestanas etiketa").campaign_name, "Pestañas Etiketa");
  assert.equal(r.pickTemplate(list, "no existe").campaign_name, "otra");
  assert.equal(r.pickTemplate([list[2]], "x"), null);
});

test("tiktok: todo nace apagado y copia el modelo", () => {
  const g = r.adgroupBody(base, template, new Date("2026-12-26T21:00:00Z"));
  assert.equal(r.campaignBody("1", "x", "3").operation_status, "DISABLE");
  assert.equal(g.operation_status, "DISABLE");
  assert.equal(g.phone_info.phone_number, "900000001");
  assert.equal(g.message_event_set_id, "77");
  assert.deepEqual(g.targeting_spec, { location_ids: ["3932488"] });
  assert.equal(g.schedule_start_time, "2026-12-26 21:00:00");
  assert.equal(g.comment_disabled, false);
  assert.equal(g.share_disabled, true);
  // Con otro WhatsApp no se reutiliza el conjunto de eventos del modelo.
  assert.equal("message_event_set_id" in r.adgroupBody({ ...base, phone: "900000002" }, template, new Date()), false);
  assert.throws(() => r.adgroupBody(base, null, new Date()), /WhatsApp/);
  assert.deepEqual(r.adgroupBody({ ...base, phone: "900000002" }, null, new Date()).targeting_spec.location_ids, [r.PERU_LOCATION_ID]);
});

test("tiktok: un anuncio con todos los videos, la foto y el botón", () => {
  const videos = [{ videoId: "a", coverId: "ca", name: "1.mp4" }, { videoId: "b", coverId: "cb", name: "2.mp4" }];
  const ad = r.adBody({ advertiserId: "1", adgroupId: "2", name: "x", message: "hola", cardId: "c", identity: { type: "BC_AUTH_TT", id: "i", bcId: "bc" }, videos });
  assert.equal(ad.operation_status, "DISABLE");
  assert.equal(ad.creative_list.length, 2);
  assert.equal(ad.creative_list[0].creative_info.identity_authorized_bc_id, "bc");
  assert.deepEqual(ad.interactive_add_on_list, [{ card_id: "c" }]);
  assert.deepEqual(ad.call_to_action_list, [{ call_to_action: "SHOP_NOW" }]);
  assert.equal(ad.ad_configuration.dark_post_status, "ON");
  const custom = r.adBody({ advertiserId: "1", adgroupId: "2", name: "x", message: "hola", cardId: "c", identity: { type: "CUSTOMIZED_USER", id: "i" }, videos });
  assert.equal(custom.ad_configuration.identity_id, "i");
  assert.equal("identity_id" in custom.creative_list[0].creative_info, false);
});

test("tiktok: cuenta que publica los videos nuevos", () => {
  const code = { type: "AUTH_CODE", id: "x" }, own = { type: "TT_USER", id: "y" };
  assert.deepEqual(r.pickIdentity([code, own], []), own);
  assert.equal(r.pickIdentity([code], [{ identity_type: "TT_USER", identity_id: "z", can_push_video: true }]).id, "z");
  assert.equal(r.pickIdentity([own], [{ identity_type: "TT_USER", identity_id: "y", can_push_video: false }, { identity_type: "CUSTOMIZED_USER", identity_id: "c" }]).id, "c");
  assert.equal(r.pickIdentity([code], []), null);
});

test("tiktok: videos ya publicados en tu cuenta (Spark) en el anuncio", () => {
  const me = { type: "TT_USER", id: "abc" };
  const ad = (identity, videos) => r.adBody({ advertiserId: "1", adgroupId: "2", name: "x", message: "m", cardId: "c", identity, videos });
  const post = { itemId: "7400000000000000001", identityId: "abc", name: "mi video" };
  const up = { videoId: "v1", coverId: "c1", name: "subido.mp4" };
  const onlyPosts = ad(me, [post]);
  assert.equal(onlyPosts.creative_list[0].creative_info.tiktok_item_id, post.itemId);
  assert.equal(onlyPosts.creative_list[0].creative_info.identity_id, "abc");
  assert.equal(onlyPosts.creative_list[0].creative_info.video_info, undefined);
  assert.equal(onlyPosts.ad_configuration, undefined);
  const mixed = ad(me, [post, up]);
  assert.equal(mixed.creative_list[1].creative_info.video_info.video_id, "v1");
  assert.deepEqual(mixed.ad_configuration, { dark_post_status: "ON" });
  assert.throws(() => ad({ type: "CUSTOMIZED_USER", id: "z" }, [post]), /vincula tu cuenta/i);
  assert.throws(() => ad(me, [{ ...post, identityId: "otra" }]), /otra cuenta/);
  assert.equal(ad({ type: "CUSTOMIZED_USER", id: "z" }, [up]).ad_configuration.identity_type, "CUSTOMIZED_USER");
});

test("tiktok: lista de videos de la cuenta", () => {
  const list = r.toPosts([
    { item_id: "7400000000000000001", text: "  Pestañas   magnéticas ", video_info: { poster_url: "https://p16.tiktokcdn.com/a.jpg", duration: 15.4, preview_url: "https://v.tiktokcdn.com/a.mp4" } },
    { item_id: "x", text: "malo" },
    { item_id: "7400000000000000002", video_info: { poster_url: "javascript:alert(1)" } },
  ]);
  assert.equal(list.length, 2);
  assert.deepEqual(list[0], { itemId: "7400000000000000001", text: "Pestañas magnéticas", thumb: "https://p16.tiktokcdn.com/a.jpg", seconds: 15, preview: "https://v.tiktokcdn.com/a.mp4" });
  assert.equal(list[1].thumb, null);
  assert.deepEqual(r.toPosts(null), []);
});

test("tiktok: conectar desde el CRM (app, enlace y cuenta)", () => {
  assert.equal(r.parseApp({ appId: " 7400 0000 0000 ", secret: "abcdefABCDEF1234567890" }).appId, "740000000000");
  assert.equal(r.parseApp({ appId: "abc", secret: "abcdefABCDEF1234567890" }).ok, false);
  assert.equal(r.parseApp({ appId: "740000000000", secret: "corto" }).ok, false);
  const url = new URL(r.authUrl("123456789", "st", "https://crm.test/api/tiktok/callback"));
  assert.equal(url.origin + url.pathname, "https://business-api.tiktok.com/portal/auth");
  assert.equal(url.searchParams.get("app_id"), "123456789");
  assert.equal(url.searchParams.get("redirect_uri"), "https://crm.test/api/tiktok/callback");
  assert.equal(r.pickAdvertiser(["111111", "7588349968315072529"], null, "7588349968315072529"), "7588349968315072529");
  assert.equal(r.pickAdvertiser(["111111", "222222"], "222222", "999999"), "222222");
  assert.equal(r.pickAdvertiser(["111111"], "999999", null), "111111");
  assert.equal(r.pickAdvertiser([], null, null), null);
});
