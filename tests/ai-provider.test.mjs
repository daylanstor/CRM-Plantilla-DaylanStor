import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

const source = readFileSync(new URL("../src/lib/ai-provider.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
const module = { exports: {} };
new Function("module", "exports", "process", outputText)(module, module.exports, process);
const { aiProvider, providerModel, audioFormat, toOpenRouterContent, fromOpenRouterPayload } = module.exports;

function withEnv(vars, fn) {
  const saved = {};
  for (const key of Object.keys(vars)) { saved[key] = process.env[key]; if (vars[key] === undefined) delete process.env[key]; else process.env[key] = vars[key]; }
  try { return fn(); } finally { for (const key of Object.keys(saved)) { if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key]; } }
}

test("elige Google si hay clave de Google y OpenRouter si solo hay esa", () => {
  withEnv({ AI_PROVIDER: undefined, GOOGLE_AI_API_KEY: "g", OPENROUTER_API_KEY: "o" }, () => assert.equal(aiProvider(), "google"));
  withEnv({ AI_PROVIDER: undefined, GOOGLE_AI_API_KEY: undefined, OPENROUTER_API_KEY: "o" }, () => assert.equal(aiProvider(), "openrouter"));
  withEnv({ AI_PROVIDER: undefined, GOOGLE_AI_API_KEY: undefined, OPENROUTER_API_KEY: undefined }, () => assert.equal(aiProvider(), null));
  withEnv({ AI_PROVIDER: "openrouter", GOOGLE_AI_API_KEY: "g", OPENROUTER_API_KEY: "o" }, () => assert.equal(aiProvider(), "openrouter"));
});

test("el mismo nombre de modelo sirve para los dos proveedores", () => {
  assert.equal(providerModel("openrouter", "gemini-3.5-flash-lite"), "google/gemini-3.5-flash-lite");
  assert.equal(providerModel("openrouter", "google/gemini-3.5-flash-lite"), "google/gemini-3.5-flash-lite");
  assert.equal(providerModel("google", "google/gemini-3.5-flash-lite"), "gemini-3.5-flash-lite");
  assert.equal(providerModel("google", "gemini-3.5-flash-lite"), "gemini-3.5-flash-lite");
});

test("convierte texto, imagen y nota de voz al formato de OpenRouter", () => {
  const content = toOpenRouterContent([
    { text: "hola" },
    { inlineData: { mimeType: "image/jpeg", data: "AAA" } },
    { inlineData: { mimeType: "audio/ogg", data: "BBB" } },
  ]);
  assert.deepEqual(content[0], { type: "text", text: "hola" });
  assert.deepEqual(content[1], { type: "image_url", image_url: { url: "data:image/jpeg;base64,AAA" } });
  assert.deepEqual(content[2], { type: "input_audio", input_audio: { data: "BBB", format: "ogg" } });
  assert.equal(audioFormat("audio/mpeg"), "mp3");
});

test("la respuesta de OpenRouter queda con la forma de Gemini", () => {
  const payload = fromOpenRouterPayload({ choices: [{ message: { content: '{"messages":["Hola"]}' }, finish_reason: "stop" }], usage: { prompt_tokens: 12, completion_tokens: 5 } });
  assert.equal(payload.candidates[0].content.parts[0].text, '{"messages":["Hola"]}');
  assert.equal(payload.usageMetadata.promptTokenCount, 12);
  assert.equal(payload.usageMetadata.candidatesTokenCount, 5);
  assert.equal(payload.error, undefined);
  assert.equal(fromOpenRouterPayload({ error: { message: "sin saldo", code: 402 } }).error.message, "sin saldo");
});
