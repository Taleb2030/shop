-- المرحلة 1 — قواعد الحماية (RLS). المرجع: القسم 5.
--
-- المبادئ:
-- 1) كل جدول محل: المستخدم يرى ويكتب فقط صفوف shop_id الخاص به.
-- 2) الجداول التي تمسها عمليات متعددة الجداول (البيع، المخزون، الديون، المال) لا تُكتب مباشرة أبداً.
--    الكتابة فيها عبر دوال RPC (security definer) فقط، في المراحل القادمة.
-- 3) الجداول البسيطة (الزبائن، الموديلات الخاصة، طرق الدفع، تصنيفات المصروفات) تُكتب مباشرة
--    بشرط: نفس المحل + المحل غير مقفل + can().
-- 4) المحل المنتهي أو الموقوف: القراءة مسموحة، وكل كتابة مرفوضة.
-- 5) Mauri-Alpha لا تقرأ جداول بيانات المحلات مباشرة.
-- 6) أعمدة التكلفة مخفية بصلاحيات الأعمدة، وتُقرأ عبر views في الملف التالي.
--
-- ملاحظة: Supabase يمنح anon وauthenticated كل الصلاحيات افتراضياً على جداول public،
-- لذلك نسحبها كلها أولاً ثم نمنح المطلوب فقط.

do $$
declare
  t text;
begin
  foreach t in array array[
    'shops', 'staff', 'platform_admins', 'platform_settings', 'subscription_payments', 'admin_audit_log',
    'models', 'phones', 'accessories', 'accessory_batches',
    'customers', 'sales', 'sale_items', 'sale_item_batches', 'stock_movements', 'debts', 'cost_edits',
    'payment_methods', 'expense_categories', 'transactions', 'debt_allocations', 'reconciliations'
  ] loop
    -- بلا force: مالك الجداول (دوال RPC والـ views من نوع security definer) يتجاوز RLS ويُصفّي بنفسه.
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end;
$$;

-- ============================================================
-- المحل والمستخدمون
-- ============================================================

grant select on public.shops to authenticated;
create policy shops_select_own on public.shops
  for select to authenticated
  using (id = (select app.current_shop_id()));
-- جدول shops بيانات اشتراك تديرها المنصة (لا مبالغ بيع ولا زبائن)، فتقرؤه Mauri-Alpha.
create policy shops_select_admin on public.shops
  for select to authenticated
  using ((select app.is_platform_admin()));

grant select on public.staff to authenticated;
create policy staff_select_own_shop on public.staff
  for select to authenticated
  using (shop_id = (select app.current_shop_id()));

-- ============================================================
-- جداول المنصة: لـ Mauri-Alpha وحدها
-- ============================================================

grant select on public.platform_admins to authenticated;
create policy platform_admins_select_self on public.platform_admins
  for select to authenticated
  using (user_id = (select auth.uid()));

grant select, update (default_monthly_price, default_trial_days, support_phone, updated_at)
  on public.platform_settings to authenticated;
create policy platform_settings_select on public.platform_settings
  for select to authenticated using ((select app.is_platform_admin()));
create policy platform_settings_update on public.platform_settings
  for update to authenticated
  using ((select app.is_platform_admin()))
  with check ((select app.is_platform_admin()));

grant select on public.subscription_payments to authenticated;
create policy subscription_payments_select on public.subscription_payments
  for select to authenticated using ((select app.is_platform_admin()));

grant select on public.admin_audit_log to authenticated;
create policy admin_audit_log_select on public.admin_audit_log
  for select to authenticated using ((select app.is_platform_admin()));

-- ============================================================
-- الموديلات: الكل يقرأ العامة، وكل محل يقرأ ويكتب نسخه الخاصة (القسم 2.4)
-- ============================================================

grant select on public.models to authenticated;
grant insert (shop_id, brand, name, storage, is_active) on public.models to authenticated;
grant update (brand, name, storage, is_active) on public.models to authenticated;

create policy models_select on public.models
  for select to authenticated
  using (
    shop_id is null
    or shop_id = (select app.current_shop_id())
  );

-- إضافة موديل خاص ينقص: جزء من إدخال البضاعة.
create policy models_insert_shop on public.models
  for insert to authenticated
  with check (
    shop_id = (select app.current_shop_id())
    and app.shop_is_writable(shop_id)
    and app.can((select auth.uid()), 'receive_stock')
  );

create policy models_update_shop on public.models
  for update to authenticated
  using (
    shop_id = (select app.current_shop_id())
    and app.shop_is_writable(shop_id)
    and app.can((select auth.uid()), 'manage_settings')
  )
  with check (shop_id = (select app.current_shop_id()));

-- القائمة العامة تديرها Mauri-Alpha.
create policy models_insert_global on public.models
  for insert to authenticated
  with check (shop_id is null and (select app.is_platform_admin()));
create policy models_update_global on public.models
  for update to authenticated
  using (shop_id is null and (select app.is_platform_admin()))
  with check (shop_id is null);

-- ============================================================
-- البضاعة (قراءة فقط؛ الكتابة عبر RPC). أعمدة التكلفة غير ممنوحة.
-- ============================================================

grant select (
  id, shop_id, model_id, imei, imei2, color, condition, condition_note, source,
  suggested_price, status, received_at, added_by, created_at
) on public.phones to authenticated;
create policy phones_select on public.phones
  for select to authenticated using (shop_id = (select app.current_shop_id()));

grant select on public.accessories to authenticated;
create policy accessories_select on public.accessories
  for select to authenticated using (shop_id = (select app.current_shop_id()));

