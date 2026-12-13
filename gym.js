"use strict";
/* Gimnàs: plantilles, sessions amb registre de pesos, historial, exercicis, progrés i calculadora RM/RIR.
   Es carrega abans d'app.js i fa servir les seves utilitats ($, esc, S, save, toast…) en temps d'execució. */

// ——————————————————— base d'exercicis ———————————————————
const MUSCLE_LABEL = Object.fromEntries(GYM_MUSCLES);
const EQUIP_LABEL = Object.fromEntries(GYM_EQUIP);
const GYM_DB = GYM_DB_RAW.map(r => ({
  id: r[0], en: r[1], ca: r[2], alias: r[3],
  pm: r[4].map(i => GYM_MUSCLES[i][0]), sm: r[5].map(i => GYM_MUSCLES[i][0]),
  eq: GYM_EQUIP[r[6]][0], cat: r[7], imgs: r[8], kind: r[7] === "cardio" ? "t" : "wr",
}));
for (const x of GYM_EXTRA) GYM_DB.unshift({ ...x, imgs: 0, kind: x.cat === "cardio" ? "t" : "wr" });
const GYM_DB_MAP = new Map(GYM_DB.map(e => [e.id, e]));

const G = () => S.gym;
function exById(id) {
  return G().custom.find(c => c.id === id) || GYM_DB_MAP.get(id) || { id, en: id, ca: "Exercici desconegut", alias: "", pm: [], sm: [], eq: "other", cat: "strength", imgs: 0, kind: "wr" };
}
const exName = id => { const e = exById(id); return G().alias[id] || (LANG() === "es" && ES_EX[id]) || e.name || e.ca || e.en; };
const exImgId = e => e.imgOf || (e.imgs ? e.id : null);
const exImg = (e, n = 0) => { const i = exImgId(e); return i ? `${GYM_IMG_BASE}${i}/${n}.jpg` : null; };
const exSearchText = e => norm([G().alias[e.id], e.name, e.ca, ES_EX[e.id], e.en, e.alias, ...e.pm.map(m => MUSCLE_LABEL[m]), ...e.pm.map(m => tr(MUSCLE_LABEL[m]))].filter(Boolean).join(" "));
function searchExercises(q, muscle) {
  const list = [...G().custom.map(c => ({ ...c, custom: true })), ...GYM_DB];
  const nq = norm(q).trim(), toks = nq.split(" ").filter(Boolean);
  let res = muscle ? list.filter(e => e.pm.includes(muscle)) : list;
  if (toks.length) {
    res = res.map(e => {
      const h = exSearchText(e), nm = norm(exName(e.id));
      if (!toks.every(t => h.includes(t))) return null;
      let sc = 0;
      if (nm.startsWith(nq)) sc += 10; else if (nm.includes(nq)) sc += 5;
      if (e.custom || G().alias[e.id]) sc += 4;
      if (e.ca) sc += 3;
      return { e, sc };
    }).filter(Boolean).sort((a, b) => b.sc - a.sc || exName(a.e.id).localeCompare(exName(b.e.id), "ca")).map(x => x.e);
  } else {
    // Sense cerca: primer els que ja has fet, després els comuns (amb nom en català)
    const used = usedExerciseIds();
    res.sort((a, b) => (used.has(b.id) - used.has(a.id)) || (!!(b.custom) - !!(a.custom)) || (!!b.ca - !!a.ca) || exName(a.id).localeCompare(exName(b.id), "ca"));
  }
  return res;
}
function usedExerciseIds() {
  const s = new Set();
  for (const ss of G().sessions) for (const it of ss.items) s.add(it.ex);
  for (const t of G().templates) for (const it of t.items) s.add(it.ex);
  return s;
}

// ——————————————————— càlculs RM / RIR ———————————————————
// % de l'1RM per a N repeticions fins al fallo: Brzycki fins a 10, Epley a partir de 10 (continu a 10 rep = 75%)
const pctRM = r => r <= 1 ? 1 : r <= 10 ? (37 - r) / 36 : 1 / (1 + r / 30);
const e1RM = (w, reps, rir = 0) => (w > 0 && reps > 0) ? w / pctRM(reps + (rir || 0)) : 0;
function repsToFailure(rm, x) {           // repeticions (contínues) fins al fallo amb x kg
  if (!(rm > 0 && x > 0)) return 0;
  const q = x / rm;
  if (q >= 1) return q === 1 ? 1 : 0;
  return q >= 0.75 ? 37 - 36 * q : 30 * (1 / q - 1);
}
const weightFor = (rm, reps, rir = 0) => rm * pctRM(reps + rir);
const roundW = (w, step = 0.5) => Math.round(w / step) * step;

// ——————————————————— model: sèries ———————————————————
const REST_OPTS = [0, 30, 45, 60, 75, 90, 120, 150, 180, 210, 240, 300];
const fmtRest = s => !s ? "Sense" : `${Math.floor(s / 60)}:${pad(s % 60)}`;
const fmtDur = ms => { const m = Math.max(0, Math.round(ms / 60000)); return m >= 60 ? `${Math.floor(m / 60)} h ${pad(m % 60)} min` : `${m} min`; };
const fmtClock = ms => { const s = Math.max(0, Math.round(ms / 1000)); const h = Math.floor(s / 3600); return h ? `${h}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}` : `${Math.floor(s / 60)}:${pad(s % 60)}`; };
const numIn = v => { const n = parseFloat(String(v ?? "").replace(",", ".")); return isNaN(n) ? null : n; };
const tagLabel = s => s.t === "W" ? "W" : s.t === "F" ? "F" : s.t === "D" ? "D" : (s.rir != null && s.rir !== "" ? `R${s.rir}` : "N");
const tagTitle = s => s.t === "W" ? "Escalfament" : s.t === "F" ? "Fallo" : s.t === "D" ? "Drop set" : (s.rir != null && s.rir !== "" ? `RIR ${s.rir}` : "Normal");
const isWork = s => s.t !== "W";
// RIR real d'una sèrie feta (si no l'has escrit: objectiu de la sèrie; 0 si és F o D)
const setRIR = s => { const v = numIn(s.rir); if (v != null) return v; if (s.t === "F" || s.t === "D") return 0; const g = numIn(s.grir); return g != null ? g : 0; };
const setE1 = s => isWork(s) ? e1RM(numIn(s.w) || 0, numIn(s.reps) || 0, setRIR(s)) : 0;
// Volum d'una sèrie (kg × repes), incloses les baixades d'un drop set. Les baixades no compten per a l'1RM.
const dropVol = s => (s.drops || []).reduce((t, d) => t + (numIn(d.w) || 0) * (numIn(d.reps) || 0), 0);
const setVol = s => (numIn(s.w) || 0) * (numIn(s.reps) || 0) + dropVol(s);
const fullDrops = s => (s.drops || []).filter(d => d.w !== "" || d.reps !== "");
// Pas de pes per arrodonir les propostes: manuelles de 2 en 2, la resta de 2,5 en 2,5
const wStep = ex => { const e = exById(ex); return e.eq === "dumbbell" || e.eq === "kettlebells" ? 2 : e.eq === "body only" ? 1 : 2.5; };
const roundTo = (w, st) => Math.max(st, Math.round(w / st) * st);
const parseTime = v => { const m = String(v || "").trim().match(/^(\d+)(?::(\d{1,2}))?$/); return m ? (+m[1]) * 60 + (+(m[2] || 0)) : null; };

// Etiquetes de superset: 1, 2a, 2b, 3…
function blockLabels(items) {
  const out = []; let n = 0, i = 0;
  while (i < items.length) {
    let j = i + 1; while (j < items.length && items[j].ss) j++;
    n++;
    for (let k = i; k < j; k++) out.push(j - i > 1 ? `${n}${"abcdefgh"[k - i]}` : `${n}`);
    i = j;
  }
  return out;
}
const targetSummary = sets => {
  const work = sets.filter(isWork), reps = [...new Set(work.map(s => s.goal || s.reps).filter(Boolean))];
  return sets.map(tagLabel).join(" · ") + (reps.length ? ` · ${reps.join(" / ")} rep` : "");
};

// Historial d'un exercici: [{s: sessió, it: ítem}] de més recent a més antic
function exHistory(exId, excludeId, beforeTs) {
  const out = [];
  for (const s of G().sessions) {
    if (s.id === excludeId || (beforeTs && s.start >= beforeTs)) continue;
    for (const it of s.items) if (it.ex === exId && it.sets.some(x => x.done)) out.push({ s, it });
  }
  return out.sort((a, b) => (b.s.start || 0) - (a.s.start || 0));
}
// ——— rècords (PR): pes màxim, 1RM estimada i volum de l'exercici en una sessió ———
const itemVolume = it => it.sets.filter(x => x.done && isWork(x)).reduce((t, x) => t + setVol(x), 0);
function prBaseline(exId, s) {
  const h = exHistory(exId, s.id, s.start);
  if (!h.length) return null;                        // la primera vegada no compta com a rècord
  let e1 = 0, w = 0, vol = 0;
  for (const { it } of h) {
    for (const x of it.sets) if (x.done && isWork(x)) { e1 = Math.max(e1, setE1(x)); w = Math.max(w, numIn(x.w) || 0); }
    vol = Math.max(vol, itemVolume(it));
  }
  return { e1, w, vol };
}
function setPRs(x, base) {
  if (!base || !x.done || !isWork(x)) return [];
  const out = [], w = numIn(x.w) || 0, e = setE1(x);
  if (w > 0 && w > base.w + 1e-9) out.push("w");
  if (e > 0 && e > base.e1 + 0.05) out.push("e1");
  return out;
}
const PR_LABEL = { w: "Pes màxim", e1: "1RM estimada", vol: "Volum" };
function sessionPRs(s) {
  const out = [];
  for (const it of s.items) {
    const base = prBaseline(it.ex, s); if (!base) continue;
    const ws = it.sets.filter(x => x.done && isWork(x));
    const w = Math.max(0, ...ws.map(x => numIn(x.w) || 0)), e = Math.max(0, ...ws.map(setE1)), v = itemVolume(it);
    if (w > 0 && w > base.w + 1e-9) out.push({ ex: it.ex, t: "w", v: w, prev: base.w });
    if (e > 0 && e > base.e1 + 0.05) out.push({ ex: it.ex, t: "e1", v: e, prev: base.e1 });
    if (v > 0 && base.vol > 0 && v > base.vol) out.push({ ex: it.ex, t: "vol", v, prev: base.vol });
  }
  return out;
}
function announcePR(s, i, j) {
  const it = s.items[i], x = it.sets[j], base = prBaseline(it.ex, s);
  if (!base || !x.done || !isWork(x)) return;
  const others = it.sets.filter((y, k) => k !== j && y.done && isWork(y));
  const oW = Math.max(base.w, ...others.map(y => numIn(y.w) || 0)), oE = Math.max(base.e1, ...others.map(setE1));
  const msgs = [];
  const w = numIn(x.w) || 0, e = setE1(x);
  if (w > oW + 1e-9) msgs.push(`${PR_LABEL.w}: ${fmt1(w)} kg (abans ${fmt1(base.w)})`);
  if (e > oE + 0.05) msgs.push(`${PR_LABEL.e1}: ${fmt1(e)} kg (abans ${fmt1(base.e1)})`);
  const vNow = itemVolume(it), vBefore = vNow - setVol(x);
  if (base.vol > 0 && vNow > base.vol && vBefore <= base.vol) msgs.push(`${PR_LABEL.vol}: ${fmt(vNow)} kg (abans ${fmt(base.vol)})`);
  if (msgs.length) {
    toast("🏆 Rècord! " + msgs.join(" · "));
    try { navigator.vibrate && navigator.vibrate([60, 40, 60, 40, 160]); } catch (e) {}
  }
}

// Valors de la vegada anterior per a cada fila (W amb W, sèries efectives amb efectives)
function prevPlaceholders(item, sessionId) {
  const h = exHistory(item.ex, sessionId)[0];
  if (!h) return { date: null, rows: [] };
  const pw = h.it.sets.filter(x => x.done && x.t === "W"), pk = h.it.sets.filter(x => x.done && x.t !== "W");
  let cw = 0, ck = 0;
  const rows = item.sets.map(s => s.t === "W" ? pw[cw++] || null : pk[ck++] || null);
  return { date: h.s.date, rows, all: h.it.sets.filter(x => x.done) };
}
const setText = (s, kind) => kind === "t" ? (s.time || "—") : `${numIn(s.w) ? fmt1(numIn(s.w)) : "0"}×${s.reps || "—"}` + fullDrops(s).map(d => ` ↘${numIn(d.w) ? fmt1(numIn(d.w)) : "0"}×${d.reps || "—"}`).join("");

// ——————————————————— estat de la interfície ———————————————————
const GU = {
  view: "train",            // train | hist | ex | prog | calc
  tpl: null,                // esborrany de plantilla en edició
  edit: null,               // còpia d'una sessió passada en edició
  exQ: "", exMuscle: "", exLimit: 60,
  pick: null,               // { mode, idx }
  pickQ: "", pickMuscle: "",
  progEx: null, progMetric: "e1rm", progQ: "",
  calc: { w: "", reps: "", rir: "0", x: "", trir: "0" },
};
const curSession = () => GU.edit || G().active;
function touchActive() { const a = G().active; if (a && !GU.edit) a.upd = Date.now(); }
let gymSaveT = null;
function gymSave(now) {
  touchActive();
  clearTimeout(gymSaveT);
  if (GU.edit) return;                       // l'edició d'una sessió passada es desa en prémer «Desa»
  if (now) save(); else gymSaveT = setTimeout(save, 500);
}

// ——————————————————— full inferior genèric ———————————————————
function openSheet(title, body, { wide = false } = {}) {
  const sh = $("#sheet");
  sh.innerHTML = `<div class="sheet${wide ? " wide" : ""}" role="dialog" aria-modal="true"><div class="grab"></div>
    <div class="sheet-head"><h3>${title}</h3><button class="icon-btn" data-action="sheet-close" aria-label="Tanca">${ICON.close}</button></div>${body}</div>`;
  sh.hidden = false;
  document.body.style.overflow = "hidden";
}
const sheetOpen = () => !$("#sheet").hidden;

