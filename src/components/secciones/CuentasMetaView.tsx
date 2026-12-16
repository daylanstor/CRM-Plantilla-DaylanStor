"use client";
import { useState } from "react";
import AppSidebar from "@/components/AppSidebar";
import { Help, Hero, Kpi, useJson } from "@/components/secciones/kit";
import type { AdResult } from "@/lib/meta-campaign-rules";

// Cuentas publicitarias: varias cuentas propias separadas por nicho y portafolios de alumnos para supervisar.
type Account = { id: string; accountId: string; label: string; niche: string | null; pageId: string | null; pageName: string | null; owner: "MINE" | "STUDENT";
  studentName: string | null; mode: "MANAGE" | "READ"; isMain: boolean; active: boolean; currency: string | null; businessName: string | null; notes: string | null };
type Summary = { accountId: string; error: string | null; total: AdResult | null; campaigns: { id: string; name: string; status: string; dailyBudget: number | null; result: AdResult }[] };
type Data = { accounts: Account[]; summaries: Summary[]; period: string; business: { id: string; name: string } | null; tokenReady: boolean };
type Found = { accounts: { accountId: string; name: string; currency: string | null; status: number; businessName: string | null }[]; pages: { id: string; name: string }[] };
const EMPTY = { id: "", accountId: "", label: "", niche: "", pageId: "", pageName: "", owner: "MINE" as "MINE" | "STUDENT", studentName: "", mode: "MANAGE" as "MANAGE" | "READ", notes: "", active: true };

