"use strict";
/* Avisos i xats privats amb els amics.
   - Avisos: notis/{destinatari}/items/{id}. Els escriu qui fa l'acció (entreno publicat, aplaudiment, comentari,
     missatge) i només els pot llegir el destinatari. Les regles només deixen escriure-hi els amics que ha acceptat.
   - Xats: chats/{uidA_uidB} amb l'últim missatge, i els missatges a chats/{id}/msgs.
   L'app consulta els avisos cada minut mentre és oberta (o en segon pla, si el mòbil la deixa viva) i els mostra
   com a notificació del sistema si no la tens davant. Amb l'app tancada del tot no arriben: per això caldria
   un servidor que enviés notificacions push (Firebase Cloud Functions, pla Blaze). */

// Traduccions al castellà dels textos nous
Object.assign(ES_DICT, {
  "Xats": "Chats", "Rànquing": "Ranking", "Rutines": "Rutinas", "Comparteix": "Compartir", "Copia per a Claude": "Copiar para Claude",
  "Enllaç amb les meves rutines": "Enlace con mis rutinas", "Importa rutines d'un enllaç": "Importar rutinas de un enlace", "Ordena": "Ordenar", "Fet": "Hecho",
  "Posa-la": "Ponerla", "+ Baixada": "+ Bajada", "puja": "sube", "baixa": "baja", "igual": "igual", "Posa objectius": "Poner objetivos",
  "Edita sèries i objectius": "Editar series y objetivos", "Rutines compartides": "Rutinas compartidas", "Afegeix-les": "Añadirlas", "Afegeix-la a les meves rutines": "Añadirla a mis rutinas",
  "Escriu un missatge…": "Escribe un mensaje…", "Escriu-li": "Escríbele", "Tu": "Tú", "Avisos": "Avisos", "Envia": "Enviar", "Entrenos": "Entrenos",
  "ha fet": "ha hecho", "ha aplaudit el teu entreno": "ha aplaudido tu entreno", "ha comentat el teu entreno": "ha comentado tu entreno",
  "Fes una foto": "Hacer una foto", "Una altra": "Otra", "Galeria": "Galería", "Foto opcional.": "Foto opcional.",
  "Enganxa l'enllaç de les rutines:": "Pega el enlace de las rutinas:", "Durada": "Duración", "Encara no us heu escrit res.": "Todavía no os habéis escrito nada.",
  "Desat a la sessió": "Guardado en la sesión", "Desat a la sessió i a la plantilla": "Guardado en la sesión y en la plantilla",
});

const SO = {
  notis: [], chats: [], chat: null, loaded: false, polling: false, lastPoll: 0, err: null,
  seen: 0, chatSeen: {}, shown: 0, cleaned: false,
};
const SO_KEY = () => `record.social.${SYNC.uid}`;
function soLoadLocal() {
  try { const o = JSON.parse(localStorage.getItem(SO_KEY())) || {}; SO.seen = o.seen || 0; SO.chatSeen = o.chatSeen || {}; SO.shown = o.shown || Date.now(); }
  catch (e) { SO.seen = 0; SO.chatSeen = {}; SO.shown = Date.now(); }
  SO.uid = SYNC.uid;
}
const soSaveLocal = () => { try { localStorage.setItem(SO_KEY(), JSON.stringify({ seen: SO.seen, chatSeen: SO.chatSeen, shown: SO.shown })); } catch (e) {} };
const soReady = () => SYNC.state === "in" && FB && SYNC.uid;
const chatId = (a, b) => [a, b].sort().join("_");
const friendBy = uid => FR.friends.find(f => f.uid === uid) || null;
const tsMs = d => d.t || (d.ts && d.ts.toMillis ? d.ts.toMillis() : 0);

