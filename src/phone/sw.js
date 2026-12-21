// HERDR 한국어 판: 브라우저로 보기의 서비스 워커입니다(https 로 연 페이지만 등록). 컴퓨터(src/phone.rs 의 notify)가 보낸 웹 푸시를 받아 알림을 띄우고,
// 알림을 누르면 열린 화면을 앞으로 가져와 그 대화를 엽니다(없으면 새로 엶). 푸시 내용은 { title, body, t(터미널 주소), tag } 입니다.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));

self.addEventListener("push", e => {
  let data = {};
  try { data = e.data ? e.data.json() : {}; } catch {}
  // 아이폰은 푸시마다 알림을 꼭 띄워야 해서, 내용이 비어도 이름만으로 띄웁니다.
  const shown = self.registration.showNotification(data.title || "Herdr", {
    body: data.body || "",
    tag: data.tag || "herdr",
    renotify: true,
    icon: "/icon-192.png",
    badge: "/icon.png",
    data: { t: data.t || null },
  });
  // HERDR 한국어 판: 앱 아이콘 배지는 화면을 본 뒤 알린 대화 수(컴퓨터가 셈)로 맞춥니다. 알림 수만큼 쌓이지 않게 합니다.
  const badge = typeof data.badge === "number" && self.navigator.setAppBadge ? self.navigator.setAppBadge(data.badge).catch(() => {}) : null;
  e.waitUntil(Promise.all([shown, badge]));
});

self.addEventListener("notificationclick", e => {
  e.notification.close();
  const t = e.notification.data?.t;
  e.waitUntil((async () => {
    const url = t ? `/#t=${encodeURIComponent(t)}` : "/";
    const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    // 보이는 창을 먼저 고르고, 앞으로 가져오지 못하면 새로 엽니다.
    const open = all.filter(c => new URL(c.url).origin === self.location.origin).sort((a, b) => Number(b.visibilityState === "visible") - Number(a.visibilityState === "visible"))[0];
    if (open) {
      const focused = await open.focus().catch(() => null);
      if (focused) {
        if (t) focused.postMessage({ open: t });
        return;
      }
    }
    await self.clients.openWindow(url);
  })());
});