export default function CuentasMetaView() {
  const [period, setPeriod] = useState("7");
  const { data, error, reload } = useJson<Data>(`/api/meta-cuentas?periodo=${period}`);
  const [found, setFound] = useState<Found | null>(null);
  const [form, setForm] = useState({ ...EMPTY });
  const [filter, setFilter] = useState("ALL");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  const money = (n: number, c?: string | null) => `${!c || c === "PEN" ? "S/" : c === "USD" ? "US$" : c} ${n.toFixed(2)}`;
  const set = (patch: Partial<typeof EMPTY>) => setForm((f) => ({ ...f, ...patch }));
  const detect = async () => {
    setBusy(true); setNotice("");
    const res = await fetch("/api/meta-cuentas?detectar=1").then((r) => r.json()).catch(() => null);
    setBusy(false);
    if (res?.error || !res) { setNotice(res?.error || "No se pudo detectar."); return; }
    setFound(res);
  };
  const save = async () => {
    setBusy(true); setNotice("");
    const editing = !!form.id;
    const response = await fetch("/api/meta-cuentas", { method: editing ? "PUT" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) }).catch(() => null);
    const res = await response?.json().catch(() => null);
    setBusy(false);
    if (!response?.ok) { setNotice(res?.error || "No se pudo guardar."); return; }
    setNotice(`Listo: cuenta ${editing ? "actualizada" : `agregada${res?.name ? ` (${res.name})` : ""}`}.`);
    setForm({ ...EMPTY }); void reload();
  };
  const remove = async (a: Account) => {
    if (!window.confirm(`¿Quitar “${a.label}” del CRM? En Meta no se borra nada.`)) return;
    const response = await fetch(`/api/meta-cuentas?id=${a.id}`, { method: "DELETE" }).catch(() => null);
    const res = await response?.json().catch(() => null);
    setNotice(response?.ok ? "Listo: cuenta quitada del CRM." : res?.error || "No se pudo quitar.");
    void reload();
  };
  const edit = (a: Account) => {
    setForm({ id: a.id, accountId: a.accountId, label: a.label, niche: a.niche ?? "", pageId: a.pageId ?? "", pageName: a.pageName ?? "", owner: a.owner,
      studentName: a.studentName ?? "", mode: a.mode, notes: a.notes ?? "", active: a.active });
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const accounts = data?.accounts ?? [];
  const niches = [...new Set(accounts.map((a) => a.niche).filter(Boolean))] as string[];
  const shown = accounts.filter((a) => filter === "ALL" || (filter === "STUDENTS" ? a.owner === "STUDENT" : filter === "MINE" ? a.owner === "MINE" : a.niche === filter));
  const summary = (a: Account) => data?.summaries.find((s) => s.accountId === a.accountId);
  const totalSpend = shown.reduce((s, a) => s + (summary(a)?.total?.spend ?? 0), 0);
  const totalChats = shown.reduce((s, a) => s + (summary(a)?.total?.conversations ?? 0), 0);
  const known = new Set(accounts.map((a) => a.accountId));

  return <main className="app-shell"><AppSidebar /><section className="sx-page">
    <Hero kicker="🗂 META ADS" title="Cuentas publicitarias" text="Tus cuentas separadas por nicho y las de tus alumnos para supervisar, en un solo lugar.">
      <Kpi label="cuentas" value={data ? accounts.length : "…"} />
      <Kpi label="de alumnos" value={accounts.filter((a) => a.owner === "STUDENT").length} />
      <Kpi label={`gasto ${period === "hoy" ? "hoy" : `${period} días`}`} value={money(totalSpend)} />
      <Kpi label="chats" value={totalChats} />
    </Hero>
    <Help title="¿Cómo agrego la cuenta de un alumno?">
      <p><b>1. El alumno</b> entra a business.facebook.com → Configuración → <b>Cuentas publicitarias</b> → elige su cuenta → <b>Asignar socio</b> → “ID del portfolio comercial”{data?.business ? <> y escribe <b>{data.business.id}</b> (tu portafolio {data.business.name})</> : null}. Para supervisar basta el permiso <b>“Ver rendimiento”</b>; si quieres crearle campañas, <b>“Administrar campañas”</b>.</p>
      <p><b>2. Tú</b>, en tu portafolio → Usuarios del sistema → <b>CRM JocaVi Lector</b> → Asignar activos → Cuentas publicitarias → marca la cuenta del alumno.</p>
      <p><b>3.</b> Aquí pulsa “Detectar mis cuentas”, elige la del alumno, márcala como <b>De un alumno · Solo supervisar</b> y guárdala. Con “Solo supervisar” el CRM nunca crea ni cambia nada en su cuenta.</p>
      <p>Para tus propias cuentas nuevas (otros nichos): créalas en tu portafolio, asígnalas al mismo usuario del sistema con “Administrar campañas” y la página del nicho con “Anuncios”. Luego agrégalas aquí con su página.</p>
    </Help>
    {error && <p className="sx-error">{error}</p>}
    {notice && <p className={notice.startsWith("Listo") ? "sx-notice" : "sx-error"}>{notice}</p>}
    {data && !data.tokenReady && <p className="sx-error">Falta el token de Meta en EasyPanel.</p>}

    <div className="sx-grid">
      <section className="sx-card" style={{ gridColumn: "1/-1" }}>
        <h2>{form.id ? `Editar “${form.label}”` : "Agregar cuenta"}</h2>
        {!form.id && <div style={{ display: "flex", gap: 8, marginBottom: 10, flexWrap: "wrap" }}>
          <button className="sx-ghost" disabled={busy || !data?.tokenReady} onClick={() => void detect()}>🔎 Detectar mis cuentas</button>
          <small style={{ alignSelf: "center", color: "#64748b" }}>Muestra las cuentas y páginas a las que el CRM tiene acceso (propias y compartidas por alumnos).</small>
        </div>}
        {found && !form.id && <div className="sx-chips" style={{ marginBottom: 10 }}>
          {found.accounts.filter((a) => !known.has(a.accountId)).map((a) => <button key={a.accountId} onClick={() => set({ accountId: a.accountId, label: a.name })}>
            ＋ {a.name} <small>({a.accountId.replace("act_", "")}{a.businessName ? ` · ${a.businessName}` : ""})</small></button>)}
          {found.accounts.every((a) => known.has(a.accountId)) && <small>Todas las cuentas detectadas ya están agregadas.</small>}
        </div>}
        <div className="sx-form">
          <label>ID de la cuenta publicitaria<input value={form.accountId} disabled={!!form.id} placeholder="1420500280246158" onChange={(e) => set({ accountId: e.target.value })} /></label>
          <label>Nombre para reconocerla<input value={form.label} maxLength={60} placeholder="Juguetes · JocaVi" onChange={(e) => set({ label: e.target.value })} /></label>
          <label>Nicho<input value={form.niche} maxLength={40} list="nichos" placeholder="Juguetes, Belleza, Hogar…" onChange={(e) => set({ niche: e.target.value })} />
            <datalist id="nichos">{niches.map((n) => <option key={n} value={n} />)}</datalist></label>
          <label>¿De quién es?<select value={form.owner} onChange={(e) => set({ owner: e.target.value as "MINE" | "STUDENT", mode: e.target.value === "STUDENT" ? "READ" : "MANAGE" })}>
            <option value="MINE">Mía</option><option value="STUDENT">De un alumno</option></select></label>
          {form.owner === "STUDENT" && <label>Nombre del alumno<input value={form.studentName} maxLength={60} placeholder="Juan Pérez" onChange={(e) => set({ studentName: e.target.value })} /></label>}
          <label>Permiso en el CRM<select value={form.mode} onChange={(e) => set({ mode: e.target.value as "MANAGE" | "READ" })}>
            <option value="READ">👁 Solo supervisar (ver resultados)</option><option value="MANAGE">🚀 Administrar (crear campañas)</option></select></label>
          {form.mode === "MANAGE" && <label>Página de Facebook (con su WhatsApp)
            {found?.pages.length ? <select value={form.pageId} onChange={(e) => set({ pageId: e.target.value, pageName: found.pages.find((p) => p.id === e.target.value)?.name ?? "" })}>
              <option value="">— Elegir página —</option>{found.pages.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.id})</option>)}</select>
              : <input value={form.pageId} placeholder="ID de la página (o pulsa Detectar)" onChange={(e) => set({ pageId: e.target.value })} />}</label>}
          <label className="wide">Notas (opcional)<input value={form.notes} maxLength={300} placeholder="Ej.: alumno del grupo de enero, revisar cada lunes" onChange={(e) => set({ notes: e.target.value })} /></label>
        </div>
        <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
          <button className="sx-btn" disabled={busy || !form.accountId.trim()} onClick={() => void save()}>{form.id ? "Guardar cambios" : "Agregar cuenta"}</button>
          {form.id && <button className="sx-ghost" onClick={() => setForm({ ...EMPTY })}>Cancelar</button>}
        </div>
      </section>

      <section className="sx-card" style={{ gridColumn: "1/-1" }}>
        <h2>Supervisión <small>Resultados reales de Meta · se actualizan cada 5 min</small></h2>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
          <div className="sx-tabs">{[["hoy", "Hoy"], ["7", "7 días"], ["30", "30 días"]].map(([k, l]) => <button key={k} className={period === k ? "on" : ""} onClick={() => setPeriod(k)}>{l}</button>)}</div>
          <div className="sx-chips">
            <button className={filter === "ALL" ? "on" : ""} onClick={() => setFilter("ALL")}>Todas</button>
            <button className={filter === "MINE" ? "on" : ""} onClick={() => setFilter("MINE")}>Mías</button>
            <button className={filter === "STUDENTS" ? "on" : ""} onClick={() => setFilter("STUDENTS")}>👨‍🎓 Alumnos</button>
            {niches.map((n) => <button key={n} className={filter === n ? "on" : ""} onClick={() => setFilter(n)}>{n}</button>)}
          </div>
        </div>
        {shown.length ? shown.map((a) => {
          const s = summary(a), t = s?.total;
          return <div key={a.id} className="sx-card" style={{ marginBottom: 12, opacity: a.active ? 1 : 0.6 }}>
            <h2 style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              {a.label}
              {a.isMain && <span className="sx-badge">⭐ principal</span>}
              {a.niche && <span className="sx-badge blue">{a.niche}</span>}
              {a.owner === "STUDENT" ? <span className="sx-badge warn">👨‍🎓 {a.studentName || "alumno"}</span> : <span className="sx-badge">mía</span>}
              <span className="sx-badge">{a.mode === "READ" ? "👁 solo supervisar" : "🚀 administrar"}</span>
              <small>{a.accountId.replace("act_", "")}{a.businessName ? ` · ${a.businessName}` : ""}{a.pageName ? ` · página ${a.pageName}` : ""}</small>
            </h2>
            {s?.error ? <p className="sx-error">Sin acceso: {s.error}</p> : !t ? <p className="sx-empty">Cargando…</p> : <>
              <p style={{ margin: "4px 0 8px" }}><b>{money(t.spend, a.currency)}</b> gastado · <b>{t.conversations}</b> chats · {t.costPerConversation !== null ? <><b>{money(t.costPerConversation, a.currency)}</b> por chat</> : "sin chats"}{t.ctr !== null ? ` · CTR ${t.ctr} %` : ""}</p>
              {s.campaigns.length ? <table className="sx-table"><thead><tr><th>Campaña</th><th>Estado</th><th>Gasto</th><th>Chats</th><th>Costo/chat</th></tr></thead><tbody>
                {s.campaigns.map((c) => <tr key={c.id}><td>{c.name}{c.dailyBudget ? <><br /><small>{money(c.dailyBudget, a.currency)}/día</small></> : null}</td>
                  <td><span className={`sx-badge ${c.status === "ACTIVE" ? "" : "warn"}`}>{c.status === "ACTIVE" ? "activa" : c.status.toLowerCase()}</span></td>
                  <td>{money(c.result.spend, a.currency)}</td><td>{c.result.conversations}</td><td>{c.result.costPerConversation !== null ? money(c.result.costPerConversation, a.currency) : "—"}</td></tr>)}
              </tbody></table> : <p className="sx-empty">Sin campañas con gasto en este período.</p>}
            </>}
            {a.notes && <small style={{ color: "#64748b" }}>📝 {a.notes}</small>}
            <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
              <button className="sx-ghost" onClick={() => edit(a)}>Editar</button>
              {a.mode === "MANAGE" && <a className="sx-ghost" href={`/subir-campana?cuenta=${a.accountId}`}>🚀 Subir campaña aquí</a>}
              <a className="sx-ghost" target="_blank" rel="noreferrer" href={`https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=${a.accountId.replace("act_", "")}`}>Ver en Meta</a>
              {!a.isMain && <button className="sx-ghost" style={{ color: "#991b1b" }} onClick={() => void remove(a)}>Quitar</button>}
            </div>
          </div>;
        }) : <p className="sx-empty">No hay cuentas en este filtro.</p>}
      </section>
    </div>
  </section></main>;
}
