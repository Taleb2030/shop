// يولّد out/sw.js بعد البناء (postbuild): Service Worker يحفظ ملفات التطبيق في الجهاز،
// فيفتح التطبيق بلا إنترنت (القسم 2.18). رقم النسخة من محتوى الملفات: أي نشر جديد = نسخة جديدة.
//
// السياسة:
// - الصفحات وملفات .txt (بيانات التنقل في Next): من الشبكة أولاً، وإن انقطعت فمن الجهاز.
// - /_next/static والأيقونات وملفات القارئ: من الجهاز أولاً (أسماؤها تتغير مع كل نسخة).
// - طلبات Supabase (نطاق آخر): لا تُمس.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'out');
const SKIP = new Set(['sw.js', '_headers', '_redirects']);

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

const hash = createHash('sha256');
const entries = [];
for (const file of walk(root).sort()) {
  const rel = relative(root, file).split(sep).join('/');
  // صفحة «غير موجود» يردّها الخادم برمز 404، فلا تُحفظ مسبقاً
  if (SKIP.has(rel) || rel.startsWith('404') || rel.startsWith('_not-found')) continue;
  hash.update(rel).update(readFileSync(file));
  // الصفحة تُطلب بمسارها (/sales/new)، لا باسم ملفها (sales/new.html)
  let url = `/${rel}`;
  if (rel === 'index.html') url = '/';
  else if (rel.endsWith('/index.html')) url = `/${rel.slice(0, -'/index.html'.length)}`;
  else if (rel.endsWith('.html')) url = `/${rel.slice(0, -'.html'.length)}`;
  entries.push(url);
}
const version = hash.digest('hex').slice(0, 12);

const sw = `// مُولَّد بـ scripts/build-sw.mjs — لا تعدّله يدوياً.
const VERSION = ${JSON.stringify(version)};
const CACHE = "skolka-" + VERSION;
const PRECACHE = ${JSON.stringify(entries)};

// الرد المحفوظ بلا «redirected» (Safari يرفض صفحة محفوظة جاءت بعد تحويل)
async function clean(response) {
  if (!response.redirected) return response;
  const body = await response.blob();
  return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      for (let i = 0; i < PRECACHE.length; i += 12) {
        await Promise.all(
          PRECACHE.slice(i, i + 12).map(async (url) => {
            const response = await fetch(url, { cache: "reload" });
            if (!response.ok) throw new Error("precache failed: " + url);
            await cache.put(url, await clean(response));
          }),
        );
      }
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith("skolka-") && key !== CACHE) await caches.delete(key);
      }
      await self.clients.claim();
    })(),
  );
});

// الصفحة تطلب تفعيل النسخة الجديدة في لحظة آمنة (11.14)
self.addEventListener("message", (event) => {
  if (event.data === "SKIP_WAITING") self.skipWaiting();
});

async function fromCache(request) {
  const cache = await caches.open(CACHE);
  const url = new URL(request.url);
  return (
    (await cache.match(request, { ignoreSearch: true })) ||
    (await cache.match(url.pathname.replace(/\\/$/, "") || "/", { ignoreSearch: true }))
  );
}

async function cached(request, fallbackToHome) {
  const hit = await fromCache(request);
  if (hit || !fallbackToHome) return hit;
  return (await caches.open(CACHE)).match("/");
}

// من الشبكة أولاً. إن تأخرت أكثر من 4 ثوانٍ (إنترنت ضعيف جداً) فمن الجهاز، وإن لم يوجد فيه ننتظر الشبكة.
async function networkFirst(request, fallbackToHome) {
  const network = fetch(request);
  network.catch(() => {});
  const slow = new Promise((resolve) => setTimeout(() => resolve("slow"), 4000));
  try {
    const first = await Promise.race([network, slow]);
    if (first !== "slow") return first;
    return (await cached(request, fallbackToHome)) || (await network);
  } catch (err) {
    const hit = await cached(request, fallbackToHome);
    if (hit) return hit;
    throw err;
  }
}

async function cacheFirst(request) {
  const hit = await fromCache(request);
  return hit || fetch(request);
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.mode === "navigate") {
    event.respondWith(networkFirst(request, true));
  } else if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/icons/") || url.pathname.startsWith("/zxing/")) {
    event.respondWith(cacheFirst(request));
  } else {
    event.respondWith(networkFirst(request, false));
  }
});
`;

writeFileSync(join(root, 'sw.js'), sw);
console.log(`sw.js: version ${version}, ${entries.length} files`);