// ——— comptadors ———
const unreadNotis = () => SO.notis.filter(n => n.type !== "msg" && tsMs(n) > SO.seen).length;
const chatUnread = c => { const o = c.members.find(m => m !== SYNC.uid); return c.last && c.last.from !== SYNC.uid && (c.last.t || 0) > (SO.chatSeen[o] || 0); };
const unreadChats = () => SO.chats.filter(chatUnread).length;
function socialBadges() {
  const tb = $("#tabbar [data-tab=friends]");
  if (tb) tb.classList.toggle("badge", FR.incoming.length > 0 || unreadNotis() > 0 || unreadChats() > 0);
  const bell = $("#so-bell");
  if (bell) bell.innerHTML = bellInner();
}
const bellInner = () => `🔔${unreadNotis() ? `<span class="dot-n">${unreadNotis()}</span>` : ""}`;
const socialBellHTML = () => SYNC.state === "in" ? `<button class="icon-btn so-bell" id="so-bell" data-so="notis" aria-label="Avisos">${bellInner()}</button>` : "";

// ——— enviar avisos ———
async function notifyUser(to, o) {
  if (!soReady() || !to || to === SYNC.uid) return;
  try { await FB.addDoc(FB.collection(FB.db, "notis", to, "items"), { ...o, from: SYNC.uid, fromUser: SYNC.user, t: Date.now(), ts: FB.serverTimestamp() }); }
  catch (e) { console.warn("avís no enviat", e && e.code); }
}
async function notifyFriendsPost(s, post) {
  if (!soReady()) return;
  try { await friendsLoad(); } catch (e) {}
  const ok = FR.friends.filter(f => f.status === "ok");
  await Promise.all(ok.map(f => notifyUser(f.uid, { type: "post", pid: s.id, puid: SYNC.uid, title: post.title, dur: post.dur })));
}

// ——— rebre ———
async function socialPoll(force) {
  if (!soReady() || SO.polling) return;
  if (SO.uid !== SYNC.uid) { soLoadLocal(); SO.notis = []; SO.chats = []; SO.chat = null; }
  if (!force && Date.now() - SO.lastPoll < 55000) return;
  SO.polling = true; SO.lastPoll = Date.now();
  try {
    const [nq, cq] = await Promise.all([
      FB.getDocs(FB.query(FB.collection(FB.db, "notis", SYNC.uid, "items"), FB.orderBy("t", "desc"), FB.limit(50))),
      FB.getDocs(FB.query(FB.collection(FB.db, "chats"), FB.where("members", "array-contains", SYNC.uid))),
    ]);
    const notis = []; nq.forEach(d => notis.push({ id: d.id, ...d.data() }));
    const chats = []; cq.forEach(d => chats.push({ id: d.id, ...d.data() }));
    chats.sort((a, b) => (b.updated || 0) - (a.updated || 0));
    SO.notis = notis; SO.chats = chats; SO.loaded = true; SO.err = null;
    announceNew();
    if (!SO.cleaned) { SO.cleaned = true; cleanOldNotis(); }
  } catch (e) {
    console.warn(e);
    SO.err = e && e.code === "permission-denied" ? "Per als avisos i els xats cal actualitzar les regles de Firestore (LLEGEIX-ME)" : null;
  }
  SO.polling = false;
  socialBadges();
  if (UI.tab === "friends" && FR.view === "chat" && !SO.chat) frRender();
}
// Avisos nous des de l'última vegada: notificació del sistema si l'app no és al davant, i si no, un missatge breu
function announceNew() {
  const fresh = SO.notis.filter(n => tsMs(n) > SO.shown).sort((a, b) => tsMs(a) - tsMs(b));
  if (!fresh.length) return;
  SO.shown = Math.max(...fresh.map(tsMs)); soSaveLocal();
  const visible = document.visibilityState === "visible";
  for (const n of fresh.slice(-4)) {
    if (n.type === "msg" && visible && SO.chat && SO.chat.uid === n.from) continue;
    const txt = notiText(n);
    if (visible) toast(txt);
    else socialSystemNoti(n, txt);
  }
}
async function socialSystemNoti(n, txt) {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  try {
    const reg = await swReg(), sw = reg && reg.active; if (!sw) return;
    const f = friendBy(n.from);
    sw.postMessage({ type: "social", tag: `record-social-${n.type === "msg" ? "msg-" + n.from : n.id}`, title: n.type === "msg" ? n.fromUser : "Rècord",
      body: n.type === "msg" ? msgPreview(n) : txt, icon: f && f.avatar && f.avatar.length < 60000 ? f.avatar : undefined,
      url: location.href.split("#")[0] + (n.type === "msg" ? `#xat=${n.from}` : "#avisos") });
  } catch (e) {}
}
async function cleanOldNotis() {
  const old = SO.notis.filter(n => tsMs(n) && tsMs(n) < Date.now() - 30 * 86400000);
  for (const n of old) { try { await FB.deleteDoc(FB.doc(FB.db, "notis", SYNC.uid, "items", n.id)); } catch (e) {} }
}
const msgPreview = n => n.kind === "tpl" ? `📋 ${tr("Rutina")} «${n.title || ""}»` : n.kind === "sess" ? `🏋️ ${tr("Entreno")} «${n.title || ""}»` : (n.text || "");
function notiText(n) {
  const who = n.fromUser || "?", ti = n.title ? postTitle(n.title) : "";
  if (n.type === "post") return `${who} ${tr("ha fet")} ${ti}${n.dur ? ` (${fmtDur(n.dur)})` : ""}`;
  if (n.type === "kudos") return `${who} ${tr("ha aplaudit el teu entreno")} ${ti}`;
  if (n.type === "comment") return `${who} ${tr("ha comentat el teu entreno")} ${ti}: «${n.text || ""}»`;
  if (n.type === "msg") return `${who}: ${msgPreview(n)}`;
  return who;
}