// ——————————————————— VISTA PRINCIPAL ———————————————————
const GYM_VIEWS = [["train", "Entrenar"], ["hist", "Historial"], ["ex", "Exercicis"], ["prog", "Progrés"], ["calc", "RM·RIR"]];
function gymHeader() {
  const a = G().active;
  const chip = a ? `<button class="chip live" data-g="goto-session"><i></i><span id="gym-elapsed" class="num">${fmtClock(Date.now() - a.start)}</span></button>` : "";
  return `<div class="top-inner"><h1>Gimnàs</h1>${chip}</div>`;
}
function viewGym() {
  let html = `<div class="seg gym-seg" style="margin:6px 0 12px">${GYM_VIEWS.map(([k, l]) => `<button class="${GU.view === k ? "on" : ""}" data-g="view" data-v="${k}">${l}</button>`).join("")}</div>`;
  if (GU.view === "train") html += GU.tpl ? viewTplEdit() : curSession() ? viewSession() : viewTrainHome();
  else if (GU.view === "hist") html += viewHistory();
  else if (GU.view === "ex") html += viewExercises();
  else if (GU.view === "prog") html += GU.progEx ? viewProgEx() : viewProgHome();
  else if (GU.view === "calc") html += viewCalc();
  return html;
}
function afterGymRender() {
  if (GU.view === "calc") calcRefresh();
  updateTimerBar();
}

// ——————————————————— ENTRENAR: plantilles ———————————————————
function viewTrainHome() {
  const T = tplList();
  let html = `<section class="card"><h2>Comença</h2>
    <button class="btn primary block" data-g="start-empty">${ICON.plus}Sessió buida</button></section>`;
  html += `<section class="card"><h2>Plantilles <span class="sub">${T.length > 1 ? `<button class="btn sm ${GU.sort ? "primary" : "ghost"}" data-g="tpl-sort">${GU.sort ? "Fet" : "Ordena"}</button>` : ""}<button class="btn sm" data-g="tpl-new">${ICON.plus}Nova</button></span></h2>`;
  if (!T.length) html += `<div class="empty">Encara no tens plantilles. Crea'n una amb els exercicis, sèries, repeticions i RIR, i després només hauràs de prémer «Comença».</div>`;
  T.forEach((t, n) => {
    const last = G().sessions.filter(s => s.tpl === t.id).sort((a, b) => b.start - a.start)[0];
    const nSets = t.items.reduce((m, it) => m + it.sets.filter(isWork).length, 0);
    html += `<div class="tpl">
      <div class="grow" ${GU.sort ? "" : `data-g="tpl-edit" data-id="${t.id}" role="button"`}>
        <div class="tname" data-nt>${esc(t.name || tr("Sense nom"))}</div>
        <div class="tsub">${t.items.length} exercicis · ${nSets} sèries efectives${last ? ` · últim ${esc(fmtShort(last.date))}` : ""}</div>
        ${GU.sort ? "" : `<div class="tex" data-nt>${esc(t.items.map(i => exName(i.ex)).join(" · "))}</div>`}
      </div>
      ${GU.sort ? `<div class="row" style="gap:6px"><button class="icon-btn sm mv" data-g="tpl-move" data-id="${t.id}" data-d="-1" ${n === 0 ? "disabled" : ""} aria-label="Amunt">↑</button><button class="icon-btn sm mv" data-g="tpl-move" data-id="${t.id}" data-d="1" ${n === T.length - 1 ? "disabled" : ""} aria-label="Avall">↓</button></div>`
        : `<button class="btn primary sm" data-g="start-tpl" data-id="${t.id}">Comença</button>`}
    </div>`;
  });
  html += `</section>`;
  html += `<section class="card"><h2>Comparteix</h2>
    <button class="btn block" data-g="share-claude">📋 Copia per a Claude</button>
    ${T.length ? `<button class="btn block" data-g="share-link" style="margin-top:8px">🔗 Enllaç amb les meves rutines</button>` : ""}
    <button class="btn ghost block" data-g="share-import" style="margin-top:8px">Importa rutines d'un enllaç</button>
    <p class="small faint" style="margin:8px 0 0">«Copia per a Claude» copia les rutines i els entrenos de les últimes 4 setmanes en text per enganxar-lo al xat. L'enllaç afegeix les teves rutines a les de qui l'obri, sense tocar les seves.</p></section>`;
  const recent = [...G().sessions].sort((a, b) => b.start - a.start).slice(0, 3);
  if (recent.length) html += `<h3 class="view-title">Últimes sessions</h3><section class="card">${recent.map(sessionRow).join("")}</section>`;
  return html;
}

