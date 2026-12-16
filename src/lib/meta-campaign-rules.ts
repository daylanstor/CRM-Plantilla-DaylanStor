// Reglas puras de "Subir campaña" (anuncios de Meta que abren WhatsApp). Sin acceso a red ni base de datos.

export const CAMPAIGN_LIMITS = { minDaily: 3, maxDaily: 500, maxDays: 90, minAge: 18, maxAge: 65, maxText: 1500, maxTitle: 60, maxVideoMb: 200, maxImageMb: 8 };
export type Gender = "ALL" | "MALE" | "FEMALE";
export type Location = { key: string; name: string; type: "country" | "region" | "city" };
export type CampaignInput = {
  name: string; dailyBudget: number; days: number | null; ageMin: number; ageMax: number; gender: Gender;
  locations: Location[]; primaryText: string; headline: string; mediaKind: "VIDEO" | "IMAGE";
};

const clean = (value: unknown, max: number) => String(value ?? "").replace(/\s+$/g, "").slice(0, max);

/** Valida el formulario. Devuelve los datos limpios o la lista de problemas en español. */
export function parseCampaign(raw: Record<string, unknown>): { ok: true; value: CampaignInput } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const name = clean(raw.name, 120).trim();
  if (!name) errors.push("Ponle un nombre a la campaña.");
  const dailyBudget = Math.round(Number(raw.dailyBudget) * 100) / 100;
  if (!Number.isFinite(dailyBudget) || dailyBudget < CAMPAIGN_LIMITS.minDaily || dailyBudget > CAMPAIGN_LIMITS.maxDaily)
    errors.push(`El presupuesto diario va de ${CAMPAIGN_LIMITS.minDaily} a ${CAMPAIGN_LIMITS.maxDaily}.`);
  const daysRaw = raw.days === "" || raw.days == null ? null : Math.round(Number(raw.days));
  const days = daysRaw === null || daysRaw === 0 ? null : daysRaw;
  if (days !== null && (!Number.isFinite(days) || days < 1 || days > CAMPAIGN_LIMITS.maxDays)) errors.push(`La duración va de 1 a ${CAMPAIGN_LIMITS.maxDays} días (vacío = sin fecha de fin).`);
  const ageMin = Math.round(Number(raw.ageMin ?? 18)), ageMax = Math.round(Number(raw.ageMax ?? 65));
  if (!(ageMin >= CAMPAIGN_LIMITS.minAge && ageMax <= CAMPAIGN_LIMITS.maxAge && ageMin <= ageMax)) errors.push("Edad entre 18 y 65, y la mínima no puede ser mayor que la máxima.");
  const gender: Gender = raw.gender === "MALE" || raw.gender === "FEMALE" ? raw.gender : "ALL";
  let locations: Location[] = [];
  try { locations = (Array.isArray(raw.locations) ? raw.locations : JSON.parse(String(raw.locations || "[]"))) as Location[]; } catch { errors.push("Ubicaciones no válidas."); }
  locations = locations.filter((l) => l && typeof l.key === "string" && ["country", "region", "city"].includes(l.type)).slice(0, 25);
  if (!locations.length) locations = [{ key: "PE", name: "Todo Perú", type: "country" }];
  const primaryText = clean(raw.primaryText, CAMPAIGN_LIMITS.maxText).trim();
  if (!primaryText) errors.push("Escribe el texto del anuncio.");
  const headline = clean(raw.headline, CAMPAIGN_LIMITS.maxTitle).trim();
  const mediaKind = raw.mediaKind === "IMAGE" ? "IMAGE" : "VIDEO";
  return errors.length ? { ok: false, errors } : { ok: true, value: { name, dailyBudget, days, ageMin, ageMax, gender, locations, primaryText, headline, mediaKind } };
}

/** Público para Meta (targeting). Respeta la edad, el sexo y los lugares elegidos. */
export function targetingSpec(input: Pick<CampaignInput, "ageMin" | "ageMax" | "gender" | "locations">) {
  const geo: Record<string, unknown> = {};
  const countries = input.locations.filter((l) => l.type === "country").map((l) => l.key);
  const regions = input.locations.filter((l) => l.type === "region").map((l) => ({ key: l.key }));
  const cities = input.locations.filter((l) => l.type === "city").map((l) => ({ key: l.key }));
  if (countries.length) geo.countries = countries;
  if (regions.length) geo.regions = regions;
  if (cities.length) geo.cities = cities;
  return {
    geo_locations: geo, age_min: input.ageMin, age_max: input.ageMax,
    ...(input.gender === "MALE" ? { genders: [1] } : input.gender === "FEMALE" ? { genders: [2] } : {}),
    targeting_automation: { advantage_audience: 0 },
  };
}

/** Meta pide el presupuesto en la unidad mínima de la moneda (céntimos). */
export const toMinorUnits = (amount: number) => Math.round(amount * 100);

/** Gasto máximo esperado: diario × días (o 30 días si no tiene fin, como referencia). */
export function spendEstimate(dailyBudget: number, days: number | null) {
  return { total: Math.round(dailyBudget * (days ?? 30) * 100) / 100, basis: days ? `${days} días` : "30 días (sin fecha de fin, sigue hasta que la pauses)" };
}

/** Convierte un error de la Graph API en un mensaje útil. */
export function metaErrorText(payload: any, status: number) {
  const e = payload?.error ?? {};
  const code = String(e.code ?? "");
  const hint = code === "190" ? " El token venció o no es válido."
    : code === "200" || code === "10" || code === "294" ? " Al token le falta el permiso ads_management o acceso a la cuenta/página."
    : code === "100" && /page/i.test(String(e.message)) ? " Revisa META_PAGE_ID y que la página tenga tu WhatsApp conectado." : "";
  const user = e.error_user_msg || e.error_user_title || e.message || `HTTP ${status}`;
  return `${String(user).slice(0, 300)}${hint}`;
}
