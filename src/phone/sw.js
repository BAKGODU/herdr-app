// HERDR 한국어 판: 브라우저로 보기의 서비스 워커입니다(https 로 연 페이지만 등록). 컴퓨터(src/phone.rs 의 notify)가 보낸 웹 푸시를 받아 알림을 띄우고,
// 알림을 누르면 열린 화면을 앞으로 가져와 그 대화를 엽니다(없으면 새로 엶). 푸시 내용은 { title, body, t(터미널 주소), tag } 입니다.
// 퍼블릭 접근을 켰다는 푸시에는 { public: { host, until } } 가 있어, 화면(page.html)이 읽는 자리에 적어 둡니다.
// 화면 파일도 기억해 둡니다. 컴퓨터와 다른 네트워크에서는 컴퓨터 주소가 열리지 않으므로, 기억해 둔 화면을 열어 퍼블릭 접근 주소로 붙게 합니다.
// 기억하는 것은 화면 코드 · 아이콘뿐이고, 대화 내용은 두지 않습니다. 퍼블릭 접근 주소에서 받은 화면은 이 자리에 섞이지 않습니다(주소마다 따로).
const SHELL = "herdr-shell-1";
const FILES = ["/", "/nacl.js", "/jsqr.js", "/manifest.webmanifest", "/icon.png", "/icon-180.png", "/icon-192.png", "/icons/claude.svg", "/icons/codex.svg", "/icons/antigravity.svg"];
// 컴퓨터의 답을 이만큼(ms) 기다리고, 없으면 기억해 둔 것을 씁니다. 한 번 그랬으면 15초 동안은 기다리지 않습니다(파일마다 기다리지 않게).
const WAIT = 2500, AWAY = 15000;
let awayAt = 0;
self.addEventListener("install", e => e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES)).catch(() => {}).then(() => self.skipWaiting())));
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));

self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  const path = url.pathname === "/index.html" ? "/" : url.pathname;
  // 물음표가 붙은 주소는 화면(page.html 의 freshen)이 새 판을 바로 받는 것이라 건드리지 않습니다.
  if (e.request.method === "GET" && url.origin === self.location.origin && !url.search && FILES.includes(path)) e.respondWith(shell(path, e));
});
async function shell(path, e) {
  const cache = await caches.open(SHELL);
  const kept = await cache.match(path);
  const fresh = fetch(path, { cache: "no-store" }).then(async r => {
    if (r.ok) { awayAt = 0; await cache.put(path, r.clone()); }
    return r;
  });
  if (!kept) return fresh;
  e.waitUntil(fresh.catch(() => {}));
  const old = () => { awayAt = Date.now(); return kept; };
  if (Date.now() - awayAt < AWAY) { fresh.catch(() => {}); return kept; }
  // 답이 오면 기다리기를 거둡니다(그냥 두면 컴퓨터에 닿았는데도 2.5초 뒤에 닿지 않는 것으로 적힘).
  let timer;
  const late = new Promise(ok => { timer = setTimeout(() => ok(old()), WAIT); });
  return Promise.race([fresh.then(r => r.ok ? r : old(), old).finally(() => clearTimeout(timer)), late]);
}

// 화면과 같은 IndexedDB(herdr.phone 의 pair)에 적습니다.
const keepPublic = v => new Promise(done => {
  const req = indexedDB.open("herdr.phone", 1);
  req.onupgradeneeded = () => req.result.createObjectStore("pair");
  req.onerror = () => done();
  req.onsuccess = () => {
    const tx = req.result.transaction("pair", "readwrite");
    tx.objectStore("pair").put({ host: v.host, until: v.until }, "public:" + self.location.host);
    tx.oncomplete = tx.onerror = () => { req.result.close(); done(); };
  };
});

self.addEventListener("push", e => {
  let data = {};
  try { data = e.data ? e.data.json() : {}; } catch {}
  const open = data.public?.host
    ? keepPublic(data.public).then(() => self.clients.matchAll({ type: "window", includeUncontrolled: true })).then(all => { for (const c of all) c.postMessage({ public: data.public }); }).catch(() => {})
    : null;
  // 아이폰은 푸시마다 알림을 꼭 띄워야 해서, 내용이 비어도 이름만으로 띄웁니다.
  const shown = self.registration.showNotification(data.title || "Herdr", {
    body: data.body || "",
    tag: data.tag || "herdr",
    renotify: true,
    icon: "/icon-192.png",
    badge: "/icon.png",
    data: { t: data.t || null, public: data.public || null },
  });
  // HERDR 한국어 판: 앱 아이콘 배지는 화면을 본 뒤 알린 대화 수(컴퓨터가 셈)로 맞춥니다. 알림 수만큼 쌓이지 않게 합니다.
  const badge = typeof data.badge === "number" && self.navigator.setAppBadge ? self.navigator.setAppBadge(data.badge).catch(() => {}) : null;
  e.waitUntil(Promise.all([shown, badge, open]));
});

self.addEventListener("notificationclick", e => {
  e.notification.close();
  const t = e.notification.data?.t, open = e.notification.data?.public;
  e.waitUntil((async () => {
    const url = t ? `/#t=${encodeURIComponent(t)}` : "/";
    const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    // 보이는 창을 먼저 고르고, 앞으로 가져오지 못하면 새로 엽니다.
    const shown = all.filter(c => new URL(c.url).origin === self.location.origin).sort((a, b) => Number(b.visibilityState === "visible") - Number(a.visibilityState === "visible"))[0];
    if (shown) {
      const focused = await shown.focus().catch(() => null);
      if (focused) {
        // 멈춰 있던 화면은 푸시 때 보낸 글을 놓쳤을 수 있어 한 번 더 알립니다.
        if (open) focused.postMessage({ public: open });
        if (t) focused.postMessage({ open: t });
        return;
      }
    }
    await self.clients.openWindow(url);
  })());
});
