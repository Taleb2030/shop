-- ملف مُولَّد تلقائياً بـ scripts/bundle-migrations.mjs — لا تعدّله يدوياً.
-- الملفات: 20261202000026_review_fixes.sql … 20261202000026_review_fixes.sql (1)
-- طريقة الاستعمال: انسخ الملف كاملاً والصقه في Supabase ← SQL Editor ← Run.
-- كله في transaction واحدة: إن ظهر خطأ لا يُطبَّق أي شيء.

begin;

-- ============================================================
-- 20261202000026_review_fixes.sql
-- ============================================================
-- المرحلة 12 — إصلاحات مراجعة الكود (القسم 11.15). يُلصق بعد المرحلة 11.

-- ============================================================
-- 1) عملية سُجّلت بلا إنترنت لا تُؤرَّخ قبل «ابدأ العمل»
-- ============================================================
-- نفس الدالة بلا تغيير آخر.

create or replace function public.submit_offline(p_kind text, p_occurred_at timestamptz, p_args jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_staff  uuid := auth.uid();
  v_shop   uuid := app.current_shop_id();
  v_now    timestamptz := now();
  v_at     timestamptz;
  v_result jsonb;
  a        jsonb := coalesce(p_args, '{}'::jsonb);
begin
  if v_shop is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if jsonb_typeof(a) <> 'object' or nullif(a ->> 'client_id', '') is null then
    raise exception 'invalid_request' using errcode = '22023';
  end if;

  v_at := case when p_occurred_at is not null and p_occurred_at <= v_now and p_occurred_at >= v_now - interval '72 hours'
               then p_occurred_at else v_now end;
  -- لا يكون وقت العملية قبل «ابدأ العمل» (مراجعة المرحلة 12)
  v_at := greatest(v_at, coalesce((select s.started_at from public.shops s where s.id = v_shop), v_at));

  if p_kind = 'sale' then
    if a ? 'trade_in' and jsonb_typeof(a -> 'trade_in') <> 'null' then
      raise exception 'offline_not_allowed' using errcode = '22023';
    end if;
    v_result := public.create_sale((a ->> 'client_id')::uuid, a -> 'items', a -> 'payments',
                                   nullif(a -> 'customer', 'null'::jsonb), nullif(a -> 'debt', 'null'::jsonb),
                                   null, a ->> 'note');
  elsif p_kind = 'expense' then
    v_result := public.record_expense((a ->> 'client_id')::uuid, (a ->> 'category_id')::uuid, a -> 'payments',
                                      nullif(a ->> 'staff_subject', '')::uuid, a ->> 'note');
  elsif p_kind = 'service' then
    v_result := public.record_service((a ->> 'client_id')::uuid, (a ->> 'amount')::integer, (a ->> 'method_id')::uuid,
                                      a ->> 'reference_no', a ->> 'note',
                                      nullif(a ->> 'cost', '')::integer, nullif(a ->> 'cost_method_id', '')::uuid);
  elsif p_kind = 'debt_payment' then
    v_result := public.record_debt_payment((a ->> 'client_id')::uuid, (a ->> 'customer_id')::uuid, (a ->> 'amount')::integer,
                                           (a ->> 'method_id')::uuid, a ->> 'reference_no', a ->> 'note');
  else
    raise exception 'invalid_request' using errcode = '22023';
  end if;

  -- أُرسلت من قبل (client_id): لا شيء جديد (السيناريو 11)
  if coalesce((v_result ->> 'duplicate')::boolean, false) or v_at = v_now then
    return v_result;
  end if;

  -- وقت الحدوث لكل ما أنشأته العملية في هذه الـ transaction (now() ثابت داخلها).
  update public.sales set sold_at = v_at, received_at = v_now
   where shop_id = v_shop and staff_id = v_staff and sold_at = v_now;
  update public.transactions set created_at = v_at, received_at = v_now
   where shop_id = v_shop and staff_id = v_staff and created_at = v_now;
  update public.stock_movements set created_at = v_at
   where shop_id = v_shop and staff_id = v_staff and created_at = v_now;
  update public.debts set created_at = v_at
   where shop_id = v_shop and created_by = v_staff and created_at = v_now;

  return v_result || jsonb_build_object('occurred_at', v_at);
end;
$$;

-- ============================================================
-- 2) لوحة Mauri-Alpha: كل كتابة تمر بالدوال المسجَّلة في السجل (القسم 2.17)
-- ============================================================
-- الكتابة المباشرة في إعدادات اللوحة والقائمة العامة للموديلات كانت ممكنة عبر الـ API
-- فلا تُسجَّل. الشاشات تستعمل admin_update_settings وadmin_save_model وadmin_set_model_active
-- وadmin_promote_model، وكلها security definer، فلا تتأثر.
drop policy models_insert_global on public.models;
drop policy models_update_global on public.models;
drop policy platform_settings_update on public.platform_settings;
revoke update on public.platform_settings from authenticated;

commit;