grant select (
  id, shop_id, accessory_id, quantity_initial, quantity_remaining, received_at, note, added_by
) on public.accessory_batches to authenticated;
create policy accessory_batches_select on public.accessory_batches
  for select to authenticated using (shop_id = (select app.current_shop_id()));

grant select on public.stock_movements to authenticated;
create policy stock_movements_select on public.stock_movements
  for select to authenticated using (shop_id = (select app.current_shop_id()));

-- ============================================================
-- الزبائن
-- ============================================================

grant select on public.customers to authenticated;
grant insert (shop_id, name, phone, note) on public.customers to authenticated;
create policy customers_select on public.customers
  for select to authenticated using (shop_id = (select app.current_shop_id()));
create policy customers_insert on public.customers
  for insert to authenticated
  with check (
    shop_id = (select app.current_shop_id())
    and app.shop_is_writable(shop_id)
    and app.can((select auth.uid()), 'create_customer')
  );

-- ============================================================
-- المبيعات والديون (قراءة فقط؛ الكتابة عبر RPC)
-- ============================================================

grant select on public.sales to authenticated;
create policy sales_select on public.sales
  for select to authenticated using (shop_id = (select app.current_shop_id()));

grant select (
  id, shop_id, sale_id, phone_id, accessory_id, quantity, unit_price, tax, warranty_until, returned_qty
) on public.sale_items to authenticated;
create policy sale_items_select on public.sale_items
  for select to authenticated using (shop_id = (select app.current_shop_id()));

grant select (id, shop_id, sale_item_id, batch_id, quantity) on public.sale_item_batches to authenticated;
create policy sale_item_batches_select on public.sale_item_batches
  for select to authenticated using (shop_id = (select app.current_shop_id()));

-- البائع يحتاج الديون ليسجّل السداد ويُجري الإرجاع.
grant select on public.debts to authenticated;
create policy debts_select on public.debts
  for select to authenticated using (shop_id = (select app.current_shop_id()));

grant select on public.cost_edits to authenticated;
create policy cost_edits_select on public.cost_edits
  for select to authenticated
  using (
    shop_id = (select app.current_shop_id())
    and app.can((select auth.uid()), 'view_audit_lists')
  );

-- ============================================================
-- المال
-- ============================================================

-- opening_balance غير ممنوح للقراءة المباشرة: الأرصدة للمالك فقط عبر دوال التقارير.
grant select (id, shop_id, code, name, kind, is_system, is_enabled, sort_order)
  on public.payment_methods to authenticated;
grant insert (shop_id, name, kind, is_enabled, sort_order) on public.payment_methods to authenticated;
grant update (name, is_enabled, sort_order) on public.payment_methods to authenticated;

-- البائع يرى الطرق المفعّلة فقط (القسم 2.8).
create policy payment_methods_select on public.payment_methods
  for select to authenticated
  using (
    shop_id = (select app.current_shop_id())
    and (is_enabled or app.can((select auth.uid()), 'manage_settings'))
  );
-- المالك يضيف طرقاً مالية فقط (cash/app). طرق النظام تُنشأ تلقائياً.
create policy payment_methods_insert on public.payment_methods
  for insert to authenticated
  with check (
    shop_id = (select app.current_shop_id())
    and app.shop_is_writable(shop_id)
    and app.can((select auth.uid()), 'manage_settings')
    and kind in ('cash', 'app')
  );
create policy payment_methods_update on public.payment_methods
  for update to authenticated
  using (
    shop_id = (select app.current_shop_id())
    and app.shop_is_writable(shop_id)
    and app.can((select auth.uid()), 'manage_settings')
  )
  with check (shop_id = (select app.current_shop_id()));

grant select on public.expense_categories to authenticated;
grant insert (shop_id, name, is_enabled, sort_order) on public.expense_categories to authenticated;
grant update (name, is_enabled, sort_order) on public.expense_categories to authenticated;

create policy expense_categories_select on public.expense_categories
  for select to authenticated
  using (
    shop_id = (select app.current_shop_id())
    and (is_enabled or app.can((select auth.uid()), 'manage_settings'))
  );
create policy expense_categories_insert on public.expense_categories
  for insert to authenticated
  with check (
    shop_id = (select app.current_shop_id())
    and app.shop_is_writable(shop_id)
    and app.can((select auth.uid()), 'manage_settings')
  );
create policy expense_categories_update on public.expense_categories
  for update to authenticated
  using (
    shop_id = (select app.current_shop_id())
    and app.shop_is_writable(shop_id)
    and app.can((select auth.uid()), 'manage_settings')
  )
  with check (shop_id = (select app.current_shop_id()));

-- البائع يرى حركاته هو فقط؛ المالك يرى الكل (قرار صاحب المشروع، القسم 11).
grant select on public.transactions to authenticated;
create policy transactions_select on public.transactions
  for select to authenticated
  using (
    shop_id = (select app.current_shop_id())
    and (
      staff_id = (select auth.uid())
      or app.can((select auth.uid()), 'view_reports')
    )
  );

grant select on public.debt_allocations to authenticated;
create policy debt_allocations_select on public.debt_allocations
  for select to authenticated
  using (
    shop_id = (select app.current_shop_id())
    and app.can((select auth.uid()), 'view_reports')
  );

grant select on public.reconciliations to authenticated;
create policy reconciliations_select on public.reconciliations
  for select to authenticated
  using (
    shop_id = (select app.current_shop_id())
    and app.can((select auth.uid()), 'reconcile')
  );