// ——— vista d'avisos ———
function openNotis() {
  const L = SO.notis.filter(n => n.type !== "msg");
  const icon = { post: "🏋️", kudos: "👏", comment: "💬" };
  openSheet("Avisos", (SO.err ? `<div class="banner warn"><span>${esc(SO.err)}</span></div>` : "") + (L.length ? L.map(n => {
    const f = friendBy(n.from) || { user: n.fromUser };
    return `<div class="noti ${tsMs(n) > SO.seen ? "new" : ""}" data-so="noti-open" data-id="${esc(n.id)}" role="button">${avatarHTML(f, 38)}
      <div class="grow"><div data-nt>${icon[n.type] || ""} ${esc(notiText(n))}</div><div class="small faint">${esc(timeAgo(tsMs(n)))}</div></div></div>`;
  }).join("") : `<div class="empty">Aquí sortiran els entrenos que publiquin els teus amics i els aplaudiments i comentaris als teus.</div>`)
  + `<p class="small faint" style="margin:10px 0 0">Arriben mentre tens l'app oberta o en segon pla. Amb l'app tancada del tot, no.</p>`);
  SO.seen = Math.max(SO.seen, ...SO.notis.map(tsMs), 0); soSaveLocal(); socialBadges();
}

// ——— xats ———
function viewChats() {
  if (!SO.loaded && !SO.polling) setTimeout(() => socialPoll(true), 0);
  if (!FR.loaded && !FR.loading) setTimeout(() => friendsLoad(), 0);
  const people = FR.friends.filter(f => f.status === "ok");
  const byUid = Object.fromEntries(SO.chats.map(c => [c.members.find(m => m !== SYNC.uid), c]));
  const rows = people.map(f => ({ f, c: byUid[f.uid] })).sort((a, b) => ((b.c && b.c.updated) || 0) - ((a.c && a.c.updated) || 0));
  let html = SO.err ? `<div class="banner warn"><span>${esc(SO.err)}</span></div>` : "";
  html += `<section class="card">${rows.length ? rows.map(({ f, c }) => {
    const un = c && chatUnread(c);
    return `<div class="chat-row ${un ? "new" : ""}" data-so="chat-open" data-uid="${esc(f.uid)}" role="button">${avatarHTML(f, 44)}
      <div class="grow" data-nt><div class="row" style="justify-content:space-between"><b>${esc(f.user)}</b>${c && c.last ? `<span class="small faint">${esc(timeAgo(c.last.t || 0))}</span>` : ""}</div>
      <div class="small ${un ? "" : "muted"} ellip">${c && c.last ? `${c.last.from === SYNC.uid ? tr("Tu") + ": " : ""}${esc(msgPreview(c.last))}` : `<span class="faint">${tr("Escriu-li")}</span>`}</div></div>
      ${un ? `<span class="dot-n">●</span>` : ""}</div>`;
  }).join("") : `<div class="empty">${FR.loading ? "Carregant…" : "Quan tinguis amics, aquí podràs xatejar-hi i enviar-los rutines i entrenos."}</div>`}</section>`;
  return html;
}
async function chatOpen(uid) {
  const f = friendBy(uid); if (!f) { await friendsLoad(); }
  const ff = friendBy(uid) || { uid, user: "?" };
  SO.chat = { uid, user: ff.user, cid: chatId(SYNC.uid, uid), msgs: [], lastT: 0, loading: true, draft: "" };
  FR.view = "chat"; if (UI.tab !== "friends") setTab("friends"); else render();
  window.scrollTo({ top: 0 });
  await chatLoad();
}
async function chatLoad() {
  const ch = SO.chat; if (!ch) return;
  try {
    const q = await FB.getDocs(FB.query(FB.collection(FB.db, "chats", ch.cid, "msgs"), FB.orderBy("t", "desc"), FB.limit(80)));
    const L = []; q.forEach(d => L.push({ id: d.id, ...d.data() }));
    ch.msgs = L.reverse();
  } catch (e) { if (!(e && e.code === "permission-denied")) console.warn(e); ch.msgs = []; }  // encara no existeix el xat
  ch.lastT = Math.max(0, ...ch.msgs.map(m => m.t || 0));
  ch.loading = false; chatSeenNow();
  chatRender(true);
}
async function chatPollMsgs() {
  const ch = SO.chat; if (!ch || ch.loading || ch.busy || document.visibilityState !== "visible" || UI.tab !== "friends") return;
  ch.busy = true;
  try {
    const q = await FB.getDocs(FB.query(FB.collection(FB.db, "chats", ch.cid, "msgs"), FB.where("t", ">", ch.lastT), FB.orderBy("t", "asc"), FB.limit(50)));
    const L = []; q.forEach(d => L.push({ id: d.id, ...d.data() }));
    const nw = L.filter(m => !ch.msgs.some(x => x.id === m.id));
    if (nw.length) { ch.msgs.push(...nw); ch.lastT = Math.max(ch.lastT, ...nw.map(m => m.t || 0)); chatSeenNow(); chatRender(true); }
  } catch (e) {}
  ch.busy = false;
}
function chatSeenNow() {
  const ch = SO.chat; if (!ch) return;
  SO.chatSeen[ch.uid] = Math.max(Date.now(), ch.lastT); soSaveLocal(); socialBadges();
}
function viewChat() {
  const ch = SO.chat, f = friendBy(ch.uid) || { user: ch.user };
  return `<div class="chat-head card"><button class="icon-btn sm" data-so="chat-back" aria-label="Enrere">${ICON.left}</button>${avatarHTML(f, 36)}<b data-nt class="grow">${esc(f.user)}</b></div>
    <div class="chat-msgs" id="chat-msgs">${ch.loading ? `<p class="small faint">Carregant…</p>` : ch.msgs.length ? ch.msgs.map(msgHTML).join("") : `<div class="empty">Encara no us heu escrit res.</div>`}</div>
    <div class="chat-bar"><button class="icon-btn" data-so="chat-attach" aria-label="Envia una rutina o un entreno">${ICON.plus}</button>
      <input class="input grow" id="chat-in" maxlength="1000" placeholder="Escriu un missatge…" autocomplete="off" value="${esc(ch.draft || "")}">
      <button class="btn primary sm" data-so="chat-send">Envia</button></div>`;
}
function msgHTML(m) {
  const mine = m.from === SYNC.uid, time = m.t ? new Date(m.t).toLocaleTimeString(LOC(), { hour: "2-digit", minute: "2-digit" }) : "";
  const day = m.t ? fmtShort(keyOf(new Date(m.t))) : "";
  let inner = "";
  if (m.kind === "tpl" && m.data) {
    const t = m.data.t && m.data.t[0];
    inner = `<div class="mcard"><b>📋 ${esc(t ? t.name : tr("Rutina"))}</b>
      <div class="small">${t ? t.items.map(it => `${esc((m.data.a && m.data.a[it.ex]) || ((m.data.c || []).find(c => c.id === it.ex) || {}).name || exName(it.ex))} <span class="faint">${esc(targetSummary(it.sets))}</span>`).join("<br>") : ""}</div>
      ${mine ? "" : `<button class="btn sm primary" data-so="msg-import" data-id="${esc(m.id)}" style="margin-top:8px">Afegeix-la a les meves rutines</button>`}</div>`;
  } else if (m.kind === "sess" && m.data) {
    const p = m.data;
    inner = `<div class="mcard"><b>🏋️ ${esc(postTitle(p.title))}</b><div class="small muted">${esc(fmtShort(p.date))} · ${fmtDur(p.dur)} · ${p.sets} sèries · ${fmt(p.vol)} kg</div>
      <div class="small">${(p.items || []).map(it => `${esc(postExName(it))}: <span class="faint">${esc(it.s)}</span>`).join("<br>")}</div></div>`;
  }
  if (m.text) inner += `<div class="mtext">${esc(m.text)}</div>`;
  return `<div class="msg ${mine ? "me" : ""}" data-nt>${inner}<span class="mtime" title="${esc(day)}">${esc(time)}</span></div>`;
}
function chatRender(scroll) {
  if (UI.tab !== "friends" || FR.view !== "chat" || !SO.chat) return;
  const box = $("#chat-msgs");
  if (!box) { render(); }
  else box.innerHTML = SO.chat.loading ? `<p class="small faint">Carregant…</p>` : SO.chat.msgs.length ? SO.chat.msgs.map(msgHTML).join("") : `<div class="empty">Encara no us heu escrit res.</div>`;
  if (scroll) requestAnimationFrame(() => window.scrollTo({ top: document.body.scrollHeight }));
}
async function chatSend(kind = "text", data = null, title = "") {
  const ch = SO.chat; if (!ch || !soReady()) return;
  const inp = $("#chat-in"), text = kind === "text" ? (inp ? inp.value.trim() : "") : "";
  if (kind === "text" && !text) return;
  const t = Date.now(), me = SYNC.uid;
  const last = { from: me, t, kind, text: text.slice(0, 140), title };
  const msg = { from: me, t, ts: FB.serverTimestamp(), kind, text, ...(data ? { data } : {}), ...(title ? { title } : {}) };
  const tmp = { id: "tmp" + t, ...msg, pending: true };
  ch.msgs.push(tmp); ch.draft = ""; if (inp) inp.value = "";
  chatRender(true);
  try {
    await FB.setDoc(FB.doc(FB.db, "chats", ch.cid), { members: [me, ch.uid].sort(), users: { [me]: SYNC.user, [ch.uid]: ch.user }, last, updated: t }, { merge: true });
    const ref = await FB.addDoc(FB.collection(FB.db, "chats", ch.cid, "msgs"), msg);
    tmp.id = ref.id; delete tmp.pending; ch.lastT = Math.max(ch.lastT, t);
    const c = SO.chats.find(x => x.id === ch.cid);
    if (c) { c.last = last; c.updated = t; } else SO.chats.unshift({ id: ch.cid, members: [me, ch.uid].sort(), last, updated: t });
    chatSeenNow();
    notifyUser(ch.uid, { type: "msg", kind, text: text.slice(0, 140), title });
  } catch (e) {
    console.error(e);
    ch.msgs = ch.msgs.filter(x => x !== tmp); chatRender();
    toast(e && e.code === "permission-denied" ? "Cal actualitzar les regles de Firestore (LLEGEIX-ME)" : "No s'ha pogut enviar");
  }
}
function openAttach() {
  const T = tplList(), ss = [...G().sessions].sort((a, b) => b.start - a.start).slice(0, 12);
  openSheet("Envia", `<h3 class="view-title" style="margin-top:0">Rutines</h3>
    ${T.length ? T.map(t => `<div class="tpl"><div class="grow"><div class="tname" data-nt>${esc(t.name || tr("Sense nom"))}</div><div class="tex" data-nt>${esc(t.items.map(i => exName(i.ex)).join(" · "))}</div></div>
      <button class="btn sm primary" data-so="send-tpl" data-id="${t.id}">Envia</button></div>`).join("") : `<p class="small faint">Encara no tens plantilles.</p>`}
    <h3 class="view-title">Entrenos</h3>
    ${ss.length ? ss.map(s => { const st = sessionStats(s); return `<div class="tpl"><div class="grow"><div class="tname" data-nt>${esc(s.name)}</div><div class="tsub">${esc(fmtShort(s.date))} · ${fmtDur(st.dur)} · ${st.sets} sèries</div></div>
      <button class="btn sm primary" data-so="send-sess" data-id="${s.id}">Envia</button></div>`; }).join("") : `<p class="small faint">Encara no has registrat cap entreno.</p>`}`);
}
function sessForChat(s) {
  const st = sessionStats(s);
  return { title: s.name, date: s.date, dur: st.dur, sets: st.sets, vol: Math.round(st.vol),
    items: s.items.map(it => { const k = exById(it.ex).kind; const ws = it.sets.filter(x => x.done && isWork(x)); return { ex: it.ex, n: exName(it.ex), s: (ws.length ? ws : it.sets.filter(x => x.done)).map(x => setText(x, k)).join(" · ") }; }) };
}