// ——————————————————— ENTRENAR: editor de plantilla ———————————————————
function newTplSet(prev) { return prev ? { ...prev } : { t: "N", rir: "1", reps: "8-12" }; }
function viewTplEdit() {
  const t = GU.tpl, labels = blockLabels(t.items);
  let html = `<section class="card">
    <label class="field"><span>Nom de la plantilla</span><input class="input" data-gt="name" value="${esc(t.name)}" placeholder="Ex: Cames pesat (dijous)"></label>
    <label class="field" style="margin:0"><span>Nota (opcional)</span><input class="input" data-gt="note" value="${esc(t.note || "")}" placeholder="Escalfament, observacions…"></label>
  </section>`;
  t.items.forEach((it, i) => {
    html += `<section class="card ex-card" data-ti="${i}">
      <div class="ex-head">
        <span class="blk">${labels[i]}</span>
        <button class="ex-name" data-nt data-g="ex-info" data-id="${esc(it.ex)}">${esc(exName(it.ex))}</button>
        <button class="icon-btn sm" data-g="ti-menu" data-i="${i}" aria-label="Opcions">${ICON.dots}</button>
      </div>
      <div class="tset-head"><span>Tipus</span><span>RIR</span><span>Repes</span><span></span></div>
      ${it.sets.map((s, j) => `<div class="tset" data-tj="${j}">
        <select class="input" data-gts="t">${[["W", "Escalf."], ["N", "RIR"], ["F", "Fallo"], ["D", "Drop"]].map(([k, l]) => `<option value="${k}" ${s.t === k ? "selected" : ""}>${l}</option>`).join("")}</select>
        <input class="input num" inputmode="numeric" data-gts="rir" value="${esc(s.t === "N" ? s.rir ?? "" : "")}" ${s.t === "N" ? "" : "disabled"} placeholder="${s.t === "N" ? "–" : ""}">
        <input class="input num" data-gts="reps" value="${esc(s.reps || "")}" placeholder="${exById(it.ex).kind === "t" ? "mm:ss" : "8-12"}">
        <button class="rm" data-g="ts-rm" aria-label="Treu la sèrie">×</button>
      </div>`).join("")}
      <div class="row" style="margin-top:8px;flex-wrap:wrap">
        <button class="btn sm" data-g="ts-add">${ICON.plus}Sèrie</button>
        <label class="rest-sel"><span>Descans</span><select class="input" data-gti="rest">${REST_OPTS.map(r => `<option value="${r}" ${+it.rest === r ? "selected" : ""}>${fmtRest(r)}</option>`).join("")}</select></label>
        ${i > 0 ? `<label class="ss-tog"><input type="checkbox" data-gti="ss" ${it.ss ? "checked" : ""}> Superset amb l'anterior</label>` : ""}
      </div>
      <input class="input" style="margin-top:8px" data-gti="note" value="${esc(it.note || "")}" placeholder="Nota (opcional)">
    </section>`;
  });
  html += `<button class="btn block" data-g="pick" data-mode="tpl" style="margin-bottom:12px">${ICON.plus}Afegeix exercici</button>
    <div class="grid2"><button class="btn" data-g="tpl-cancel">Cancel·la</button><button class="btn primary" data-g="tpl-save">Desa la plantilla</button></div>
    ${G().templates.some(x => x.id === t.id) ? `<div class="grid2" style="margin-top:8px"><button class="btn" data-g="tpl-dup">Duplica</button><button class="btn danger" data-g="tpl-del">Elimina</button></div>` : ""}`;
  return html;
}
function itemFromEx(exId, kindSets) {
  const e = exById(exId);
  return { id: uid(), ex: exId, ss: false, rest: e.kind === "t" ? 0 : (G().rest || 120), note: "",
    sets: kindSets || (e.kind === "t" ? [{ t: "N", rir: "", reps: "" }] : [newTplSet(), newTplSet(), newTplSet()]) };
}

// ——————————————————— ENTRENAR: sessió en curs ———————————————————
function sessionFromTemplate(t) {
  return {
    id: uid(), tpl: t ? t.id : null, name: t ? t.name : "Sessió lliure", date: todayKey(), start: Date.now(), end: null, note: t ? t.note || "" : "",
    items: t ? t.items.map(it => ({ id: uid(), ex: it.ex, ss: !!it.ss, rest: +it.rest || 0, note: it.note || "",
      sets: it.sets.map(s => ({ t: s.t, grir: s.t === "N" ? s.rir : "", goal: s.reps || "", w: "", reps: "", rir: "", time: "", done: false, ...(s.t === "D" ? { drops: [{ w: "", reps: "" }] } : {}) })) })) : [],
  };
}
function viewSession() {
  const s = curSession(), editing = !!GU.edit, labels = blockLabels(s.items);
  const durMin = Math.round(((s.end || s.start) - s.start) / 60000);
  let html = `<section class="card sess-head">
    <input class="input title-in" data-gs-top="name" value="${esc(s.name)}">
    <div class="small muted" style="margin-top:6px">${esc(fmtLong(s.date))}${editing ? "" : ` · inici ${new Date(s.start).toLocaleTimeString(LOC(), { hour: "2-digit", minute: "2-digit" })}`}</div>
    ${editing ? `<label class="field" style="margin:10px 0 0"><span>Durada</span><div class="unit-input"><input class="input num" type="number" inputmode="numeric" min="1" data-gs-dur value="${durMin}"><em>min</em></div></label>`
      : `<button class="btn sm" data-g="tpl-browse" style="margin-top:10px">📋 Rutines</button>`}
  </section>`;
  s.items.forEach((it, i) => { html += cardHTML(s, i, labels); });
  html += `<button class="btn block" data-g="pick" data-mode="session" style="margin-bottom:12px">${ICON.plus}Afegeix exercici</button>
    <label class="field"><span>Notes de la sessió</span><textarea class="input" data-gs-top="note" placeholder="Com t'has trobat, molèsties…">${esc(s.note || "")}</textarea></label>`;
  html += editing
    ? `<div class="grid2"><button class="btn" data-g="edit-cancel">Cancel·la</button><button class="btn primary" data-g="edit-save">Desa els canvis</button></div>`
    : `<div class="grid2"><button class="btn danger" data-g="sess-discard">Descarta</button><button class="btn primary" data-g="sess-finish">Finalitza</button></div>`;
  return html;
}
function cardHTML(s, i, labels) {
  const it = s.items[i], e = exById(it.ex), kind = e.kind, prev = prevPlaceholders(it, s.id), base = prBaseline(it.ex, s);
  const volPR = base && base.vol > 0 && itemVolume(it) > base.vol;
  const best = prev.all ? prev.all.filter(isWork).reduce((m, x) => Math.max(m, setE1(x)), 0) : 0;
  const hasGoal = it.sets.some(x => x.goal || x.grir);
  const nextJ = GU.edit ? -1 : it.sets.findIndex(x => !x.done);
  return `<section class="card ex-card${it.ss ? " ss" : ""}" data-si="${i}">
      <div class="ex-head">
        <span class="blk">${(labels || blockLabels(s.items))[i]}</span>
        <button class="ex-name" data-nt data-g="ex-info" data-id="${esc(it.ex)}">${esc(exName(it.ex))}</button>
        <button class="icon-btn sm" data-g="si-menu" data-i="${i}" aria-label="Opcions">${ICON.dots}</button>
      </div>
      <div class="ex-meta"><button class="goal-link" data-g="goal-open" data-i="${i}">${hasGoal ? `Objectiu: ${esc(targetSummary(it.sets.map(x => ({ t: x.t, rir: x.grir, reps: x.goal }))))}` : "Posa objectius"} ✎</button>${it.rest ? `<span>Descans ${fmtRest(it.rest)}</span>` : ""}</div>
      ${prev.date ? `<div class="ex-prev">Anterior (${esc(fmtShort(prev.date))}): ${esc(prev.all.map(x => setText(x, kind)).join(" · "))}${best ? ` · RM ≈ ${fmt1(best)} kg` : ""}</div>` : ""}
      ${it.note ? `<div class="ex-note" data-nt>${esc(it.note)}</div>` : ""}
      <div class="sset-head ${kind === "t" ? "time" : ""}"><span>Sèrie</span>${kind === "t" ? "<span>Temps</span>" : "<span>kg</span><span>Repes</span><span>RIR</span>"}<span></span></div>
      ${it.sets.map((x, j) => setRowHTML(x, j, kind, prev.rows[j], base, j === nextJ ? suggestFor(s, i, j) : null, it.ex)).join("")}
      <div class="vol-pr" ${volPR ? "" : "hidden"}>🏆 Rècord de volum en aquest exercici</div>
      <div class="row" style="margin-top:8px"><button class="btn sm" data-g="ss-add">${ICON.plus}Sèrie</button>
        ${it.sets.length > 1 ? `<button class="btn sm ghost" data-g="ss-rm-last">Treu l'última</button>` : ""}</div>
    </section>`;
}
function setRowHTML(x, j, kind, pv, base, sug, exId) {
  const prs = setPRs(x, base);
  const ph = (f, d = "") => pv && pv[f] !== "" && pv[f] != null ? esc(pv[f]) : d;
  const rirPh = x.t === "N" ? (x.grir !== "" && x.grir != null ? esc(x.grir) : "") : x.t === "W" ? "" : "0";
  let html = `<div class="sgrp" data-sj="${j}"><div class="sset ${x.done ? "done" : ""} ${kind === "t" ? "time" : ""} ${prs.length ? "pr" : ""}" ${prs.length ? `title="Rècord: ${prs.map(p => PR_LABEL[p]).join(", ")}"` : ""}>
    <button class="tag t-${x.t}" data-g="tag-cycle" title="${esc(tagTitle(x))}">${j + 1}<small>${esc(tagLabel({ t: x.t, rir: x.grir }))}</small></button>
    ${kind === "t" ? `<input class="input num" inputmode="text" data-gs="time" value="${esc(x.time)}" placeholder="${ph("time", esc(x.goal || "mm:ss"))}">`
      : `<input class="input num" inputmode="decimal" data-gs="w" value="${esc(x.w)}" placeholder="${ph("w", "kg")}">
    <input class="input num" inputmode="numeric" data-gs="reps" value="${esc(x.reps)}" placeholder="${ph("reps", esc(x.goal || "—"))}">
    <input class="input num" inputmode="numeric" data-gs="rir" value="${esc(x.rir)}" placeholder="${rirPh}" ${x.t === "W" ? "disabled" : ""}>`}
    <button class="chk" data-g="set-done" aria-label="Sèrie feta">${ICON.calc}${prs.length ? `<i class="prb">PR</i>` : ""}</button>
  </div>`;
  if (x.t === "D" && kind !== "t") {
    const st = exId ? wStep(exId) : 2;
    let ref = numIn(x.w) ?? numIn(pv && pv.w);
    html += (x.drops || []).map((d, k) => {
      const pd = pv && pv.drops && pv.drops[k];
      const wph = pd && pd.w !== "" ? esc(pd.w) : ref ? fmt1(roundTo(ref * 0.8, st)) : "kg";
      ref = numIn(d.w) ?? (pd ? numIn(pd.w) : null) ?? (ref ? roundTo(ref * 0.8, st) : null);
      return `<div class="sset sdrop ${x.done ? "done" : ""}" data-dk="${k}"><span class="dl" title="Baixada">↘</span>
        <input class="input num" inputmode="decimal" data-gd="w" value="${esc(d.w)}" placeholder="${wph}">
        <input class="input num" inputmode="numeric" data-gd="reps" value="${esc(d.reps)}" placeholder="${pd && pd.reps !== "" ? esc(pd.reps) : "—"}">
        <span></span><button class="rm" data-g="drop-rm" aria-label="Treu la baixada">×</button></div>`;
    }).join("") + `<button class="link-btn drop-add" data-g="drop-add">+ Baixada</button>`;
  }
  if (sug && x.w === "") html += `<div class="sugg">💡 <b class="num">${fmt1(sug.w)} kg</b> × ≈${sug.reps}${sug.rir ? ` · RIR ${sug.rir}` : " · fallo"}${sug.dir ? ` <span class="sdir ${sug.dir}">${sug.dir === "up" ? "↑ puja" : sug.dir === "down" ? "↓ baixa" : "= igual"}</span>` : ""}
    <button class="link-btn" data-g="sugg-use" data-w="${sug.w}">Posa-la</button></div>`;
  return html + `</div>`;
}
function refreshCard(i) {
  const s = curSession(), el = $(`[data-si="${i}"]`);
  if (el) el.outerHTML = cardHTML(s, i);
}
const refreshSetRow = i => refreshCard(i);

// ——— proposta de pes per a la sèrie següent ———
function goalRange(g) {
  const m = String(g || "").match(/(\d+)\s*(?:[-–a]\s*(\d+))?/);
  if (!m) return null;
  const a = +m[1], b = m[2] ? +m[2] : a;
  return a > 0 ? { lo: Math.min(a, b), hi: Math.max(a, b) } : null;
}
const targetRIR = x => x.t === "F" || x.t === "D" ? 0 : (numIn(x.grir) ?? 1);
// Referència: l'última sèrie efectiva feta avui (ja porta la fatiga acumulada); si encara no n'has fet cap,
// la millor 1RM estimada de l'última sessió. Busca el pes més alt que et deixi dins del rang de repes amb el RIR objectiu.
function suggestFor(s, i, j) {
  const it = s.items[i], x = it.sets[j];
  if (!x || x.done || x.t === "W" || exById(it.ex).kind === "t") return null;
  const g = goalRange(x.goal); if (!g) return null;
  const today = it.sets.filter((y, k) => k < j && y.done && isWork(y) && setE1(y) > 0);
  const prev = prevPlaceholders(it, s.id);
  let rm = today.length ? setE1(today[today.length - 1]) : 0;
  if (!rm && prev.all) rm = Math.max(0, ...prev.all.filter(isWork).map(setE1));
  if (!(rm > 0)) return null;
  const rir = targetRIR(x), st = wStep(it.ex), aim = (g.lo + g.hi) / 2;
  const w0 = roundTo(weightFor(rm, aim, rir), st);
  const reps = w => Math.floor(repsToFailure(rm, w) + 1e-6) - rir;
  const cands = [w0 + st, w0, w0 - st, w0 - 2 * st].filter(w => w > 0);
  // Dins del rang, el que queda més a prop del mig (si empaten, el més lleuger: millor quedar-se curt que passar-se)
  const inR = cands.filter(c => reps(c) >= g.lo && reps(c) <= g.hi).sort((a, b) => Math.abs(reps(a) - aim) - Math.abs(reps(b) - aim) || a - b);
  const w = inR[0] ?? cands.find(c => reps(c) >= g.lo) ?? cands[cands.length - 1];
  const r = Math.max(1, reps(w));
  const ref = today.length ? numIn(today[today.length - 1].w) : numIn(prev.rows[j] && prev.rows[j].w);
  const dir = ref == null ? null : w > ref + 1e-9 ? "up" : w < ref - 1e-9 ? "down" : "same";
  return { w, reps: r, rir, dir };
}

// ——————————————————— temporitzador de descans ———————————————————
// ——— timbre del descans ———
// En primer pla sona amb un <audio> curt (< 5 s): a Android la música es baixa una estona en lloc d'aturar-se.
// Com a reserva, quan comença el descans es programa el mateix timbre amb Web Audio 1,2 s després del final:
// si el mòbil congela l'app (pantalla bloquejada), sona igualment; si l'app és viva, es cancel·la.
const BELL_URL = "sounds/bell.mp3";
let audioCtx = null, bellEl = null, bellBuf = null, bellFallback = null;
function audioUnlock() {
  // iPhone: el timbre es barreja amb la música (abaixa el volum un moment) en lloc d'aturar-la
  try { if (navigator.audioSession && navigator.audioSession.type !== "transient") navigator.audioSession.type = "transient"; } catch (e) {}
  try { audioCtx ||= new (window.AudioContext || window.webkitAudioContext)(); audioCtx.resume(); } catch (e) {}
  try { if (!bellEl) { bellEl = new Audio(BELL_URL); bellEl.preload = "auto"; } } catch (e) {}
  if (!bellBuf && audioCtx) fetch(BELL_URL).then(r => r.arrayBuffer()).then(b => audioCtx.decodeAudioData(b)).then(d => { bellBuf = d; const t = G().active && G().active.timer; if (t && !t.fired) scheduleFallbackBell(t.end); }).catch(() => {});
}
const bellOn = () => S.profile.bell !== false;
function cancelFallbackBell() {
  if (!bellFallback) return;
  try { bellFallback.src.stop(); } catch (e) {}
  try { bellFallback.g.disconnect(); } catch (e) {}
  bellFallback = null;
}
function scheduleFallbackBell(endMs) {
  cancelFallbackBell();
  if (!bellOn() || !audioCtx || !bellBuf) return;
  try {
    const src = audioCtx.createBufferSource(), g = audioCtx.createGain();
    src.buffer = bellBuf; g.gain.value = 0.9; src.connect(g); g.connect(audioCtx.destination);
    src.start(audioCtx.currentTime + Math.max(0.05, (endMs - Date.now()) / 1000 + 1.2));
    bellFallback = { src, g, at: endMs + 1200 };
  } catch (e) { bellFallback = null; }
}
function playBell() {
  if (!bellOn()) return;
  // A l'iPhone, un <audio> atura la música; Web Audio s'hi barreja
  if (IS_IOS && audioCtx && bellBuf) {
    try { audioCtx.resume(); const src = audioCtx.createBufferSource(), g = audioCtx.createGain(); src.buffer = bellBuf; g.gain.value = 0.9; src.connect(g); g.connect(audioCtx.destination); src.start(); return; } catch (e) {}
  }
  try { if (!bellEl) bellEl = new Audio(BELL_URL); bellEl.currentTime = 0; const p = bellEl.play(); if (p && p.catch) p.catch(() => {}); } catch (e) {}
}
// Al final del descans: si l'app és viva abans de la reserva, la cancel·la i fa sonar la campana
function ringRestEnd() {
  const early = bellFallback && Date.now() < bellFallback.at - 150;
  if (bellFallback && !early) return;                     // la reserva ja ha sonat o està sonant
  cancelFallbackBell();
  playBell();
}

// ——— notificació de la sessió (fora de l'app) ———
const NOTI_TAG = "record-session";
const notiOK = () => "Notification" in window && Notification.permission === "granted" && "serviceWorker" in navigator;
function askNotiPermission() {
  try { if ("Notification" in window && Notification.permission === "default") Notification.requestPermission(); } catch (e) {}
}
function nextUp(a) {
  // Primer, el que queda de l'exercici que estàs fent; després els següents; al final, els que t'has saltat
  const n = a.items.length, from = Math.min(Math.max(0, a.lastI || 0), Math.max(0, n - 1));
  for (let o = 0; o < n; o++) {
    const it = a.items[(from + o) % n];
    const j = it.sets.findIndex(x => !x.done);
    if (j < 0) continue;
    const x = it.sets[j], k = exById(it.ex).kind, pv = prevPlaceholders(it, a.id).rows[j];
    let t = `${exName(it.ex)} · ${tr("sèrie")} ${j + 1}/${it.sets.length}`;
    if (x.goal) t += ` · ${x.goal}${k === "t" ? "" : " rep"}`;
    if (pv && (pv.w || pv.reps || pv.time)) t += ` · ${tr("anterior")} ${setText(pv, k)}`;
    return t;
  }
  return null;
}
// Una sola notificació, només durant el descans: apareix quan surts de l'app amb un descans en marxa
// i desapareix quan s'acaba o quan en comença un altre. A Android s'actualitza el compte enrere al mateix lloc;
// a l'iPhone cada actualització en crearia una de nova, així que s'hi posa només l'hora en què acaba.
const IS_IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const NOTI = { end: null, last: 0, busy: false };
const hhmmss = d => new Date(d).toLocaleTimeString(LOC(), { hour: "2-digit", minute: "2-digit", second: "2-digit" });
async function swReg() { try { return navigator.serviceWorker ? await navigator.serviceWorker.getRegistration() : null; } catch (e) { return null; } }
// El service worker porta la notificació: compte enrere mentre ets fora de l'app i, en acabar,
// la canvia per «Descans acabat» amb so i vibració (també amb la pantalla bloquejada, a Android).
// En tornar a l'app o en començar un altre descans, es tanquen totes.
const SESSION_TAGS = ["record-session", "record-rest-end"];
async function closeSessionNoti() {
  NOTI.end = null;
  const reg = await swReg(); if (!reg) return;
  try { reg.active && reg.active.postMessage({ type: "close-noti" }); } catch (e) {}
  try { (await reg.getNotifications()).forEach(n => { if (!n.tag || SESSION_TAGS.includes(n.tag)) n.close(); }); } catch (e) {}
}
const swAlert = () => notiOK() && !IS_IOS;                  // el SW fa sonar l'avís final (l'iPhone congela el SW)
async function showRestNoti() {
  if (!notiOK() || NOTI.busy) return;
  const a = G().active, t = a && a.timer, now = Date.now();
  if (!t || t.end <= now || NOTI.end === t.end) return;
  NOTI.busy = true;
  try {
    const reg = await swReg(), sw = reg && reg.active; if (!sw) return;
    const nu = nextUp(a);
    sw.postMessage({ type: "rest", end: t.end, ios: IS_IOS, sound: bellOn(),
      title: tr("Descans"), until: `${tr("fins a les")} ${hhmmss(t.end)}`, iosTitle: `${tr("Descans fins a les")} ${hhmmss(t.end)}`,
      body: nu ? `${tr("Següent:")} ${nu}` : tr("Tots els exercicis fets"), doneTitle: tr("Descans acabat"), url: location.href.split("#")[0] });
    NOTI.end = t.end; NOTI.last = now;
    if (swAlert()) cancelFallbackBell();                    // ja sonarà la notificació: sense timbre doble
  } catch (e) {} finally { NOTI.busy = false; }
}
function startRest(sec, label) {
  const a = G().active;
  if (!a || !sec) return;
  audioUnlock();
  if (NOTI.end) closeSessionNoti();                       // comença un descans nou: fora l'anterior
  a.timer = { end: Date.now() + sec * 1000, total: sec, label };
  scheduleFallbackBell(a.timer.end);
  gymSave();
  updateTimerBar();
}
function timerBarEl() {
  let el = $("#gym-timer");
  if (!el) { el = document.createElement("div"); el.id = "gym-timer"; el.className = "rest-bar"; el.hidden = true; document.body.appendChild(el); }
  return el;
}
function updateTimerBar() {
  const a = G().active, el = timerBarEl();
  const t = a && a.timer;
  if (!t) { el.hidden = true; return; }
  const left = t.end - Date.now();
  if (left <= -4000) { a.timer = null; el.hidden = true; gymSave(); return; }
  el.hidden = false;
  const done = left <= 0;
  el.classList.toggle("over", done);
  el.innerHTML = `<div class="rb-fill" style="width:${clamp(1 - left / (t.total * 1000), 0, 1) * 100}%"></div>
    <div class="rb-in"><div class="grow"><small>${done ? "Descans acabat" : "Descans"}${t.label ? ` · ${esc(t.label)}` : ""}</small><b class="num">${done ? "0:00" : fmtClock(left)}</b></div>
    <button class="btn sm" data-g="rest-add" data-v="-15">−15</button><button class="btn sm" data-g="rest-add" data-v="15">+15</button>
    <button class="btn sm primary" data-g="rest-skip">${done ? "D'acord" : "Salta"}</button></div>`;
  if (done && !t.fired) {
    t.fired = true; gymSave();
    if (document.visibilityState === "visible") { ringRestEnd(); closeSessionNoti(); }
    else if (!swAlert()) ringRestEnd();
    try { navigator.vibrate && navigator.vibrate([250, 120, 250, 120, 400]); } catch (e) {}
  }
}
function gymReady() { try { return !!(S && S.gym); } catch (e) { return false; } }
setInterval(() => {
  if (!gymReady()) return;
  if (G().active && G().active.timer) updateTimerBar();
  const el = $("#gym-elapsed"); if (el && G().active) el.textContent = fmtClock(Date.now() - G().active.start);
  if (document.visibilityState !== "visible") {
    const t = G().active && G().active.timer;
    if (t && t.end > Date.now()) showRestNoti();
  }
}, 250);

// Pantalla sempre encesa durant la sessió
let wakeLock = null;
async function syncWakeLock() {
  const want = !!(G().active && document.visibilityState === "visible");
  try {
    if (want && !wakeLock && navigator.wakeLock) { wakeLock = await navigator.wakeLock.request("screen"); wakeLock.addEventListener("release", () => { wakeLock = null; }); }
    else if (!want && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch (e) { wakeLock = null; }
}
document.addEventListener("visibilitychange", () => {
  if (!gymReady()) return;
  syncWakeLock(); updateTimerBar();
  if (document.visibilityState === "visible") {
    closeSessionNoti();
    const t = G().active && G().active.timer;
    if (t && !t.fired && t.end > Date.now()) scheduleFallbackBell(t.end);
  } else showRestNoti();
});

// ——————————————————— fi de sessió ———————————————————
function cleanSession(s) {
  for (const it of s.items) {
    it.sets = it.sets.filter(x => x.done || x.w !== "" || x.reps !== "" || x.time !== "");
    for (const x of it.sets) { x.done = true; if (x.drops) { x.drops = fullDrops(x); if (!x.drops.length) delete x.drops; } }
  }
  s.items = s.items.filter(it => it.sets.length);
  return s;
}
function finishSession() {
  const a = G().active;
  const pending = a.items.reduce((n, it) => n + it.sets.filter(x => !x.done && x.w === "" && x.reps === "" && x.time === "").length, 0);
  if (!confirm(pending ? `Finalitzar la sessió? Hi ha ${pending} sèries buides que no es desaran.` : "Finalitzar la sessió?")) return;
  const s = cleanSession(a);
  const prs = s.prs = sessionPRs(s);
  s.end = Date.now(); delete s.timer; delete s.upd;
  // Si t'has oblidat de finalitzar-la, la durada s'acaba a l'última sèrie feta (+2 min)
  const lastAt = Math.max(0, ...s.items.flatMap(it => it.sets.map(x => x.at || 0)));
  let trimmed = false;
  if (lastAt > s.start && s.end - lastAt > 20 * 60000) { s.end = lastAt + 2 * 60000; trimmed = true; }
  cancelFallbackBell(); closeSessionNoti();
  if (!s.items.length) { G().active = null; save(); syncWakeLock(); render(); toast("Sessió buida: no s'ha desat"); return; }
  const sameDay = G().sessions.filter(x => x.date === s.date).length;
  G().sessions.push(s);
  G().active = null;
  // Avís del dia per a les macros
  const day = ensureDay(s.date), before = day.type || "normal";
  if (sameDay && before === "train") day.type = "double";
  else if (["normal", "rest", "easy", "active"].includes(before)) day.type = "train";
  save(); syncWakeLock(); updateTimerBar();
  render();
  showSessionSummary(s, prs, day.type !== before ? day.type : null);
  if (trimmed) toast(`Durada ajustada a l'última sèrie: ${fmtDur(s.end - s.start)}`);
}
function sessionStats(s) {
  let sets = 0, vol = 0;
  for (const it of s.items) for (const x of it.sets) if (x.done && isWork(x)) { sets++; vol += setVol(x); }
  return { sets, vol, dur: (s.end || Date.now()) - s.start };
}
function prList(prs) {
  return prs.map(p => `<div class="kv"><span><span data-nt>${esc(exName(p.ex))}</span> · ${PR_LABEL[p.t]}</span><b class="num">${p.t === "vol" ? fmt(p.v) : fmt1(p.v)} kg <small class="faint">(abans ${p.t === "vol" ? fmt(p.prev) : fmt1(p.prev)})</small></b></div>`).join("");
}
// ——— publicar al feed dels amics ———
function publishFormHTML(s) {
  GU.postPhoto = null;
  return `<section class="card"><h2>Comparteix-ho amb els amics</h2>
    <div id="post-pick">${photoPickHTML()}</div>
    <textarea class="input" id="post-cap" maxlength="280" placeholder="Com ha anat? (opcional)" style="margin-top:10px"></textarea>
    <div class="grid2" style="margin-top:10px"><button class="btn" data-action="sheet-close">Ara no</button><button class="btn primary" data-g="post-publish" data-id="${s.id}">Publica</button></div>
    <p class="small faint" style="margin:8px 0 0">Només ho veuen els teus amics: exercicis, sèries, pesos i rècords.</p></section>`;
}
// Foto del feed: la càmera s'obre directament (capture) o es tria de la galeria
function photoPickHTML() {
  return `${GU.postPhoto ? `<img class="post-prev" src="${GU.postPhoto}" alt="">` : ""}
    <div class="grid2"><label class="btn">📷 ${GU.postPhoto ? "Una altra" : "Fes una foto"}<input type="file" accept="image/*" capture="environment" data-post-file hidden></label>
    <label class="btn">🖼️ Galeria<input type="file" accept="image/*" data-post-file hidden></label></div>
    ${GU.postPhoto ? `<button class="link-btn del small" data-g="post-photo-rm">Treu la foto</button>` : `<p class="small faint" style="margin:6px 0 0">Foto opcional.</p>`}`;
}
function openPublishSheet(s) { openSheet("Publica l'entrenament", publishFormHTML(s)); }
document.addEventListener("change", async e => {
  if (e.target.dataset.postFile == null || !e.target.files[0]) return;
  try {
    GU.postPhoto = await compressImage(e.target.files[0], 1080, 0.72, 600000);
    const box = $("#post-pick"); if (box) box.innerHTML = photoPickHTML();
  } catch (err) { toast("No s'ha pogut obrir la imatge"); }
});
function showSessionSummary(s, prs, newType) {
  const st = sessionStats(s);
  openSheet("Sessió desada", `
    <div class="kpis" style="grid-template-columns:repeat(3,1fr)">
      <div class="kpi"><span>Durada</span><b class="num">${fmtDur(st.dur)}</b></div>
      <div class="kpi"><span>Sèries</span><b class="num">${st.sets}</b></div>
      <div class="kpi"><span>Volum</span><b class="num">${fmt(st.vol)}</b><small>kg</small></div>
    </div>
    ${prs.length ? `<section class="card"><h2>🏆 Rècords nous <span class="sub">${prs.length}</span></h2>${prList(prs)}</section>` : ""}
    ${newType ? `<p class="small muted">He posat l'avís del dia a <b>${newType === "double" ? "Entreno doble" : "Entreno"}</b> perquè l'objectiu de macros d'avui ho tingui en compte.</p>` : ""}
    ${SYNC.state === "in" ? publishFormHTML(s) : `<button class="btn primary block" data-action="sheet-close">D'acord</button>`}`);
}

// ——————————————————— HISTORIAL ———————————————————
function sessionRow(s) {
  const st = sessionStats(s);
  return `<div class="hrow" data-g="sess-open" data-id="${s.id}" role="button">
    <div class="hdate"><b class="num">${parseKey(s.date).getDate()}</b><small>${esc(new Intl.DateTimeFormat(LOC(), { month: "short" }).format(parseKey(s.date)).replace(".", ""))}</small></div>
    <div class="grow"><div class="tname" data-nt>${esc(s.name)}</div><div class="tsub">${fmtDur(st.dur)} · ${st.sets} sèries · ${fmt(st.vol)} kg</div>
    <div class="tex" data-nt>${esc(s.items.map(i => exName(i.ex)).join(" · "))}</div></div></div>`;
}
function viewHistory() {
  const L = [...G().sessions].sort((a, b) => b.start - a.start);
  if (!L.length) return `<section class="card"><div class="empty">Quan finalitzis una sessió, apareixerà aquí.</div></section>`;
  let html = "", month = "";
  for (const s of L) {
    const m = s.date.slice(0, 7);
    if (m !== month) {
      if (month) html += `</section>`;
      month = m;
      const n = L.filter(x => x.date.startsWith(m)).length;
      html += `<h3 class="view-title">${esc(cap(new Intl.DateTimeFormat(LOC(), { month: "long", year: "numeric" }).format(parseKey(m + "-01"))))} <span class="faint">· ${n} sessions</span></h3><section class="card">`;
    }
    html += sessionRow(s);
  }
  return html + `</section>`;
}
function openSessionDetail(id) {
  const s = G().sessions.find(x => x.id === id);
  if (!s) return;
  const st = sessionStats(s), labels = blockLabels(s.items);
  openSheet(`<span data-nt>${esc(s.name)}</span>`, `
    <p class="small muted" style="margin:-6px 0 12px">${esc(fmtLong(s.date))} · ${fmtDur(st.dur)} · ${st.sets} sèries · ${fmt(st.vol)} kg</p>
    ${s.items.map((it, i) => { const k = exById(it.ex).kind; const b = Math.max(0, ...it.sets.map(setE1)); return `<div class="hex">
      <div class="row"><span class="blk">${labels[i]}</span><button class="ex-name" data-nt data-g="ex-info" data-id="${esc(it.ex)}">${esc(exName(it.ex))}</button>${b ? `<span class="faint small num" style="margin-left:auto">RM ≈ ${fmt1(b)}</span>` : ""}</div>
      <div class="hsets">${it.sets.map(x => `<span class="t-${x.t}"><i>${esc(x.t === "N" ? (numIn(x.rir) != null ? "R" + x.rir : "") : x.t)}</i>${esc(setText(x, k))}</span>`).join("")}</div></div>`; }).join("")}
    ${(s.prs || []).length ? `<section class="card" style="margin-top:12px"><h2>🏆 Rècords</h2>${prList(s.prs)}</section>` : ""}
    ${s.note ? `<p class="small" style="white-space:pre-wrap">${esc(s.note)}</p>` : ""}
    <div class="grid2" style="margin-top:12px"><button class="btn" data-g="sess-edit" data-id="${s.id}">Edita</button><button class="btn" data-g="sess-to-tpl" data-id="${s.id}">Desa com a plantilla</button></div>
    ${SYNC.state === "in" ? (s.posted ? `<button class="btn block" style="margin-top:8px" data-g="post-remove" data-id="${s.id}">Treu del feed</button>` : `<button class="btn block" style="margin-top:8px" data-g="post-open" data-id="${s.id}">Publica al feed dels amics</button>`) : ""}
    <button class="btn danger block" style="margin-top:8px" data-g="sess-del" data-id="${s.id}">Elimina la sessió</button>`);
}

// ——————————————————— EXERCICIS ———————————————————
function muscleChips(cur, attr) {
  return `<div class="seg chips-seg">${[["", "Tots"], ...GYM_MUSCLES].map(([k, l]) => `<button class="${cur === k ? "on" : ""}" data-g="${attr}" data-v="${k}">${l}</button>`).join("")}</div>`;
}
function exRowHTML(e, act) {
  const img = exImg(e);
  return `<div class="exrow" data-g="${act}" data-id="${esc(e.id)}" role="button">
    <div class="thumb">${img ? `<img src="${img}" loading="lazy" alt="" onerror="this.remove()">` : esc(exName(e.id).slice(0, 2).toUpperCase())}</div>
    <div class="grow"><div class="fname"><span data-nt>${esc(exName(e.id))}</span>${e.custom ? ` <span class="src mine">propi</span>` : ""}</div>
      <div class="fmac">${esc(e.pm.map(m => MUSCLE_LABEL[m]).join(", "))}${e.sm.length ? ` <span class="faint">+ ${esc(e.sm.map(m => MUSCLE_LABEL[m]).join(", "))}</span>` : ""}</div></div>
    ${act === "pick-ex" ? `<button class="icon-btn sm" data-g="ex-info" data-id="${esc(e.id)}" aria-label="Informació">${ICON.info}</button>` : ""}
  </div>`;
}
function viewExercises() {
  const res = searchExercises(GU.exQ, GU.exMuscle);
  return `<input class="input" type="search" id="gym-ex-q" placeholder="Cerca (català, castellà o anglès)…" value="${esc(GU.exQ)}" style="margin-bottom:10px">
    ${muscleChips(GU.exMuscle, "ex-muscle")}
    <div class="row" style="margin:10px 0"><span class="small muted grow">${res.length} exercicis</span><button class="btn sm" data-g="custom-new">${ICON.plus}Exercici propi</button></div>
    <section class="card">${res.slice(0, GU.exLimit).map(e => exRowHTML(e, "ex-info")).join("") || `<div class="empty">Cap resultat. Pots crear-lo com a exercici propi.</div>`}
    ${res.length > GU.exLimit ? `<button class="btn block" data-g="ex-more" style="margin-top:8px">Mostra'n més</button>` : ""}</section>`;
}
function openExInfo(id) {
  const e = exById(id), custom = G().custom.some(c => c.id === id);
  const h = exHistory(id), best = Math.max(0, ...h.flatMap(x => x.it.sets.map(setE1)));
  const i0 = exImg(e, 0), i1 = exImg(e, 1);
  openSheet(`<span data-nt>${esc(exName(id))}</span>`, `
    ${i0 ? `<div class="ex-anim"><img src="${i0}" alt="Posició inicial" onerror="this.parentNode.remove()">${i1 ? `<img class="b" src="${i1}" alt="Posició final" onerror="this.remove()">` : ""}</div>` : `<div class="ex-anim none">Sense imatge</div>`}
    ${e.en && !custom ? `<p class="small faint" style="margin:-4px 0 10px">${esc(e.en)}</p>` : ""}
    <div class="mus"><span>Principals</span><div>${e.pm.map(m => `<i class="mchip p">${MUSCLE_LABEL[m]}</i>`).join("") || "—"}</div></div>
    ${e.sm.length ? `<div class="mus"><span>Secundaris</span><div>${e.sm.map(m => `<i class="mchip">${MUSCLE_LABEL[m]}</i>`).join("")}</div></div>` : ""}
    <div class="kv"><span>Material</span><b>${esc(EQUIP_LABEL[e.eq] || "—")}</b></div>
    <div class="kv"><span>Tipus</span><b>${esc(GYM_CAT[e.cat] || "—")}</b></div>
    ${h.length ? `<div class="kv"><span>Últim cop</span><b class="num">${esc(fmtShort(h[0].s.date))} · ${esc(h[0].it.sets.filter(isWork).map(x => setText(x, e.kind)).join(" · "))}</b></div>
      ${best ? `<div class="kv"><span>Millor RM estimada</span><b class="num">${fmt1(best)} kg</b></div>` : ""}
      <button class="btn block" style="margin-top:10px" data-g="prog-open" data-id="${esc(id)}">Veure el progrés</button>` : ""}
    <label class="field" style="margin-top:14px"><span>El teu nom per a aquest exercici (opcional)</span>
      <div class="row"><input class="input grow" id="ex-alias" value="${esc(G().alias[id] || "")}" placeholder="${esc((LANG() === "es" && ES_EX[id]) || e.name || e.ca || e.en)}"><button class="btn" data-g="alias-save" data-id="${esc(id)}">Desa</button></div></label>
    ${custom ? `<div class="grid2"><button class="btn" data-g="custom-edit" data-id="${esc(id)}">Edita</button><button class="btn danger" data-g="custom-del" data-id="${esc(id)}">Elimina</button></div>` : ""}
    ${i0 ? `<p class="small faint" style="margin:10px 0 0">Imatges: free-exercise-db (domini públic).</p>` : ""}`);
}
function openCustomEditor(c) {
  const isNew = !c;
  c = c || { name: "", pm: [], sm: [], eq: "other", kind: "wr" };
  GU.customDraft = { id: c.id || null, pm: [...c.pm], sm: [...c.sm] };
  const chips = (arr, w) => GYM_MUSCLES.map(([k, l]) => `<button type="button" class="mchip tog ${arr.includes(k) ? "on" : ""}" data-g="cm-tog" data-w="${w}" data-v="${k}">${l}</button>`).join("");
  openSheet(isNew ? "Exercici propi" : "Edita l'exercici", `
    <label class="field"><span>Nom</span><input class="input" id="cx-name" value="${esc(c.name)}" placeholder="Ex: Quart d'esquat explosiu"></label>
    <div class="field"><span class="flabel">Músculs principals</span><div class="mchips" id="cx-pm">${chips(c.pm, "pm")}</div></div>
    <div class="field"><span class="flabel">Músculs secundaris</span><div class="mchips" id="cx-sm">${chips(c.sm, "sm")}</div></div>
    <div class="grid2">
      <label class="field"><span>Material</span><select class="input" id="cx-eq">${GYM_EQUIP.map(([k, l]) => `<option value="${k}" ${c.eq === k ? "selected" : ""}>${l}</option>`).join("")}</select></label>
      <label class="field"><span>Es registra amb</span><select class="input" id="cx-kind"><option value="wr" ${c.kind !== "t" ? "selected" : ""}>Pes i repeticions</option><option value="t" ${c.kind === "t" ? "selected" : ""}>Temps</option></select></label>
    </div>
    <button class="btn primary block" data-g="custom-save">Desa</button>`);
}

// Selector d'exercicis (per a plantilles i sessions)
function openPicker(mode, idx) {
  GU.pick = { mode, idx };
  renderPicker();
}
function renderPicker(keepFocus) {
  const res = searchExercises(GU.pickQ, GU.pickMuscle).slice(0, 80);
  const body = `<input class="input" type="search" id="gym-pick-q" placeholder="Cerca exercici…" value="${esc(GU.pickQ)}" style="margin-bottom:10px">
    ${muscleChips(GU.pickMuscle, "pick-muscle")}
    <div id="pick-list" style="margin-top:10px">${res.map(e => exRowHTML(e, "pick-ex")).join("") || `<div class="empty">Cap resultat.</div>`}</div>
    <button class="btn block" data-g="custom-new" style="margin-top:10px">${ICON.plus}Crea un exercici propi</button>`;
  const replace = GU.pick && GU.pick.mode.startsWith("replace");
  if (keepFocus && $("#pick-list")) { $("#pick-list").innerHTML = res.map(e => exRowHTML(e, "pick-ex")).join("") || `<div class="empty">Cap resultat.</div>`; return; }
  openSheet(replace ? "Canvia l'exercici" : "Afegeix exercici", body);
}
function pickExercise(exId) {
  const p = GU.pick; if (!p) return;
  if (p.mode === "tpl") { GU.tpl.items.push(itemFromEx(exId)); }
  else if (p.mode === "replace-tpl") { GU.tpl.items[p.idx].ex = exId; }
  else if (p.mode === "session" || p.mode === "replace-session") {
    const s = curSession(), e = exById(exId);
    if (p.mode === "session") {
      const it = itemFromEx(exId);
      s.items.push({ id: it.id, ex: exId, ss: false, rest: it.rest, note: "", sets: it.sets.map(x => ({ t: x.t, grir: x.t === "N" ? x.rir : "", goal: x.reps || "", w: "", reps: "", rir: "", time: "", done: false })) });
    } else s.items[p.idx].ex = exId;
    gymSave(true);
  }
  GU.pick = null; GU.pickQ = "";
  closeSheet(); render();
  if (p.mode === "tpl" || p.mode === "session") setTimeout(() => { const c = $$(".ex-card"); if (c.length) c[c.length - 1].scrollIntoView({ block: "center" }); }, 30);
}
function openItemMenu(kind, i) {
  const list = kind === "tpl" ? GU.tpl.items : curSession().items, it = list[i];
  openSheet(`<span data-nt>${esc(exName(it.ex))}</span>`, `
    <div class="menu">
      <button class="btn block" data-g="im" data-op="replace" data-k="${kind}" data-i="${i}">Canvia l'exercici</button>
      ${kind === "session" ? `<button class="btn block" data-g="goal-open" data-i="${i}">Edita sèries i objectius</button>` : ""}
      ${i > 0 ? `<button class="btn block" data-g="im" data-op="up" data-k="${kind}" data-i="${i}">Mou amunt</button>` : ""}
      ${i < list.length - 1 ? `<button class="btn block" data-g="im" data-op="down" data-k="${kind}" data-i="${i}">Mou avall</button>` : ""}
      ${kind === "session" ? `<label class="field"><span>Descans</span><select class="input" data-g-rest="${i}">${REST_OPTS.map(r => `<option value="${r}" ${+it.rest === r ? "selected" : ""}>${fmtRest(r)}</option>`).join("")}</select></label>
        <label class="field"><span>Nota</span><input class="input" data-g-note="${i}" value="${esc(it.note || "")}"></label>
        ${i > 0 ? `<label class="ss-tog" style="margin-bottom:12px"><input type="checkbox" data-g-ss="${i}" ${it.ss ? "checked" : ""}> Superset amb l'anterior</label>` : ""}` : ""}
      <button class="btn danger block" data-g="im" data-op="del" data-k="${kind}" data-i="${i}">Treu l'exercici</button>
    </div>`);
}

// ——— editar sèries i objectius d'un exercici durant la sessió (i, si vols, a la plantilla) ———
function tplItemFor(t, s, i) {
  // L'exercici i de la sessió correspon a la mateixa aparició de l'exercici a la plantilla
  const ex = s.items[i].ex, nth = s.items.slice(0, i).filter(x => x.ex === ex).length;
  return t ? t.items.filter(x => x.ex === ex)[nth] || null : null;
}
function openGoalEditor(i) {
  const s = curSession(), it = s.items[i];
  const t = !GU.edit && s.tpl ? G().templates.find(x => x.id === s.tpl) : null;
  GU.ge = { i, rest: +it.rest || 0, tplName: t ? t.name : "", inTpl: !!tplItemFor(t, s, i), toTpl: !!tplItemFor(t, s, i),
    sets: it.sets.map(x => ({ t: x.t, rir: x.t === "N" ? x.grir || "" : "", reps: x.goal || "", done: !!x.done })) };
  renderGoalEditor();
}
function renderGoalEditor() {
  const g = GU.ge, s = curSession(), it = s.items[g.i], timed = exById(it.ex).kind === "t";
  const body = `<p class="small muted" style="margin:-4px 0 10px">Tipus de sèrie, RIR objectiu i rang de repeticions (p. ex. 6-10).</p>
    <div class="tset-head"><span>Tipus</span><span>RIR</span><span>Repes</span><span></span></div>
    ${g.sets.map((x, j) => `<div class="tset" data-gej="${j}">
      <select class="input" data-ge="t">${[["W", "Escalf."], ["N", "RIR"], ["F", "Fallo"], ["D", "Drop"]].map(([k, l]) => `<option value="${k}" ${x.t === k ? "selected" : ""}>${l}</option>`).join("")}</select>
      <input class="input num" inputmode="numeric" data-ge="rir" value="${esc(x.t === "N" ? x.rir : "")}" ${x.t === "N" ? "" : "disabled"} placeholder="${x.t === "N" ? "–" : ""}">
      <input class="input num" data-ge="reps" value="${esc(x.reps)}" placeholder="${timed ? "mm:ss" : "8-12"}">
      ${x.done ? `<span class="small faint" title="Sèrie feta">✓</span>` : `<button class="rm" data-g="ge-rm" aria-label="Treu la sèrie">×</button>`}
    </div>`).join("")}
    <div class="row" style="margin:8px 0 12px;flex-wrap:wrap"><button class="btn sm" data-g="ge-add">${ICON.plus}Sèrie</button>
      <label class="rest-sel"><span>Descans</span><select class="input" data-ge-rest>${REST_OPTS.map(r => `<option value="${r}" ${g.rest === r ? "selected" : ""}>${fmtRest(r)}</option>`).join("")}</select></label></div>
    ${g.inTpl ? `<label class="ss-tog" style="margin-bottom:12px"><input type="checkbox" data-ge-tpl ${g.toTpl ? "checked" : ""}><span>Desa-ho també a la plantilla «${esc(g.tplName)}»</span></label>` : ""}
    <button class="btn primary block" data-g="ge-save">Desa</button>`;
  openSheet(`<span data-nt>${esc(exName(it.ex))}</span>`, body);
}
function saveGoalEditor() {
  const g = GU.ge, s = curSession(), it = s.items[g.i];
  const old = it.sets, out = [];
  g.sets.forEach((ns, k) => {
    const x = old[k] || { w: "", reps: "", rir: "", time: "", done: false };
    x.t = ns.t; x.grir = ns.t === "N" ? ns.rir : ""; x.goal = ns.reps;
    if (x.t === "D") x.drops ||= [{ w: "", reps: "" }]; else delete x.drops;
    out.push(x);
  });
  for (let k = g.sets.length; k < old.length; k++) if (old[k].done) out.push(old[k]);   // les sèries fetes no es perden
  it.sets = out; it.rest = g.rest;
  if (g.toTpl && g.inTpl) {
    const t = G().templates.find(x => x.id === s.tpl), ti = tplItemFor(t, s, g.i);
    if (ti) { ti.sets = g.sets.map(x => ({ t: x.t, rir: x.t === "N" ? x.rir : "", reps: x.reps })); ti.rest = g.rest; t.updated = Date.now(); }
  }
  GU.ge = null;
  if (GU.edit) { closeSheet(); render(); return; }
  gymSave(true); save(); closeSheet(); render();
  toast(g.toTpl && g.inTpl ? "Desat a la sessió i a la plantilla" : "Desat a la sessió");
}
// Canvis d'una plantilla aplicats a la sessió en curs: només a les sèries que encara no has fet
function applyTplToSession(t, s) {
  const seen = {};
  for (const it of s.items) {
    const n = seen[it.ex] = (seen[it.ex] || 0) + 1;
    const ti = t.items.filter(x => x.ex === it.ex)[n - 1];
    if (!ti) continue;
    it.rest = +ti.rest || 0; it.note = ti.note || ""; it.ss = !!ti.ss;
    const out = [];
    ti.sets.forEach((ts, k) => {
      const x = it.sets[k] || { w: "", reps: "", rir: "", time: "", done: false };
      if (!x.done) { x.t = ts.t; x.grir = ts.t === "N" ? ts.rir : ""; x.goal = ts.reps || ""; if (x.t === "D") x.drops ||= [{ w: "", reps: "" }]; else delete x.drops; }
      out.push(x);
    });
    for (let k = ti.sets.length; k < it.sets.length; k++) if (it.sets[k].done) out.push(it.sets[k]);
    it.sets = out;
  }
  // Exercicis nous de la plantilla: s'afegeixen al final
  const count = {};
  for (const ti of t.items) {
    const n = count[ti.ex] = (count[ti.ex] || 0) + 1;
    if (s.items.filter(x => x.ex === ti.ex).length >= n) continue;
    s.items.push({ id: uid(), ex: ti.ex, ss: false, rest: +ti.rest || 0, note: ti.note || "",
      sets: ti.sets.map(x => ({ t: x.t, grir: x.t === "N" ? x.rir : "", goal: x.reps || "", w: "", reps: "", rir: "", time: "", done: false, ...(x.t === "D" ? { drops: [{ w: "", reps: "" }] } : {}) })) });
  }
}
// Rutines a mà mentre entrenes
function openTplBrowser() {
  const T = tplList();
  openSheet("Rutines", T.length ? T.map(t => `<div class="tpl"><div class="grow" data-g="tpl-open" data-id="${t.id}" role="button">
      <div class="tname" data-nt>${esc(t.name || tr("Sense nom"))}${G().active && G().active.tpl === t.id ? ` <span class="small" style="color:var(--accent)">· en curs</span>` : ""}</div>
      <div class="tex" data-nt>${esc(t.items.map(it => `${exName(it.ex)} (${it.sets.filter(isWork).length}×${[...new Set(it.sets.filter(isWork).map(x => x.reps).filter(Boolean))].join("/") || "—"})`).join(" · "))}</div></div>
      <button class="btn sm" data-g="tpl-open" data-id="${t.id}">Obre</button></div>`).join("")
    + `<p class="small faint" style="margin:10px 0 0">Pots veure-la i editar-la; la sessió en curs continua oberta.</p>` : `<div class="empty">Encara no tens plantilles.</div>`);
}
// Ordre de les plantilles (camp «ord», perquè es mantingui en sincronitzar)
const tplList = () => G().templates.map((t, n) => [t, n]).sort((a, b) => (a[0].ord ?? a[1]) - (b[0].ord ?? b[1]) || a[1] - b[1]).map(x => x[0]);
function moveTemplate(id, d) {
  const L = tplList(), k = L.findIndex(t => t.id === id), k2 = k + d;
  if (k < 0 || k2 < 0 || k2 >= L.length) return;
  [L[k], L[k2]] = [L[k2], L[k]];
  const now = Date.now();
  L.forEach((t, n) => { if (t.ord !== n) { t.ord = n; t.updated = now; } });
  save(); render();
}

// ——————————————————— PROGRÉS ———————————————————
function weekMuscleSets() {
  const from = addDays(todayKey(), -6), acc = {};
  for (const s of G().sessions) {
    if (s.date < from) continue;
    for (const it of s.items) {
      const n = it.sets.filter(x => x.done && isWork(x)).length;
      if (!n) continue;
      const e = exById(it.ex);
      e.pm.forEach(m => acc[m] = (acc[m] || 0) + n);
      e.sm.forEach(m => acc[m] = (acc[m] || 0) + n / 2);
    }
  }
  return Object.entries(acc).sort((a, b) => b[1] - a[1]);
}
function viewProgHome() {
  const ws = weekMuscleSets(), max = Math.max(1, ...ws.map(x => x[1]));
  let html = `<section class="card"><h2>Sèries per múscul <span class="sub">últims 7 dies</span></h2>`;
  html += ws.length ? ws.map(([m, n]) => `<div class="mbar"><span>${MUSCLE_LABEL[m]}</span><div class="bar"><div class="c-kcal" style="width:${n / max * 100}%"></div></div><b class="num">${fmt1(n)}</b></div>`).join("")
    + `<p class="small faint" style="margin:10px 0 0">Sèries efectives (sense escalfament). Els músculs secundaris compten mitja sèrie.</p>`
    : `<div class="empty">Encara no hi ha sessions aquesta setmana.</div>`;
  html += `</section>`;
  const map = new Map();
  for (const s of G().sessions) for (const it of s.items) if (it.sets.some(x => x.done)) {
    const m = map.get(it.ex) || { n: 0, last: 0 }; m.n++; m.last = Math.max(m.last, s.start); map.set(it.ex, m);
  }
  let list = [...map.entries()].sort((a, b) => b[1].last - a[1].last);
  if (GU.progQ.trim()) { const q = norm(GU.progQ); list = list.filter(([id]) => exSearchText(exById(id)).includes(q)); }
  html += `<h3 class="view-title">Progrés per exercici</h3><input class="input" type="search" id="gym-prog-q" placeholder="Cerca…" value="${esc(GU.progQ)}" style="margin-bottom:10px"><section class="card">`;
  html += list.length ? list.map(([id, m]) => {
    const h = exHistory(id), b = Math.max(0, ...h.flatMap(x => x.it.sets.map(setE1)));
    return `<div class="exrow" data-g="prog-open" data-id="${esc(id)}" role="button"><div class="grow"><div class="fname" data-nt>${esc(exName(id))}</div>
      <div class="fmac">${m.n} sessions · últim ${esc(fmtShort(keyOf(new Date(m.last))))}</div></div>${b ? `<div class="fk num">${fmt1(b)}<small>RM kg</small></div>` : ""}</div>`;
  }).join("") : `<div class="empty">Quan registris sessions, aquí veuràs l'evolució dels pesos de cada exercici.</div>`;
  return html + `</section>`;
}
function exSeries(id) {
  return exHistory(id).reverse().map(({ s, it }) => {
    const w = it.sets.filter(x => x.done && isWork(x));
    const top = w.reduce((b, x) => setE1(x) > setE1(b || {}) ? x : b, null);
    return { d: s.date, sid: s.id, e1: Math.max(0, ...w.map(setE1)), wmax: Math.max(0, ...w.map(x => numIn(x.w) || 0)),
      vol: w.reduce((t, x) => t + setVol(x), 0), reps: Math.max(0, ...w.map(x => numIn(x.reps) || 0)),
      time: Math.max(0, ...w.map(x => parseTime(x.time) || 0)), top, sets: w };
  });
}
function gymLineChart(pts, unit, dec = 1, markBest = true) {
  if (pts.length < 2) return `<div class="empty small">Calen almenys 2 sessions per dibuixar la gràfica.</div>`;
  const W = 340, H = 170, L = 38, R = 10, T = 12, B = 22, pw = W - L - R, ph = H - T - B;
  const vs = pts.map(p => p.v), span = Math.max(...vs) - Math.min(...vs) || Math.max(...vs) * 0.1 || 1;
  const lo = Math.max(0, Math.min(...vs) - span * 0.15), hi = Math.max(...vs) + span * 0.15;
  const t0 = parseKey(pts[0].d).getTime(), t1 = parseKey(pts[pts.length - 1].d).getTime();
  const x = (p, i) => L + (t1 === t0 ? (i / (pts.length - 1)) * pw : ((parseKey(p.d).getTime() - t0) / (t1 - t0)) * pw);
  const y = v => T + ph - ((v - lo) / (hi - lo)) * ph;
  const f = v => dec ? fmt1(v) : fmt(v);
  let g = `<g class="grid">`;
  for (const t of [lo, (lo + hi) / 2, hi]) g += `<line x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}"/><text x="${L - 6}" y="${y(t) + 3}" text-anchor="end">${hi >= 1000 ? (Math.round(t / 100) / 10).toLocaleString("ca-ES") + "k" : f(t)}</text>`;
  g += `</g>`;
  const best = markBest ? Math.max(...vs) : NaN;
  let m = `<path d="${pts.map((p, i) => `${i ? "L" : "M"}${x(p, i)},${y(p.v)}`).join("")}" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
  pts.forEach((p, i) => {
    m += `<circle cx="${x(p, i)}" cy="${y(p.v)}" r="${p.v === best ? 5 : 3.5}" fill="${p.v === best ? "var(--warn)" : "var(--accent)"}" stroke="var(--surface)" stroke-width="2"/>`;
    m += `<circle class="hit" cx="${x(p, i)}" cy="${y(p.v)}" r="13" data-tip="${esc(fmtShort(p.d))}: ${f(p.v)} ${unit}${p.tip ? " · " + esc(p.tip) : ""}"/>`;
  });
  m += `<text x="${L}" y="${H - 6}">${esc(fmtShort(pts[0].d))}</text><text x="${W - R}" y="${H - 6}" text-anchor="end">${esc(fmtShort(pts[pts.length - 1].d))}</text>`;
  return `<div class="chart"><svg viewBox="0 0 ${W} ${H}" role="img">${g}${m}</svg><div class="tip" hidden></div></div>`;
}
function viewProgEx() {
  const id = GU.progEx, e = exById(id), ser = exSeries(id), kind = e.kind;
  let html = `<div class="row" style="margin-bottom:10px"><button class="icon-btn" data-g="prog-back" aria-label="Enrere">${ICON.left}</button>
    <button class="ex-name big grow" data-nt data-g="ex-info" data-id="${esc(id)}">${esc(exName(id))}</button></div>`;
  if (!ser.length) return html + `<section class="card"><div class="empty">Encara no has registrat aquest exercici.</div></section>`;
  const hasW = ser.some(p => p.wmax > 0);
  const metrics = kind === "t" ? [["time", "Temps"]] : hasW ? [["e1rm", "RM est."], ["wmax", "Pes màx."], ["vol", "Volum"], ["reps", "Repes"]] : [["reps", "Repes màx."], ["vol", "Volum"]];
  if (!metrics.some(m => m[0] === GU.progMetric)) GU.progMetric = metrics[0][0];
  const met = GU.progMetric;
  const last = ser[ser.length - 1], bestE1 = Math.max(...ser.map(p => p.e1)), bestW = Math.max(...ser.map(p => p.wmax));
  if (kind !== "t") html += `<div class="kpis">
    ${hasW ? `<div class="kpi"><span>RM estimada (última)</span><b class="num">${fmt1(last.e1)} kg</b><small>millor: ${fmt1(bestE1)} kg</small></div>
    <div class="kpi"><span>Pes màxim</span><b class="num">${fmt1(bestW)} kg</b><small>últim: ${fmt1(last.wmax)} kg</small></div>` :
    `<div class="kpi"><span>Repes màximes</span><b class="num">${Math.max(...ser.map(p => p.reps))}</b><small>últim: ${last.reps}</small></div>`}
  </div>`;
  const unit = { e1rm: "kg", wmax: "kg", vol: "kg", reps: "rep", time: "s" }[met];
  const key = { e1rm: "e1", wmax: "wmax", vol: "vol", reps: "reps", time: "time" }[met];
  const pts = ser.filter(p => p[key] > 0).map(p => ({ d: p.d, v: p[key], tip: p.top ? setText(p.top, kind) : "" }));
  html += `<section class="card"><div class="seg" style="margin-bottom:12px">${metrics.map(([k, l]) => `<button class="${met === k ? "on" : ""}" data-g="prog-metric" data-v="${k}">${l}</button>`).join("")}</div>
    ${gymLineChart(pts, unit, met === "vol" || met === "reps" || met === "time" ? 0 : 1)}
    ${met === "e1rm" ? `<p class="small faint" style="margin:8px 0 0">RM estimada amb la millor sèrie de cada dia (pes, repes i RIR). El punt taronja és el millor registre.</p>` : ""}</section>`;
  if (kind !== "t" && hasW) {
    const rec = {};
    for (const p of ser) for (const x of p.sets) { const r = numIn(x.reps), w = numIn(x.w); if (r > 0 && w > 0 && r <= 20 && (!rec[r] || w > rec[r].w)) rec[r] = { w, d: p.d }; }
    const keys = Object.keys(rec).map(Number).sort((a, b) => a - b);
    if (keys.length) html += `<section class="card"><h2>Rècords per repeticions</h2><div class="table-wrap"><table class="data num"><thead><tr><th>Repes</th><th>Pes</th><th>Data</th></tr></thead><tbody>${keys.map(r => `<tr><td>${r}</td><td>${fmt1(rec[r].w)} kg</td><td>${esc(fmtShort(rec[r].d))}</td></tr>`).join("")}</tbody></table></div></section>`;
  }
  html += `<section class="card"><h2>Sessions</h2>${[...ser].reverse().slice(0, 30).map(p => `<div class="kv" data-g="sess-open" data-id="${p.sid}" role="button"><span>${esc(fmtShort(p.d))}</span><b class="num">${esc(p.sets.map(x => setText(x, kind)).join(" · "))}</b></div>`).join("")}</section>`;
  return html;
}

// ——————————————————— CALCULADORA RM / RIR ———————————————————
function viewCalc() {
  const c = GU.calc;
  return `<section class="card"><h2>La teva sèrie</h2>
    <div class="grid3">
      <label class="field"><span>Pes</span><div class="unit-input"><input class="input num" inputmode="decimal" data-gc="w" value="${esc(c.w)}" placeholder="100"><em>kg</em></div></label>
      <label class="field"><span>Repes</span><input class="input num" inputmode="numeric" data-gc="reps" value="${esc(c.reps)}" placeholder="8"></label>
      <label class="field"><span>RIR</span><input class="input num" inputmode="numeric" data-gc="rir" value="${esc(c.rir)}" placeholder="0"></label>
    </div>
    <div class="result-big"><b class="num" id="calc-rm">—</b><span class="muted">kg de RM estimada</span></div>
  </section>
  <section class="card"><h2>Repeticions amb un altre pes</h2>
    <label class="field"><span>Pes x</span><div class="unit-input"><input class="input num" inputmode="decimal" data-gc="x" value="${esc(c.x)}" placeholder="mateix pes"><em>kg</em></div></label>
    <div id="calc-rir"></div>
  </section>
  <section class="card"><h2>Pes per a cada nombre de repeticions</h2>
    <label class="field"><span>Deixant a la recambra</span><div class="seg">${[0, 1, 2, 3].map(r => `<button class="${+c.trir === r ? "on" : ""}" data-g="calc-trir" data-v="${r}">RIR ${r}</button>`).join("")}</div></label>
    <div id="calc-table"></div>
    <p class="small faint" style="margin:10px 2px 0">Estimació amb Brzycki (fins a 10 repes) i Epley (a partir de 10). És més fiable amb sèries de 3 a 10 repeticions i a prop del fallo.</p>
  </section>`;
}
function calcRefresh() {
  const c = GU.calc, w = numIn(c.w), reps = numIn(c.reps), rir = numIn(c.rir) || 0;
  const rm = w > 0 && reps > 0 ? e1RM(w, reps, rir) : 0;
  const elRM = $("#calc-rm"); if (!elRM) return;
  elRM.textContent = rm ? fmt1(rm) : "—";
  const x = numIn(c.x) || w;
  const box = $("#calc-rir"), tb = $("#calc-table");
  if (!rm) { box.innerHTML = `<div class="empty small">Escriu el pes i les repes que has fet.</div>`; tb.innerHTML = ""; return; }
  const rf = repsToFailure(rm, x);
  const pctX = x / rm * 100;
  box.innerHTML = rf < 1 ? `<div class="banner warn">Amb ${fmt1(x)} kg estàs per sobre de la teva RM estimada.</div>`
    : `<p class="small muted" style="margin:0 0 8px">${fmt1(x)} kg és el ${r0(pctX)}% de la RM</p><div class="rir-grid">${[0, 1, 2, 3, 4, 5].map(n => {
        const r = Math.floor(rf + 1e-6) - n;
        return `<div class="${n === 0 ? "f" : ""}"><span>${n === 0 ? "Fallo" : "RIR " + n}</span><b class="num">${r > 0 ? r : "—"}</b><small>${r > 0 ? (r === 1 ? "repe" : "repes") : ""}</small></div>`;
      }).join("")}</div>`;
  const tr = +c.trir || 0;
  tb.innerHTML = `<div class="table-wrap"><table class="data num"><thead><tr><th>Repes</th><th>Pes</th><th>% RM</th></tr></thead><tbody>${
    [1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20].map(r => { const kg = weightFor(rm, r, tr); return `<tr><td>${r}${tr ? ` <span class="faint">@RIR ${tr}</span>` : ""}</td><td>${fmt1(roundW(kg))} kg</td><td>${r0(kg / rm * 100)}%</td></tr>`; }).join("")
  }</tbody></table></div>`;
}

// ——————————————————— COMPARTIR: text per a Claude i enllaç de rutines ———————————————————
const setCode = x => x.t === "W" ? "W" : x.t === "F" ? "F" : x.t === "D" ? "D" : `R${setRIR(x)}`;
function sessionLines(s) {
  const L = [];
  s.items.forEach(it => {
    const k = exById(it.ex).kind, done = it.sets.filter(x => x.done || x.w !== "" || x.reps !== "" || x.time);
    if (!done.length) return;
    L.push(`- ${exName(it.ex)}: ${done.map(x => `${setCode(x)} ${setText(x, k)}`).join(" · ")}${it.note ? ` (${it.note})` : ""}`);
  });
  return L;
}
function claudeText() {
  const L = [`# Rècord: rutines i entrenos (${fmtLong(todayKey())})`,
    "Llegenda: W escalfament · R1 = sèrie a RIR 1 · F fallo · D drop set (↘ baixades sense descans) · kg×repes."];
  const T = tplList();
  L.push("", `## Plantilles (${T.length})`);
  for (const t of T) {
    L.push("", `### ${t.name || "Sense nom"}`);
    if (t.note) L.push(`Nota: ${t.note}`);
    const lb = blockLabels(t.items);
    t.items.forEach((it, n) => L.push(`${lb[n]}. ${exName(it.ex)}: ${targetSummary(it.sets)} · descans ${fmtRest(+it.rest || 0)}${it.ss ? " · superset amb l'anterior" : ""}${it.note ? ` · ${it.note}` : ""}`));
  }
  const a = G().active;
  if (a) { L.push("", `## Sessió en curs: ${a.name} (${fmtClock(Date.now() - a.start)})`, ...sessionLines(a)); }
  const from = addDays(todayKey(), -27);
  const ss = G().sessions.filter(s => s.date >= from).sort((x, y) => x.start - y.start);
  L.push("", `## Entrenos de les últimes 4 setmanes (${ss.length})`);
  for (const s of ss) {
    const st = sessionStats(s);
    L.push("", `### ${fmtShort(s.date)} · ${s.name} · ${fmtDur(st.dur)} · ${st.sets} sèries · ${fmt(st.vol)} kg`, ...sessionLines(s));
    if (s.note) L.push(`Notes: ${s.note}`);
  }
  return L.join("\n");
}
async function copyText(text, okMsg) {
  try { await navigator.clipboard.writeText(text); toast(okMsg); return true; }
  catch (e) {
    openSheet("Copia el text", `<textarea class="input" id="copy-box" rows="12" readonly>${esc(text)}</textarea><p class="small faint">Mantén premut per seleccionar-ho tot i copiar-ho.</p>`);
    const b = $("#copy-box"); if (b) { b.focus(); b.select(); }
    return false;
  }
}
const copyForClaude = () => copyText(claudeText(), "Copiat: enganxa'l al xat amb Claude");

// Rutines empaquetades (plantilles + exercicis propis + noms personalitzats que fan servir)
function tplPayload(list) {
  const ids = new Set(list.flatMap(t => t.items.map(i => i.ex)));
  return { v: 1, from: SYNC.user || S.profile.name || "",
    t: list.map(t => ({ name: t.name || "", note: t.note || "", items: t.items.map(it => ({ ex: it.ex, ss: !!it.ss, rest: +it.rest || 0, note: it.note || "",
      sets: it.sets.map(x => ({ t: x.t, rir: x.rir || "", reps: x.reps || "" })) })) })),
    c: G().custom.filter(c => ids.has(c.id)), a: Object.fromEntries(Object.entries(G().alias).filter(([k]) => ids.has(k))) };
}
const b64u = bytes => { let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
const unb64u = str => { const s = atob(str.replace(/-/g, "+").replace(/_/g, "/")); const b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i); return b; };
async function packPayload(o) {
  const bytes = new TextEncoder().encode(JSON.stringify(o));
  if (window.CompressionStream) {
    try { return "z" + b64u(new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer())); } catch (e) {}
  }
  return "j" + b64u(bytes);
}
async function unpackPayload(str) {
  const kind = str[0], bytes = unb64u(str.slice(1));
  const raw = kind === "z" ? new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer()) : bytes;
  return JSON.parse(new TextDecoder().decode(raw));
}
async function shareTemplatesLink() {
  const T = tplList(); if (!T.length) return toast("Encara no tens plantilles");
  const url = `${location.origin}${location.pathname}#rutines=${await packPayload(tplPayload(T))}`;
  const text = `${S.profile.name || SYNC.user || "Un amic"} t'envia ${T.length} rutines de Rècord. Obre l'enllaç per afegir-les a les teves:`;
  if (navigator.share) { try { await navigator.share({ title: "Rutines de Rècord", text, url }); return; } catch (e) { if (e && e.name === "AbortError") return; } }
  copyText(url, "Enllaç copiat");
}
async function payloadFromLink(link) {
  const m = String(link || "").match(/#rutines=([A-Za-z0-9_-]+)/);
  if (!m) throw new Error("link");
  return unpackPayload(m[1]);
}
async function importFromPrompt() {
  const link = prompt(tr("Enganxa l'enllaç de les rutines:"));
  if (!link) return;
  try { openImportSheet(await payloadFromLink(link)); } catch (e) { toast("Aquest enllaç no conté rutines"); }
}
async function checkShareHash() {
  if (!location.hash.startsWith("#rutines=")) return;
  const link = location.hash;
  try { history.replaceState(history.state, "", location.pathname + location.search); } catch (e) {}
  try { openImportSheet(await payloadFromLink(link)); } catch (e) { toast("L'enllaç de rutines no és vàlid"); }
}
function openImportSheet(o) {
  if (!o || !Array.isArray(o.t) || !o.t.length) return toast("No hi ha cap rutina per importar");
  GU.imp = o;
  openSheet("Rutines compartides", `<p class="small muted" style="margin:-4px 0 10px">${o.from ? `De <b data-nt>${esc(o.from)}</b> · ` : ""}${o.t.length} rutines. S'afegiran a les teves; no se'n substitueix cap.</p>
    ${o.t.map(t => `<div class="tpl"><div class="grow"><div class="tname" data-nt>${esc(t.name || tr("Sense nom"))}</div>
      <div class="tex" data-nt>${esc(t.items.map(it => (o.a && o.a[it.ex]) || (o.c || []).find(c => c.id === it.ex)?.name || exName(it.ex)).join(" · "))}</div></div></div>`).join("")}
    <div class="grid2" style="margin-top:12px"><button class="btn" data-action="sheet-close">Cancel·la</button><button class="btn primary" data-g="imp-do">Afegeix-les</button></div>`);
}
function importPayload(o) {
  for (const c of o.c || []) if (c && c.id && !G().custom.some(x => x.id === c.id)) G().custom.push(clone(c));
  for (const [k, v] of Object.entries(o.a || {})) if (!G().alias[k]) G().alias[k] = v;
  const L = G().templates, names = new Set(L.map(t => (t.name || "").toLowerCase()));
  let ord = L.length ? Math.max(...L.map((x, n) => x.ord ?? n)) + 1 : 0;
  const now = Date.now();
  for (const t of o.t) {
    let name = t.name || "Rutina";
    if (names.has(name.toLowerCase()) && o.from) name += ` (${o.from})`;
    L.push({ id: uid(), name, note: t.note || "", ord: ord++, updated: now, from: o.from || "",
      items: t.items.map(it => ({ id: uid(), ex: it.ex, ss: !!it.ss, rest: +it.rest || 0, note: it.note || "", sets: it.sets.map(x => ({ t: x.t, rir: x.t === "N" ? x.rir || "" : "", reps: x.reps || "" })) })) });
  }
  save();
  return o.t.length;
}

// ——————————————————— esdeveniments ———————————————————
function gymClick(e) {
  const a = e.target.closest("[data-g]");
  if (!a) return false;
  const g = a.dataset.g, s = curSession();
  const si = a.closest("[data-si]"), sj = a.closest("[data-sj]"), ti = a.closest("[data-ti]"), tj = a.closest("[data-tj]");
  switch (g) {
    case "view": GU.view = a.dataset.v; if (GU.view !== "prog") GU.progEx = null; render(); window.scrollTo({ top: 0 }); break;
    case "goto-session": GU.view = "train"; if (UI.tab !== "gym") setTab("gym"); else render(); break;
    // plantilles
    case "tpl-new": GU.tpl = { id: uid(), name: "", note: "", items: [] }; render(); break;
    case "tpl-edit": GU.tpl = clone(G().templates.find(t => t.id === a.dataset.id)); render(); window.scrollTo({ top: 0 }); break;
    case "tpl-cancel": GU.tpl = null; render(); break;
    case "tpl-save": {
      const t = GU.tpl;
      if (!t.name.trim()) { toast("Posa-li un nom"); $("[data-gt=name]").focus(); break; }
      if (!t.items.length) { toast("Afegeix almenys un exercici"); break; }
      t.updated = Date.now();
      const L = G().templates, k = L.findIndex(x => x.id === t.id);
      if (k >= 0) L[k] = t; else { t.ord = L.length ? Math.max(...L.map((x, n) => x.ord ?? n)) + 1 : 0; L.push(t); }
      GU.tpl = null; save();
      const act = G().active;
      if (act && act.tpl === t.id && confirm("Aplicar els canvis a la sessió en curs? (només a les sèries que encara no has fet)")) { applyTplToSession(t, act); gymSave(true); }
      render(); toast("Plantilla desada"); break;
    }
    case "tpl-dup": { const t = clone(GU.tpl); t.id = uid(); t.name += " (còpia)"; t.updated = Date.now(); G().templates.push(t); GU.tpl = null; save(); render(); toast("Plantilla duplicada"); break; }
    case "tpl-del": if (confirm("Eliminar la plantilla? L'historial no canvia.")) { G().templates = G().templates.filter(t => t.id !== GU.tpl.id); GU.tpl = null; save(); render(); } break;
    case "ts-add": { const it = GU.tpl.items[+ti.dataset.ti]; it.sets.push(newTplSet(it.sets[it.sets.length - 1])); render(); break; }
    case "ts-rm": { const it = GU.tpl.items[+ti.dataset.ti]; it.sets.splice(+tj.dataset.tj, 1); render(); break; }
    case "ti-menu": openItemMenu("tpl", +a.dataset.i); break;
    // sessió
    case "start-empty": case "start-tpl": {
      if (G().active) { toast("Ja tens una sessió en curs"); break; }
      const t = g === "start-tpl" ? G().templates.find(x => x.id === a.dataset.id) : null;
      G().active = sessionFromTemplate(t); GU.view = "train";
      // Tantes baixades com l'última vegada
      for (const it of G().active.items) { const pv = prevPlaceholders(it, G().active.id).rows; it.sets.forEach((x, j) => { const n = pv[j] && pv[j].drops ? pv[j].drops.length : 0; if (x.drops) while (x.drops.length < n) x.drops.push({ w: "", reps: "" }); }); }
      audioUnlock(); askNotiPermission();
      save(); syncWakeLock(); render(); window.scrollTo({ top: 0 });
      if (!t) openPicker("session");
      break;
    }
    case "si-menu": openItemMenu("session", +a.dataset.i); break;
    case "tag-cycle": {
      const it = s.items[+si.dataset.si], x = it.sets[+sj.dataset.sj];
      const order = ["W", "N", "F", "D"]; x.t = order[(order.indexOf(x.t) + 1) % 4];
      if (x.t === "D") x.drops ||= [{ w: "", reps: "" }]; else delete x.drops;
      gymSave(); refreshSetRow(+si.dataset.si, +sj.dataset.sj); break;
    }
    case "set-done": {
      const i = +si.dataset.si, j = +sj.dataset.sj, it = s.items[i], x = it.sets[j];
      x.done = !x.done;
      if (x.done) { s.lastI = i; x.at = Date.now(); } else delete x.at;
      audioUnlock();
      if (x.done) {
        const pv = prevPlaceholders(it, s.id).rows[j];
        if (pv) { if (x.w === "") x.w = pv.w ?? ""; if (x.reps === "") x.reps = pv.reps ?? ""; if (x.time === "") x.time = pv.time ?? ""; }
        if (pv && pv.drops && x.drops) x.drops.forEach((d, k) => { const pd = pv.drops[k]; if (pd && d.w === "" && d.reps === "") { d.w = pd.w ?? ""; d.reps = pd.reps ?? ""; } });
        // Descans de l'exercici (en un superset, posa 0 al primer per encadenar-lo amb el següent)
        if (!GU.edit) startRest(+it.rest || 0, exName(it.ex));
        announcePR(s, i, j);
      }
      gymSave(true); refreshSetRow(i, j); break;
    }
    case "ss-add": {
      const it = s.items[+si.dataset.si], last = it.sets[it.sets.length - 1] || { t: "N", grir: "", goal: "" };
      const t = last.t === "W" ? "N" : last.t;
      it.sets.push({ t, grir: last.grir, goal: last.goal, w: last.w, reps: "", rir: "", time: "", done: false, ...(t === "D" ? { drops: [{ w: "", reps: "" }] } : {}) });
      gymSave(true); render(); break;
    }
    case "drop-add": { const x = s.items[+si.dataset.si].sets[+sj.dataset.sj]; (x.drops ||= []).push({ w: "", reps: "" }); gymSave(true); refreshCard(+si.dataset.si); break; }
    case "drop-rm": { const x = s.items[+si.dataset.si].sets[+sj.dataset.sj]; x.drops.splice(+a.closest("[data-dk]").dataset.dk, 1); gymSave(true); refreshCard(+si.dataset.si); break; }
    case "sugg-use": { const x = s.items[+si.dataset.si].sets[+sj.dataset.sj]; x.w = a.dataset.w; gymSave(); refreshCard(+si.dataset.si); break; }
    case "goal-open": openGoalEditor(+a.dataset.i); break;
    case "ge-add": { const L = GU.ge.sets; L.push({ ...(L[L.length - 1] || { t: "N", rir: "1", reps: "8-12" }) }); renderGoalEditor(); break; }
    case "ge-rm": GU.ge.sets.splice(+a.closest("[data-gej]").dataset.gej, 1); renderGoalEditor(); break;
    case "ge-save": saveGoalEditor(); break;
    case "tpl-browse": openTplBrowser(); break;
    case "tpl-open": GU.tpl = clone(G().templates.find(t => t.id === a.dataset.id)); closeSheet(); render(); window.scrollTo({ top: 0 }); break;
    case "tpl-sort": GU.sort = !GU.sort; render(); break;
    case "tpl-move": moveTemplate(a.dataset.id, +a.dataset.d); break;
    case "share-claude": copyForClaude(); break;
    case "share-link": shareTemplatesLink(); break;
    case "share-import": importFromPrompt(); break;
    case "imp-do": { const n = importPayload(GU.imp); GU.imp = null; closeSheet(); GU.view = "train"; if (UI.tab !== "gym") setTab("gym"); else render(); toast(`${n} rutines afegides`); break; }
    case "ss-rm-last": { const it = s.items[+si.dataset.si]; it.sets.pop(); gymSave(true); render(); break; }
    case "rest-add": { const t = G().active && G().active.timer; if (t) { t.end += +a.dataset.v * 1000; t.total = Math.max(1, t.total + +a.dataset.v); t.fired = false; scheduleFallbackBell(t.end); gymSave(); updateTimerBar(); } break; }
    case "rest-skip": if (G().active) { G().active.timer = null; cancelFallbackBell(); closeSessionNoti(); gymSave(); updateTimerBar(); } break;
    case "sess-finish": finishSession(); break;
    case "sess-discard": if (confirm("Descartar la sessió? No es desarà res.")) { G().active = null; cancelFallbackBell(); closeSessionNoti(); save(); syncWakeLock(); updateTimerBar(); render(); } break;
    // menú d'exercici
    case "im": {
      const k = a.dataset.k, i = +a.dataset.i, list = k === "tpl" ? GU.tpl.items : s.items;
      const op = a.dataset.op;
      if (op === "replace") { openPicker(k === "tpl" ? "replace-tpl" : "replace-session", i); break; }
      if (op === "up" && i > 0) [list[i - 1], list[i]] = [list[i], list[i - 1]];
      if (op === "down" && i < list.length - 1) [list[i + 1], list[i]] = [list[i], list[i + 1]];
      if (op === "del") { if (k === "session" && list[i].sets.some(x => x.done) && !confirm("Aquest exercici té sèries fetes. Treure'l?")) break; list.splice(i, 1); }
      if (list[0]) list[0].ss = false;
      if (k === "session") gymSave(true);
      closeSheet(); render(); break;
    }
    // historial
    case "sess-open": openSessionDetail(a.dataset.id); break;
    case "sess-del": if (confirm("Eliminar aquesta sessió de l'historial?")) { const ds = G().sessions.find(x => x.id === a.dataset.id); if (ds && ds.posted) unpublishSession(ds); G().sessions = G().sessions.filter(x => x.id !== a.dataset.id); save(); closeSheet(); render(); toast("Sessió eliminada"); } break;
    case "post-publish": {
      const ps = G().sessions.find(x => x.id === a.dataset.id); if (!ps) break;
      a.disabled = true; a.textContent = tr("Publicant…");
      publishSession(ps, GU.postPhoto, ($("#post-cap") || {}).value || "").then(() => { closeSheet(); toast("Publicat al feed dels amics"); })
        .catch(err => { console.error(err); a.disabled = false; a.textContent = tr("Publica"); toast("No s'ha pogut publicar"); });
      break;
    }
    case "post-photo-rm": { GU.postPhoto = null; const box = $("#post-pick"); if (box) box.innerHTML = photoPickHTML(); break; }
    case "post-open": { const ps = G().sessions.find(x => x.id === a.dataset.id); if (ps) { closeSheet(); openPublishSheet(ps); } break; }
    case "post-remove": { const ps = G().sessions.find(x => x.id === a.dataset.id); if (ps && confirm("Treure aquest entrenament del feed?")) { unpublishSession(ps).then(() => { closeSheet(); toast("Tret del feed"); }); } break; }
    case "sess-edit": {
      if (G().active) { toast("Acaba primer la sessió en curs"); break; }
      GU.edit = clone(G().sessions.find(x => x.id === a.dataset.id)); GU.view = "train"; GU.tpl = null;
      closeSheet(); if (UI.tab !== "gym") setTab("gym"); else render(); window.scrollTo({ top: 0 }); break;
    }
    case "edit-cancel": GU.edit = null; render(); break;
    case "edit-save": {
      const ed = cleanSession(GU.edit), L = G().sessions, k = L.findIndex(x => x.id === ed.id);
      ed.prs = sessionPRs(ed);
      if (ed.posted) setTimeout(() => republishSession(ed), 0);
      if (k >= 0) { if (ed.items.length) L[k] = ed; else L.splice(k, 1); }
      GU.edit = null; GU.view = "hist"; save(); render(); toast("Sessió actualitzada"); break;
    }
    case "sess-to-tpl": {
      const src = G().sessions.find(x => x.id === a.dataset.id);
      GU.tpl = { id: uid(), name: src.name, note: "", items: src.items.map(it => ({ id: uid(), ex: it.ex, ss: !!it.ss, rest: it.rest || 0, note: it.note || "",
        sets: it.sets.map(x => ({ t: x.t, rir: x.t === "N" ? (x.grir || x.rir || "") : "", reps: x.goal || x.reps || x.time || "" })) })) };
      GU.view = "train"; closeSheet(); if (UI.tab !== "gym") setTab("gym"); else render(); window.scrollTo({ top: 0 }); break;
    }
    // exercicis
    case "ex-muscle": GU.exMuscle = a.dataset.v; GU.exLimit = 60; render(); break;
    case "ex-more": GU.exLimit += 100; render(); break;
    case "ex-info": e.stopPropagation(); openExInfo(a.dataset.id); break;
    case "alias-save": {
      const v = $("#ex-alias").value.trim();
      if (v) G().alias[a.dataset.id] = v; else delete G().alias[a.dataset.id];
      save(); closeSheet(); render(); toast("Nom desat"); break;
    }
    case "custom-new": openCustomEditor(null); break;
    case "custom-edit": openCustomEditor(G().custom.find(c => c.id === a.dataset.id)); break;
    case "custom-del": {
      const id = a.dataset.id;
      if (usedExerciseIds().has(id) && !confirm("Aquest exercici surt a plantilles o a l'historial. Eliminar-lo igualment? Allà sortirà com a «desconegut».")) break;
      G().custom = G().custom.filter(c => c.id !== id); save(); closeSheet(); render(); break;
    }
    case "cm-tog": {
      const arr = GU.customDraft[a.dataset.w], v = a.dataset.v, k = arr.indexOf(v);
      if (k >= 0) arr.splice(k, 1); else arr.push(v);
      a.classList.toggle("on", k < 0); break;
    }
    case "custom-save": {
      const name = $("#cx-name").value.trim();
      if (!name) { toast("Posa-li un nom"); break; }
      const d = GU.customDraft;
      if (!d.pm.length) { toast("Marca almenys un múscul principal"); break; }
      const kind = $("#cx-kind").value;
      const obj = { name, pm: d.pm, sm: d.sm.filter(m => !d.pm.includes(m)), eq: $("#cx-eq").value, kind, cat: kind === "t" ? "cardio" : "strength", imgs: 0 };
      let id = d.id;
      if (id) Object.assign(G().custom.find(c => c.id === id), obj);
      else { id = "c_" + uid(); G().custom.push({ id, ...obj }); }
      save();
      if (GU.pick) pickExercise(id); else { closeSheet(); render(); toast("Exercici desat"); }
      break;
    }
    case "pick": openPicker(a.dataset.mode); break;
    case "pick-muscle": GU.pickMuscle = a.dataset.v; renderPicker(); break;
    case "pick-ex": pickExercise(a.dataset.id); break;
    // progrés
    case "prog-open": GU.progEx = a.dataset.id; GU.view = "prog"; closeSheet(); if (UI.tab !== "gym") setTab("gym"); else { render(); window.scrollTo({ top: 0 }); } break;
    case "prog-back": GU.progEx = null; render(); break;
    case "prog-metric": GU.progMetric = a.dataset.v; render(); break;
    case "calc-trir": GU.calc.trir = a.dataset.v; $$("[data-g=calc-trir]").forEach(b => b.classList.toggle("on", b === a)); calcRefresh(); break;
    default: return false;
  }
  return true;
}
function gymInput(e) {
  const el = e.target;
  if (el.dataset.gs) {
    const s = curSession(), i = +el.closest("[data-si]").dataset.si, j = +el.closest("[data-sj]").dataset.sj;
    s.items[i].sets[j][el.dataset.gs] = el.value.trim();
    gymSave(); return true;
  }
  if (el.dataset.gd) {
    const s = curSession(), i = +el.closest("[data-si]").dataset.si, j = +el.closest("[data-sj]").dataset.sj, k = +el.closest("[data-dk]").dataset.dk;
    s.items[i].sets[j].drops[k][el.dataset.gd] = el.value.trim();
    gymSave(); return true;
  }
  if (el.dataset.gsDur != null) { const s = curSession(), m = parseInt(el.value, 10); if (m > 0) s.end = s.start + m * 60000; return true; }
  if (el.dataset.ge) { GU.ge.sets[+el.closest("[data-gej]").dataset.gej][el.dataset.ge] = el.value.trim(); return true; }
  if (el.dataset.gsTop) { curSession()[el.dataset.gsTop] = el.value; gymSave(); return true; }
  if (el.dataset.gt) { GU.tpl[el.dataset.gt] = el.value; return true; }
  if (el.dataset.gts && el.tagName === "INPUT") { GU.tpl.items[+el.closest("[data-ti]").dataset.ti].sets[+el.closest("[data-tj]").dataset.tj][el.dataset.gts] = el.value.trim(); return true; }
  if (el.dataset.gti === "note") { GU.tpl.items[+el.closest("[data-ti]").dataset.ti].note = el.value; return true; }
  if (el.dataset.gNote != null) { curSession().items[+el.dataset.gNote].note = el.value; gymSave(); return true; }
  if (el.dataset.gc) { GU.calc[el.dataset.gc] = el.value; calcRefresh(); return true; }
  if (el.id === "gym-ex-q" || el.id === "gym-prog-q") {
    if (el.id === "gym-ex-q") { GU.exQ = el.value; GU.exLimit = 60; } else GU.progQ = el.value;
    const pos = el.selectionStart, id = el.id;
    render();
    const q = $("#" + id); q.focus(); try { q.setSelectionRange(pos, pos); } catch (_) {}
    return true;
  }
  if (el.id === "gym-pick-q") { GU.pickQ = el.value; renderPicker(true); return true; }
  return false;
}
function gymChange(e) {
  const el = e.target;
  if (el.dataset.ge === "t") {
    const st = GU.ge.sets[+el.closest("[data-gej]").dataset.gej];
    st.t = el.value; if (st.t === "N" && !st.rir) st.rir = "1"; if (st.t !== "N") st.rir = "";
    renderGoalEditor(); return true;
  }
  if (el.dataset.geTpl != null) { GU.ge.toTpl = el.checked; return true; }
  if (el.dataset.geRest != null) { GU.ge.rest = +el.value; return true; }
  if (el.dataset.gts === "t") {
    const it = GU.tpl.items[+el.closest("[data-ti]").dataset.ti], st = it.sets[+el.closest("[data-tj]").dataset.tj];
    st.t = el.value; if (st.t === "N" && !st.rir) st.rir = "1"; if (st.t !== "N") st.rir = "";
    render(); return true;
  }
  if (el.dataset.gti === "rest") { GU.tpl.items[+el.closest("[data-ti]").dataset.ti].rest = +el.value; return true; }
  if (el.dataset.gti === "ss") { GU.tpl.items[+el.closest("[data-ti]").dataset.ti].ss = el.checked; render(); return true; }
  if (el.dataset.gRest != null) { curSession().items[+el.dataset.gRest].rest = +el.value; gymSave(); return true; }
  if (el.dataset.gSs != null) { curSession().items[+el.dataset.gSs].ss = el.checked; gymSave(); render(); return true; }
  return false;
}
// En tancar el full del menú de sessió, refresca (descans/nota canviats)
function gymSheetClosed() { if (UI.tab === "gym" && curSession() && !GU.tpl) render(); }
