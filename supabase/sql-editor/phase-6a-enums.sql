-- ملف مُولَّد تلقائياً بـ scripts/bundle-migrations.mjs — لا تعدّله يدوياً.
-- الملفات: 20261127000016_phase6_enums.sql … 20261127000016_phase6_enums.sql (1)
-- طريقة الاستعمال: انسخ الملف كاملاً والصقه في Supabase ← SQL Editor ← Run.
-- كله في transaction واحدة: إن ظهر خطأ لا يُطبَّق أي شيء.

begin;

-- ============================================================
-- 20261127000016_phase6_enums.sql
-- ============================================================
-- المرحلة 6 (الجزء أ) — قيم جديدة في الأنواع. المرجع: القسم 11.7.
--
-- PostgreSQL لا يسمح باستعمال قيمة enum جديدة في نفس الـ transaction التي أضافتها،
-- لذلك هذا الملف يُلصق ويُشغَّل وحده أولاً، ثم ملف الجزء ب.

-- «رصيد الزبون»: طريقة دفع من النظام، ليست مالاً (القسم 11.7).
alter type public.payment_method_kind add value if not exists 'customer_credit';

-- إيداع الزبون (المبلغ الزائد عن الدين، أو إيداع مباشر) واستردادُه (القسم 11.7).
alter type public.transaction_type add value if not exists 'customer_deposit';
alter type public.transaction_type add value if not exists 'customer_withdrawal';

-- حالتان جديدتان للهاتف (القسم 11.7):
-- returned_to_customer: هاتف الزبون القديم في المبادلة أُعيد له عند الإرجاع.
-- voided: هاتف دخل المخزون بعملية أُلغيت.
alter type public.phone_status add value if not exists 'returned_to_customer';
alter type public.phone_status add value if not exists 'voided';

commit;