// ——— esdeveniments ———
document.addEventListener("click", e => {
  const a = e.target.closest("[data-so]"); if (!a) return;
  const k = a.dataset.so;
  if (k === "notis") openNotis();
  else if (k === "noti-open") {
    const n = SO.notis.find(x => x.id === a.dataset.id); closeSheet();
    if (!n) return;
    if (n.type === "msg") chatOpen(n.from);
    else { FR.view = "feed"; FR.feedLoaded = false; if (UI.tab !== "friends") setTab("friends"); else render(); feedLoad(true); }
  }
  else if (k === "chat-open") chatOpen(a.dataset.uid);
  else if (k === "chat-back") { SO.chat = null; render(); window.scrollTo({ top: 0 }); }
  else if (k === "chat-send") chatSend();
  else if (k === "chat-attach") openAttach();
  else if (k === "send-tpl") { const t = G().templates.find(x => x.id === a.dataset.id); if (t) { closeSheet(); chatSend("tpl", tplPayload([t]), t.name); } }
  else if (k === "send-sess") { const s = G().sessions.find(x => x.id === a.dataset.id); if (s) { closeSheet(); chatSend("sess", sessForChat(s), s.name); } }
  else if (k === "msg-import") { const m = SO.chat && SO.chat.msgs.find(x => x.id === a.dataset.id); if (m && m.data) openImportSheet(m.data); }
});
document.addEventListener("keydown", e => { if (e.key === "Enter" && e.target.id === "chat-in") { e.preventDefault(); chatSend(); } });
document.addEventListener("input", e => { if (e.target.id === "chat-in" && SO.chat) SO.chat.draft = e.target.value; });

