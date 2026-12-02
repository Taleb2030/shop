# CLAUDE.md

## المرجع الإلزامي

- الملف [docs/phone-shops-build-kit.md](docs/phone-shops-build-kit.md) هو **المرجع الوحيد والإلزامي** لهذا المشروع.
- **اقرأه كاملاً في بداية كل جلسة**، قبل كتابة أي كود أو اتخاذ أي قرار.
- لا تُضف ميزة غير مذكورة فيه، ولا تغيّر قراراً محسوماً فيه.

## قاعدة الحالات غير المذكورة

- **أي حالة غير مذكورة في المرجع: اسأل صاحب المشروع، ولا تقررها وحدك.**
- لا تخترع قاعدة، ولا تختر «الافتراض المعقول» بصمت. توقف واسأل.
- بعد أن يجيب صاحب المشروع، **أضف جوابه إلى ملف المرجع** في القسم المناسب، حتى يصبح قراراً محسوماً للجلسات القادمة.

## طريقة العمل

- البناء على مراحل حسب **القسم 8** من المرجع، مرحلة واحدة في كل مرة.
- **لا تنتقل إلى المرحلة التالية حتى يطلب صاحب المشروع ذلك صراحة.**
- قبل كتابة كود أي مرحلة: اعرض الخطة وانتظر الموافقة.
- اختبر كل مرحلة قبل التي تليها.

## هيكل المشروع والأوامر

- `apps/shop`: تطبيق المحل (Next.js، تصدير ثابت `output: 'export'`، بلا ميزات خادم).
- `apps/admin`: لوحة Mauri-Alpha.
- `packages/core`: نسخة الواجهة من `can()` والرموز الافتراضية. **`can()` موجودة في مكانين:** `packages/core/src/permissions.ts` و`supabase/migrations/*_can.sql`، وأي تعديل في واحدة يُعدَّل في الأخرى. الاختبار يقارنهما.
- `supabase/migrations`: الجداول، والقيود، وRLS، والدوال. منطق العمل كله في دوال RPC.
- `npm test`: اختبارات `can()`، واختبارات قاعدة البيانات على PGlite (بلا Docker).
- **في الاختبارات:** كل طلب من التطبيق يحمل `x-device-id`، والمستخدم يجب أن يكون قد غيّر كلمته المؤقتة ليكتب. استعمل `asUser`/`actAs` من `supabase/tests/support/db.mjs`.
- **صاحب المشروع يطبّق قاعدة البيانات بنفسه** عبر SQL Editor في Supabase. بعد أي تعديل في migrations: `npm run db:bundle`، ثم يُعطى ملف `supabase/sql-editor/phase-N-*.sql` ليلصقه.
- الملفات التي طُبّقت على Supabase لا تُعدَّل أبداً. أي تغيير بعدها يكون migration جديدة.

## الحالة

- **المشروع مكتمل حسب القسم 8 (المراحل 1–12)، 2026-12-02.** أي عمل بعده تعديل أو إضافة يطلبها صاحب المشروع: خطة وموافقة قبل الكود، وmigration جديدة لكل تغيير في قاعدة البيانات.

