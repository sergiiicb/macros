// Service worker: l'app funciona sense connexió un cop oberta per primer cop.
const VERSION = "macros-v23";
const SHELL = ["./", "index.html", "styles.css", "app.js", "core.js", "foods.js", "gym-db.js", "gym.js", "sync.js", "friends.js", "social.js", "i18n.js", "firebase-config.js",
  "lib/firebase-app.js", "lib/firebase-auth.js", "lib/firebase-firestore-lite.js", "manifest.webmanifest",
  "icons/icon-192.png", "icons/icon-512.png", "icons/badge-96.png", "sounds/bell.mp3", "icons/apple-touch-icon.png"];

self.addEventListener("install", e => {
  // cache:"reload": baixa els fitxers del servidor, no de la memòria del navegador (evita barrejar versions)
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: "reload" })))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION && k !== "macros-cdn" && k !== "gym-img").map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET") return;
  // Fitxers de l'app: xarxa primer (per rebre actualitzacions), memòria cau si no hi ha connexió
  // Si la xarxa no respon en 3 s (cobertura dolenta, gimnàs…), s'obre amb la còpia guardada i la xarxa l'actualitza per a la propera vegada
  if (url.origin === location.origin) {
    // Només es fan servir i es guarden respostes correctes: un error de xarxa (404, 503…) no substitueix mai la còpia bona
    const net = fetch(e.request, { cache: "no-cache" }).then(r => {
      if (r.ok) { const cp = r.clone(); caches.open(VERSION).then(c => c.put(e.request, cp)); }
      return r;
    }, () => null);
    const good = net.then(r => r && r.ok ? r : null);
    const ok = r => r && r.ok ? r : null;
    const cached = () => caches.match(e.request).then(ok)
      .then(r => r || caches.match(e.request, { ignoreSearch: true }).then(ok))
      .then(r => r || (e.request.mode === "navigate" ? caches.match("index.html").then(ok) : null));
    const slow = new Promise(res => setTimeout(res, 3000)).then(cached);
    e.respondWith(
      Promise.race([good, slow])
        .then(r => r || good.then(g => g || cached()))
        .then(r => r || net.then(n => n || new Response("", { status: 504 })))
    );
    e.waitUntil(net);
    return;
  }
  // Fotos dels exercicis: memòria cau primer (després funcionen sense connexió)
  if (url.hostname === "raw.githubusercontent.com" && url.pathname.includes("/free-exercise-db/")) {
    e.respondWith(caches.open("gym-img").then(async c => {
      const hit = await c.match(e.request);
      if (hit) return hit;
      const r = await fetch(e.request);
      if (r.ok) c.put(e.request, r.clone());
      return r;
    }));
    return;
  }
  // Lector d'etiquetes (Tesseract) des del CDN: memòria cau primer
  if (url.hostname === "cdn.jsdelivr.net" || url.hostname.endsWith("projectnaptha.com")) {
    e.respondWith(caches.open("macros-cdn").then(async c => {
      const hit = await c.match(e.request);
      if (hit) return hit;
      const r = await fetch(e.request);
      if (r.ok) c.put(e.request, r.clone());
      return r;
    }));
  }
});

// Tocar la notificació de l'entreno torna a obrir l'app
self.addEventListener("notificationclick", e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(cs => {
    const url = (e.notification.data && e.notification.data.url) || "./";
    for (const c of cs) if ("focus" in c) { if (url.includes("#")) c.postMessage({ type: "open", url }); return c.focus(); }
    return self.clients.openWindow(url);
  }));
});

// ——— notificació del descans ———
// L'app avisa quan surts amb un descans en marxa. El SW mostra el compte enrere (a Android s'actualitza
// cada segon al mateix lloc) i, en acabar, el substitueix per «Descans acabat» amb so i vibració.
// Qualsevol missatge nou (un altre descans, tornar a l'app, saltar-lo) tanca les anteriors.
const SESSION_TAGS = ["record-session", "record-rest-end"];
let restToken = 0;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const clock = ms => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
async function closeSession() {
  const ns = await self.registration.getNotifications();
  ns.forEach(n => { if (!n.tag || SESSION_TAGS.includes(n.tag)) n.close(); });
}
async function runRest(d, token) {
  await closeSession();
  const base = { tag: "record-session", icon: "icons/icon-192.png", badge: "icons/badge-96.png", body: d.body, silent: true, renotify: false, data: { url: d.url } };
  const title = () => d.ios ? d.iosTitle : `${d.title} ${clock(d.end - Date.now())} · ${d.until}`;
  await self.registration.showNotification(title(), base);
  while (token === restToken && Date.now() < d.end) {
    await sleep(Math.min(1000, Math.max(50, d.end - Date.now())));
    if (token !== restToken) return;
    if (!d.ios && Date.now() < d.end) await self.registration.showNotification(title(), base);
  }
  if (token !== restToken) return;
  await closeSession();
  await self.registration.showNotification(d.doneTitle, { tag: "record-rest-end", icon: "icons/icon-192.png", badge: "icons/badge-96.png",
    body: d.body, silent: !d.sound, renotify: true, vibrate: [250, 120, 250, 120, 400], data: { url: d.url } });
}
self.addEventListener("message", e => {
  const d = e.data || {};
  if (d.type === "rest") { const tk = ++restToken; e.waitUntil(runRest(d, tk).catch(() => {})); }
  else if (d.type === "close-noti") { restToken++; e.waitUntil(closeSession()); }
  else if (d.type === "social") {
    e.waitUntil(self.registration.showNotification(d.title, { tag: d.tag, body: d.body, icon: d.icon || "icons/icon-192.png", badge: "icons/badge-96.png",
      renotify: true, data: { url: d.url } }));
  }
});
