/* My Spirit PWA service worker.
 * App-shell caching: same-origin GET requests are served cache-first and
 * refreshed in the background, so the app opens offline after the first
 * visit. Navigation requests fall back to offline.html when there is no
 * network and nothing cached. The Bible text itself is cached in
 * IndexedDB by the app (see src/lib/bible.ts), not by this worker.
 *
 * After the shell is cached, the page asks for the data files to be cached
 * too (message "precache"), so every screen opens offline without visiting
 * it first. The list is done in two waves: the core data first, then the
 * psalmody parts and the reading music, so a slow connection still gets the
 * important things first. Anything that fails is cached on first use by the
 * fetch handler below. */
// معرّف البناء بيتغيّر كل مرة (vite.config.ts)، فالـservice worker
// بيعمل cache جديد ويمسح القديم، والتحديث بيوصل للمستخدم على طول.
const CACHE = "my-spirit-1798490253393";
const SHELL = ["./", "./index.html", "./manifest.webmanifest", "./offline.html"];

// البيانات الأساسية لكل الشاشات: بتتخزن كاملة عشان تفتح من غير نت.
const CORE_DATA = [
  "bible-data.json",
  "katamars.json",
  "kholagy.json",
  "synaxarium.json",
  "hymns.json",
  "tamajid.json",
  "tamajid-index.json",
  "shammas-index.json",
  "shammas-s1.json",
  "shammas-s2.json",
  "shammas-s3.json",
  "bustan-index.json",
  "bustan-v1.json",
  "bustan-v2.json",
  "bustan-v3.json",
  "psalmodia/index.json",
  "music/manifest.json",
  "fonts/amiri-arabic-400.woff2",
  "fonts/amiri-latin-400.woff2",
  "fonts/plex-arabic-400.woff2",
  "fonts/plex-arabic-600.woff2",
  "fonts/plex-arabic-700.woff2",
  "fonts/notosanscoptic-400.ttf",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/icon-maskable-512.png",
  "icons/apple-touch-icon.png",
];

// موسيقى القراءة: بتتخزن لما تطلب (أول تشغيل)، مش مع أول فتح.
const MUSIC_FILES = [
  "music/myspirit-calm-loop.m4a",
  "music/a-church-loop.m4a",
  "music/b-hymn-loop.m4a",
  "music/c-silence-loop.m4a",
  "music/d-psalm-loop.m4a",
  "music/e-peace-loop.m4a",
  "music/f-morning-loop.m4a",
  "music/g-breeze-loop.m4a",
];

/** يخزّن ملف واحد لو مش مخزّن، من غير ما يرمي لو فشل. */
async function cacheOne(cache, url) {
  try {
    if (await cache.match(url)) return;
    const res = await fetch(url, { cache: "no-store" });
    if (res.ok) await cache.put(url, res);
  } catch { /* الشبكة قطعت: الملف هيتخزن أول مرة يتفتح */ }
}

/** يخزّن قائمة بالترتيب، ومجموعة كل مرة، عشان الشبكة ما تتزاحمش. */
async function cacheList(cache, urls, group = 6) {
  for (let i = 0; i < urls.length; i += group) {
    await Promise.all(urls.slice(i, i + group).map((u) => cacheOne(cache, u)));
  }
}

/** أجزاء التسبحة: بتتقري من فهرس التسبحة، فاللستة مش مكتوبة هنا. */
async function psalmodiaParts(cache) {
  try {
    const res = await cache.match("psalmodia/index.json") || await fetch("psalmodia/index.json");
    if (!res.ok) return [];
    const index = await res.json();
    const ids = [];
    for (const book of Array.isArray(index?.books) ? index.books : []) {
      for (const section of Array.isArray(book?.sections) ? book.sections : []) {
        if (typeof section?.id === "string" && /^[a-z]+-\d+$/.test(section.id)) ids.push(`psalmodia/s/${section.id}.json`);
      }
    }
    return ids;
  } catch {
    return [];
  }
}

async function precacheAll() {
  const cache = await caches.open(CACHE);
  await cacheList(cache, CORE_DATA);
  const parts = await psalmodiaParts(cache);
  await cacheList(cache, parts);
  await cacheList(cache, MUSIC_FILES);
}

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "precache") {
    event.waitUntil(precacheAll());
  }
});

self.addEventListener("install", (event) => {
  // Cache the shell and the built JS/CSS, so a first visit followed by going
  // offline still opens the app instead of a blank page.
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(SHELL).catch(() => undefined);
    try {
      const res = await fetch("./index.html", { cache: "no-store" });
      if (res.ok) {
        const html = await res.clone().text();
        await cache.put("./index.html", res);
        const assets = [...html.matchAll(/(?:src|href)="([^"]*\/assets\/[^"]+)"/g)].map((m) => m[1]);
        await Promise.all(assets.map((a) => cache.add(a).catch(() => undefined)));
      }
    } catch { /* install while offline: the shell is cached on the next visit */ }
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
    // بعد ما التطبيق يبقى شغال، بنخزّن البيانات كلها في الخلفية عشان أي شاشة
    // تفتح أوفلاين من أول مرة، مش بعد ما تتفتح أونلاين مرة.
    await precacheAll();
  })());
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  // Only handle same-origin requests; AI providers, eBible and fonts go direct.
  if (url.origin !== self.location.origin) return;

  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => undefined);
          return res;
        })
        .catch(() => caches.match("./index.html").then((r) => r || caches.match("./offline.html"))),
    );
    return;
  }

  event.respondWith(
    caches.match(req).then((cached) => {
      const network = fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => undefined);
          }
          return res;
        })
        .catch(() => cached);
      return cached || network;
    }),
  );
});
