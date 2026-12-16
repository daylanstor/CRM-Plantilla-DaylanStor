"use client";
import { useRef, useState } from "react";
import AppSidebar from "@/components/AppSidebar";
import { Help, Hero, Kpi, useJson } from "@/components/secciones/kit";
import type { AdResult } from "@/lib/meta-campaign-rules";
import { formatMoney } from "@/lib/money";

// Cuentas publicitarias: varias cuentas propias separadas por nicho y portafolios de alumnos para supervisar.
// Colores: verde = mía · morado = alumno · dorado = principal · azul = administrar · gris = solo supervisar.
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
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("ALL");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const formRef = useRef<HTMLDetailsElement>(null);

  const money = (n: number, c?: string | null) => formatMoney(n, { currency: c });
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
    setForm({ ...EMPTY }); setOpen(false); void reload();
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
    setOpen(true);
    setTimeout(() => formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  };

  const accounts = data?.accounts ?? [];
  const niches = [...new Set(accounts.map((a) => a.niche).filter(Boolean))] as string[];
  const shown = accounts.filter((a) => filter === "ALL" || (filter === "STUDENTS" ? a.owner === "STUDENT" : filter === "MINE" ? a.owner === "MINE" : a.niche === filter));
  const summary = (a: Account) => data?.summaries.find((s) => s.accountId === a.accountId);
  const totalSpend = shown.reduce((s, a) => s + (summary(a)?.total?.spend ?? 0), 0);
  const totalChats = shown.reduce((s, a) => s + (summary(a)?.total?.conversations ?? 0), 0);
  const known = new Set(accounts.map((a) => a.accountId));
  const periodLabel = period === "hoy" ? "hoy" : `${period} días`;

  return <main className="app-shell"><AppSidebar /><section className="sx-page">
    <Hero kicker="🗂 META ADS" title="Cuentas publicitarias" text="Tus cuentas separadas por nicho y las de tus alumnos para supervisar, en un solo lugar.">
      <Kpi label="cuentas" value={data ? accounts.length : "…"} />
      <Kpi label="de alumnos" value={accounts.filter((a) => a.owner === "STUDENT").length} />
      <Kpi label={`gasto ${periodLabel}`} value={money(totalSpend)} />
      <Kpi label={`chats ${periodLabel}`} value={totalChats} />
    </Hero>

    <div className="cm-legend">
      <span><i className="cm-dot mine" />Mía</span><span><i className="cm-dot student" />De un alumno</span><span><i className="cm-dot main" />Principal</span>
      <span><i className="cm-dot manage" />Administrar (crear campañas)</span><span><i className="cm-dot read" />Solo supervisar</span>
    </div>
    {error && <p className="sx-error">{error}</p>}
    {notice && <p className={notice.startsWith("Listo") ? "sx-notice" : "sx-error"}>{notice}</p>}
    {data && !data.tokenReady && <p className="sx-error">Falta el token de Meta en EasyPanel.</p>}

    {/* ── Agregar / editar ── */}
    <details ref={formRef} className="cm-add" open={open} onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary><span className="cm-plus">{form.id ? "✎" : "＋"}</span>{form.id ? `Editar “${form.label}”` : "Agregar una cuenta publicitaria"}</summary>
      <div className="cm-steps">
        <div className="cm-step"><span className="cm-num">1</span><div>
          <h4>¿Qué cuenta?</h4>
          {!form.id && <><button className="cm-btn find" disabled={busy || !data?.tokenReady} onClick={() => void detect()}>🔎 Detectar mis cuentas</button>
            <small style={{ marginLeft: 8, color: "#64748b" }}>o escribe el ID abajo</small>
            {found && <div className="cm-found">
              {found.accounts.filter((a) => !known.has(a.accountId)).map((a) => <button key={a.accountId} className={form.accountId === a.accountId ? "picked" : ""}
                onClick={() => set({ accountId: a.accountId, label: form.label || a.name })}>{a.name} · {a.accountId.replace("act_", "")}{a.businessName ? ` · ${a.businessName}` : ""}</button>)}
              {found.accounts.every((a) => known.has(a.accountId)) && <small>Todas las cuentas detectadas ya están agregadas. Si falta la de un alumno, mira “¿Cómo agrego la cuenta de un alumno?”.</small>}
            </div>}</>}
          <div className="sx-form" style={{ marginTop: 10 }}>
            <label>ID de la cuenta publicitaria<input value={form.accountId} disabled={!!form.id} placeholder="1420500280246158" onChange={(e) => set({ accountId: e.target.value })} /></label>
            <label>Nombre para reconocerla<input value={form.label} maxLength={60} placeholder="Juguetes · JocaVi" onChange={(e) => set({ label: e.target.value })} /></label>
            <label>Nicho<input value={form.niche} maxLength={40} list="nichos" placeholder="Juguetes, Belleza, Hogar…" onChange={(e) => set({ niche: e.target.value })} />
              <datalist id="nichos">{niches.map((n) => <option key={n} value={n} />)}</datalist></label>
          </div>
        </div></div>

        <div className="cm-step"><span className="cm-num">2</span><div>
          <h4>¿De quién es?</h4>
          <div className="cm-choices">
            <button className={`cm-choice mine ${form.owner === "MINE" ? "on" : ""}`} onClick={() => set({ owner: "MINE", mode: "MANAGE" })}><b>🟢 Mía</b><small>Una de mis cuentas (otro nicho, otra tienda).</small></button>
            <button className={`cm-choice student ${form.owner === "STUDENT" ? "on" : ""}`} onClick={() => set({ owner: "STUDENT", mode: "READ" })}><b>🟣 De un alumno</b><small>Su portafolio, para revisar cómo le va.</small></button>
          </div>
          {form.owner === "STUDENT" && <div className="sx-form" style={{ marginTop: 10 }}><label>Nombre del alumno<input value={form.studentName} maxLength={60} placeholder="Juan Pérez" onChange={(e) => set({ studentName: e.target.value })} /></label></div>}
        </div></div>

        <div className="cm-step"><span className="cm-num">3</span><div>
          <h4>¿Qué puede hacer el CRM?</h4>
          <div className="cm-choices">
            <button className={`cm-choice read ${form.mode === "READ" ? "on" : ""}`} onClick={() => set({ mode: "READ" })}><b>👁 Solo supervisar</b><small>Ver gasto, chats y costos. Nunca cambia nada.</small></button>
            <button className={`cm-choice manage ${form.mode === "MANAGE" ? "on" : ""}`} onClick={() => set({ mode: "MANAGE" })}><b>🚀 Administrar</b><small>Además, crear campañas en pausa desde “Subir campaña”.</small></button>
          </div>
          {form.mode === "MANAGE" && <div className="sx-form" style={{ marginTop: 10 }}><label>Página de Facebook (con su WhatsApp)
            {found?.pages.length ? <select value={form.pageId} onChange={(e) => set({ pageId: e.target.value, pageName: found.pages.find((p) => p.id === e.target.value)?.name ?? "" })}>
              <option value="">— Elegir página —</option>{found.pages.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.id})</option>)}</select>
              : <input value={form.pageId} placeholder="ID de la página (o pulsa Detectar)" onChange={(e) => set({ pageId: e.target.value })} />}</label></div>}
        </div></div>

        <div className="cm-step"><span className="cm-num">4</span><div>
          <h4>Notas y guardar</h4>
          <div className="sx-form"><label className="wide">Notas (opcional)<input value={form.notes} maxLength={300} placeholder="Ej.: alumno del grupo de enero, revisar cada lunes" onChange={(e) => set({ notes: e.target.value })} /></label></div>
          <div className="cm-actions">
            <button className="cm-btn go big" disabled={busy || !form.accountId.trim()} onClick={() => void save()}>{form.id ? "💾 Guardar cambios" : "＋ Agregar cuenta"}</button>
            {(form.id || form.accountId) && <button className="cm-btn edit big" onClick={() => { setForm({ ...EMPTY }); setOpen(false); }}>Cancelar</button>}
          </div>
        </div></div>
      </div>
    </details>

    <Help title="¿Cómo agrego la cuenta de un alumno?">
      <p><b>1. El alumno</b> entra a business.facebook.com → Configuración → <b>Cuentas publicitarias</b> → elige su cuenta → <b>Asignar socio</b> → “ID del portfolio comercial”{data?.business ? <> y escribe <b>{data.business.id}</b> (tu portafolio {data.business.name})</> : null}. Para supervisar basta <b>“Ver rendimiento”</b>.</p>
      <p><b>2. Tú</b>, en tu portafolio → Usuarios del sistema → <b>CRM JocaVi Lector</b> → Asignar activos → Cuentas publicitarias → marca la cuenta del alumno.</p>
      <p><b>3.</b> Aquí: “Agregar una cuenta publicitaria” → 🔎 Detectar → elige su cuenta → 🟣 De un alumno → 👁 Solo supervisar → Agregar.</p>
      <p><b>Tus cuentas nuevas de otros nichos:</b> asígnalas al mismo usuario del sistema con “Administrar campañas” (y su página con “Anuncios”) y agrégalas igual.</p>
    </Help>

    {/* ── Supervisión ── */}
    <section className="sx-card">
      <h2>📊 Supervisión <small>Resultados reales de Meta · se actualizan cada 5 min</small></h2>
      <div className="cm-toolbar">
        <div className="cm-seg">{[["hoy", "Hoy"], ["7", "7 días"], ["30", "30 días"]].map(([k, l]) => <button key={k} className={period === k ? "on" : ""} onClick={() => setPeriod(k)}>{l}</button>)}</div>
        <div className="cm-filters">
          <button className={filter === "ALL" ? "on" : ""} onClick={() => setFilter("ALL")}>Todas ({accounts.length})</button>
          <button className={`mine ${filter === "MINE" ? "on" : ""}`} onClick={() => setFilter("MINE")}>🟢 Mías</button>
          <button className={`student ${filter === "STUDENTS" ? "on" : ""}`} onClick={() => setFilter("STUDENTS")}>🟣 Alumnos</button>
          {niches.map((n) => <button key={n} className={`niche ${filter === n ? "on" : ""}`} onClick={() => setFilter(n)}>🏷 {n}</button>)}
        </div>
      </div>

      {shown.length ? shown.map((a) => {
        const s = summary(a), t = s?.total;
        return <article key={a.id} className={`cm-account ${a.owner === "STUDENT" ? "student" : "mine"} ${a.active ? "" : "off"}`}>
          <div className="cm-head">
            <div>
              <div className="cm-title">
                <h3>{a.label}</h3>
                {a.isMain && <span className="cm-tag main">⭐ Principal</span>}
                {a.owner === "STUDENT" ? <span className="cm-tag student">🟣 Alumno{a.studentName ? `: ${a.studentName}` : ""}</span> : <span className="cm-tag mine">🟢 Mía</span>}
                {a.niche ? <span className="cm-tag niche">🏷 {a.niche}</span> : <span className="cm-tag read">sin nicho</span>}
                <span className={`cm-tag ${a.mode === "READ" ? "read" : "manage"}`}>{a.mode === "READ" ? "👁 Solo supervisar" : "🚀 Administrar"}</span>
              </div>
              <div className="cm-sub">Cuenta {a.accountId.replace("act_", "")}{a.businessName ? ` · portafolio ${a.businessName}` : ""}{a.pageName || a.pageId ? ` · página ${a.pageName || a.pageId}` : ""}</div>
            </div>
          </div>

          {s?.error ? <div className="cm-error">⚠ Sin acceso a esta cuenta: {s.error}</div> : !t ? <p className="sx-empty">Cargando resultados…</p> : <>
            <div className="cm-metrics">
              <div className="cm-metric spend"><small>💸 Gasto {periodLabel}</small><b>{money(t.spend, a.currency)}</b></div>
              <div className="cm-metric chats"><small>💬 Chats</small><b>{t.conversations}</b></div>
              <div className="cm-metric cost"><small>🎯 Costo por chat</small><b>{t.costPerConversation !== null ? money(t.costPerConversation, a.currency) : "—"}</b></div>
              <div className="cm-metric ctr"><small>👆 CTR</small><b>{t.ctr !== null ? `${t.ctr} %` : "—"}</b></div>
            </div>
            {s.campaigns.length ? <table className="cm-table"><thead><tr><th>Campaña</th><th>Estado</th><th>Gasto</th><th>Chats</th><th>Costo/chat</th></tr></thead><tbody>
              {s.campaigns.map((c) => <tr key={c.id}><td><b>{c.name}</b>{c.dailyBudget ? <><br /><small style={{ color: "#64748b" }}>{money(c.dailyBudget, a.currency)}/día</small></> : null}</td>
                <td><span className={`cm-state ${c.status === "ACTIVE" ? "on" : "off"}`}>{c.status === "ACTIVE" ? "● activa" : "pausada"}</span></td>
                <td>{money(c.result.spend, a.currency)}</td><td>{c.result.conversations}</td><td>{c.result.costPerConversation !== null ? money(c.result.costPerConversation, a.currency) : "—"}</td></tr>)}
            </tbody></table> : <p className="sx-empty">Sin campañas con gasto en este período.</p>}
          </>}
          {a.notes && <div className="cm-sub">📝 {a.notes}</div>}

          <div className="cm-actions">
            {a.mode === "MANAGE" && <a className="cm-btn go" href={`/subir-campana?cuenta=${a.accountId}`}>🚀 Subir campaña aquí</a>}
            <a className="cm-btn meta" target="_blank" rel="noreferrer" href={`https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=${a.accountId.replace("act_", "")}`}>📘 Ver en Meta</a>
            <button className="cm-btn edit" onClick={() => edit(a)}>✎ Editar</button>
            {!a.isMain && <button className="cm-btn del" onClick={() => void remove(a)}>🗑 Quitar del CRM</button>}
          </div>
        </article>;
      }) : <p className="sx-empty">No hay cuentas en este filtro.</p>}
    </section>
  </section></main>;
}