- **المرحلة 1 (الأساس): مكتملة ومطبّقة على Supabase** (2026-11-26). ملفات migrations من `20261126000001` إلى `20261126000011` مقفلة.
- **المرحلة 2 (لوحة Mauri-Alpha الدنيا): مكتملة ومطبّقة على Supabase ومجرَّبة** (2026-11-26): أنشأ صاحب المشروع محلاً تجريبياً من اللوحة بنجاح. الملف `20261126000012` مقفل.
- **المرحلة 3 (الدخول): مكتملة ومطبّقة على Supabase ومجرَّبة** (2026-11-26): الخطوات الثلاث، وتغيير كلمة المرور، ونقل الجلسة بين جهازين، واللغات الثلاث. الملف `20261126000013` مقفل. الدالة `shop-login` منشورة.
- **المرحلة 6 (الديون والإرجاع والإلغاء ورصيد الزبون): مطبّقة على Supabase ومرفوعة (2026-11-27)؛ مجرَّبة في تجربة المرحلة 12.** الملفان `20261127000016` (enums، يُلصق أولاً وحده) و`20261127000017`. شاشات: `/debts`، `/debts/customer?id=`، `/sales/return?id=`، وأزرار الإرجاع والإلغاء في الوصل.
- **القائمة العامة للموديلات:** هواتف آبل (iPhone 7 → 2026) في `20261127000018_apple_models.sql` / `supabase/sql-editor/models-apple.sql` (مستقل، يُلصق في أي وقت). الاختبارات تبدأ بقائمة عامة فارغة (`createDb({ keepSeedModels })`).
- **التكلفة الإلزامية والتكاليف الإضافية (القسم 11.9): مطبّقة على Supabase ومرفوعة.** `20261127000019_cost_enums.sql` (يُلصق أولاً) و`20261127000020_cost_required.sql`. `can(receive_stock)` للبائع = `can_see_cost` (في SQL وTS).
- **المرحلة 7 (المال): مطبّقة على Supabase ومرفوعة (2026-11-27)؛ مجرَّبة في تجربة المرحلة 12.** الملف `20261127000021` (يستبدل `void_transaction`). شاشات: `/money` وما تحتها (expense، service، loan، owner، supplier، reconcile، log).
- **المرحلة 8 (الجرد، والأرباح، والسجلات، وتعديل التكلفة): مطبّقة على Supabase ومرفوعة (2026-12-01)؛ مجرَّبة في تجربة المرحلة 12.** الملف `20261201000022` ← `supabase/sql-editor/phase-8-counts-profits.sql`. شاشات: `/stock/count`، `/profits`، `/profits/costs`، `/records`. إجراء جديد `mark_found` (في SQL وTS). ألوان الرسم في `globals.css` (`--chart-pos/neg`).
- **المرحلة 9 (الإعدادات، والبائعون، والتصدير): مطبّقة على Supabase ومرفوعة (2026-12-02)؛ مجرَّبة في تجربة المرحلة 12.** الملف `20261202000023` ← `supabase/sql-editor/phase-9-settings.sql` (يستبدل `owner_money_move` و`app.protect_payment_methods`). Edge Functions منشورة: `create-staff` و`reset-staff-password`. شاشات: `/settings` وما تحتها (staff، payment-methods، expense-categories، general، models، password)، والتصدير في الإعدادات والشاشة المقفلة (`write-excel-file`).
- **المرحلة 10 (لوحة Mauri-Alpha كاملة): مطبّقة على Supabase ومرفوعة (2026-12-02)؛ مجرَّبة في تجربة المرحلة 12.** الملف `20261202000024` ← `supabase/sql-editor/phase-10-admin-panel.sql` (يستبدل `admin_shops`). Edge Functions منشورة: `admin-reset-owner-password` و`admin-delete-shop`. شاشات اللوحة: `/`، `/shops`، `/shops/view?id=`، `/shops/new`، `/models`، `/settings`، `/log`.
- **المرحلة 11 (الويب على الآيفون): مطبّقة على Supabase ومرفوعة (2026-12-02)؛ مجرَّبة في تجربة المرحلة 12.** الملف `20261202000025` ← `supabase/sql-editor/phase-11-offline.sql` (يستبدل `void_sale` و`void_transaction`). الاسم «سكولكا»، والأيقونات من `apps/shop/assets/icon.svg`. `sw.js` يُولَّد بعد البناء. العمل بلا إنترنت في `lib/offline.ts` وصفحة `/outbox`.
- **المرحلة 12 (الاختبار الشامل): مكتملة (2026-12-02).** التجربة الحقيقية: 54 من 54 ناجحة، وحُذف المحل التجريبي `test1`. `scenarios.test.mjs` (السيناريوهات الـ 17) و`security-sweep.test.mjs` (فحوص كل الدوال والجداول). إصلاحات المراجعة: `20261202000026` ← `supabase/sql-editor/phase-12-review-fixes.sql` (مطبّق). تصميم سكولكا: الألوان في `globals.css`، والأيقونات `components/Icon.tsx`، والقوائم `components/AppMenu.tsx`، والشريط السفلي `components/BottomNav.tsx`، وصفحة `/more`. قائمة التجربة: https://claude.ai/artifact/4hnKeZ14XRvLin2CNk3PcX (يقرأ Claude نتائجها بـ ArtifactData، المجموعة `results`).
- **قيم enum جديدة:** ضعها في ملف migration منفصل وملف SQL Editor منفصل (لا تُستعمل في نفس الـ transaction التي أضافتها).
- **المرحلة 5 (البيع): مطبّقة على Supabase ومجرَّبة في تجربة المرحلة 12.**
  الملف `20261127000015`. شاشات: `/sales/new`، `/sales/receipt?id=`، `/sales`، `/stock/buy-used`. الوصل: `html-to-image` + `pdf-lib`.
- **GitHub:** https://github.com/Taleb2030/shop (الفرع `main`). Netlify يبني تطبيق المحل منه عبر `netlify.toml`.
- **المرحلة 4 (وضع الإعداد): مطبّقة على Supabase ومجرَّبة في تجربة المرحلة 12.** الملف `20261127000014`. شاشات: `/stock`، `/stock/phones/new`، `/stock/accessories/new`، `/debts/opening`، `/start`. الكاميرا: `barcode-detector` مع wasm من `public/zxing` (يُنسخ تلقائياً قبل dev/build). النشر: `netlify.toml`.
- **مشروع Supabase:** `wjfuryimajnzslopazue`. نشر Edge Functions من الجهاز (بعد موافقة صاحب المشروع):
  `npx supabase functions deploy <name> --remote=wjfuryimajnzslopazue --use-api --yes`
  (صاحب المشروع سجّل الدخول بـ `npx.cmd supabase login`؛ في PowerShell يُستعمل `npx.cmd` لا `npx`.)
- عند إضافة migration لمرحلة جديدة: أضف سكربت `db:bundle:N` في package.json، وأضف المرحلة إلى `PHASES` في `supabase/tests/sql-editor-bundle.test.mjs`.
- `npm run dev:shop` و`npm run dev:admin`.