// Consulta periòdica: avisos cada minut; el xat obert, cada 4 s
setInterval(() => { if (soReady()) socialPoll(); }, 15000);
setInterval(() => { if (soReady() && SO.chat) chatPollMsgs(); }, 4000);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && soReady()) { socialPoll(Date.now() - SO.lastPoll > 15000); chatPollMsgs(); } });

// Obrir des d'una notificació (#xat=uid o #avisos)
function openFromUrl(url) {
  const h = String(url || "").split("#")[1] || "";
  if (!h) return false;
  if (h.startsWith("xat=")) { const uid = h.slice(4); const go = () => soReady() ? chatOpen(uid) : setTimeout(go, 500); go(); return true; }
  if (h === "avisos") { const go = () => soReady() ? (setTab("friends"), socialPoll(true).then(openNotis)) : setTimeout(go, 500); go(); return true; }
  return false;
}
if (navigator.serviceWorker) navigator.serviceWorker.addEventListener("message", e => { if (e.data && e.data.type === "open") openFromUrl(e.data.url); });
window.addEventListener("hashchange", () => { checkShareHash(); checkSocialHash(); });
function checkSocialHash() {
  if (!/^#(xat=|avisos$)/.test(location.hash)) return;
  const h = location.hash;
  try { history.replaceState(history.state, "", location.pathname + location.search); } catch (err) {}
  openFromUrl(h);
}
