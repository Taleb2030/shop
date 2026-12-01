-- ملف مُولَّد تلقائياً بـ scripts/bundle-migrations.mjs — لا تعدّله يدوياً.
-- الملفات: 20261201000022_counts_profits.sql … 20261201000022_counts_profits.sql (1)
-- طريقة الاستعمال: انسخ الملف كاملاً والصقه في Supabase ← SQL Editor ← Run.
-- كله في transaction واحدة: إن ظهر خطأ لا يُطبَّق أي شيء.

begin;

-- ============================================================
-- 20261201000022_counts_profits.sql
-- ============================================================
-- المرحلة 8 — الجرد، والأرباح، والسجلات، وتعديل التكلفة.
-- المرجع: القسم 2.11، 2.12، 2.14، 2.15، 4، و11.11.
-- يُلصق بعد المرحلة 7.

-- ============================================================
-- 1) الصلاحيات: إجراء جديد للمالك «mark_found» (هاتف مفقود وُجد، 11.11)
-- ============================================================
-- (app.can لا تتغير: كل إجراء غير مذكور فيها يُرفض للبائع. النسخة المطابقة في packages/core/src/permissions.ts.)

create or replace function app.all_actions() returns text[]
language sql immutable set search_path = '' as $$
  select array[
    -- المالك والبائع
    'sell',                  -- البيع بكل طرق الدفع ومنها الدين
    'record_expense',        -- تسجيل مصروف
    'record_service',        -- تسجيل خدمة
    'record_debt_payment',   -- تسجيل سداد دين
    'process_return',        -- الإرجاع
    'view_suggested_price',  -- رؤية سعر البيع المقترح
    'create_customer',       -- حفظ زبون جديد
    'stock_count',           -- الجرد
    -- حسب صلاحيات البائع
    'view_cost',             -- رؤية سعر التكلفة وإدخاله (can_see_cost)
    'buy_used',              -- شراء مستعمل / قبول مبادلة (can_buy_used)
    'receive_stock',         -- إدخال هواتف وإكسسوارات للمخزون (can_see_cost، لأن التكلفة إلزامية؛ القسم 11.9)
    -- حسب السياق
    'add_opening_debt',      -- البائع: في وضع الإعداد فقط. المالك: دائماً
    'void',                  -- البائع: عملياته هو فقط خلال 15 دقيقة. المالك: أي عملية
    -- المالك فقط
    'stock_purchase',        -- دفع ثمن البضاعة للمورد
    'record_loan',           -- سلفة نقدية
    'set_suggested_price',   -- وضع سعر البيع المقترح
    'edit_cost',             -- تعديل التكلفة
    'edit_setup_product',    -- تعديل/حذف منتج في وضع الإعداد (المالك فقط، القسم 11)
    'view_reports',          -- تقارير الأرباح والأرصدة
    'reconcile',             -- المطابقة
    'owner_money_move',      -- تحويل بين الطرق / سحب / إيداع المالك
    'manage_staff',          -- إدارة البائعين وصلاحياتهم
    'manage_settings',       -- طرق الدفع، وتصنيفات المصروفات، والموديلات الخاصة، ومدة تأخر الدين، ونطاق الجرد
    'start_shop',            -- «ابدأ العمل» وأرصدة البداية
    'export_data',           -- التصدير إلى Excel
    'view_audit_lists',      -- قوائم المرتجعات والإلغاءات وتعديلات التكلفة والجرد
    'mark_found'             -- هاتف «مفقود» في الجرد وُجد (11.11)
  ]::text[];
$$;

-- ============================================================
-- 2) نطاق الجرد والجداول
-- ============================================================

-- ما يجب جرده يحدده المالك (11.11): الهواتف نعم/لا، وأصناف الإكسسوارات المستثناة. الافتراضي: كل شيء.
alter table public.shops add column count_phones boolean not null default true;
alter table public.shops add column count_skip_categories text[] not null default '{}';

-- كل جرد باسم من قام به (القسم 2.15). details: لقطة للمقارنة (المتوقع والمعدود والزيادة) للسجل.
create table public.stock_counts (
  id         uuid primary key default gen_random_uuid(),
  shop_id    uuid not null references public.shops (id) on delete cascade,
  client_id  uuid not null unique,
  staff_id   uuid not null,
  created_at timestamptz not null default now(),
  details    jsonb not null default '{}'::jsonb,
  note       text,

  constraint stock_counts_id_shop_key unique (id, shop_id),
  constraint stock_counts_staff_fk foreign key (staff_id, shop_id) references public.staff (id, shop_id)
);
create index stock_counts_shop_idx on public.stock_counts (shop_id, created_at desc);

-- خسائر الجرد: هاتف ناقص (صار «مفقود»)، أو قطع إكسسوار ناقصة من دفعة. الخسارة بقيمة التكلفة.
-- found_at: الهاتف وُجد لاحقاً، فتُلغى خسارته (11.11).
create table public.stock_count_items (
  id           uuid primary key default gen_random_uuid(),
  shop_id      uuid not null references public.shops (id) on delete cascade,
  count_id     uuid not null,
  phone_id     uuid,
  batch_id     uuid,
  quantity     integer not null check (quantity > 0),
  cost         integer check (cost >= 0),   -- قيمة الخسارة؛ null = بلا تكلفة
  found_at     timestamptz,
  found_by     uuid,

  constraint stock_count_items_one_target check (num_nonnulls(phone_id, batch_id) = 1),
  constraint stock_count_items_found check ((found_at is null) = (found_by is null) and (found_at is null or phone_id is not null)),
  constraint stock_count_items_count_fk foreign key (count_id, shop_id) references public.stock_counts (id, shop_id),
  constraint stock_count_items_phone_fk foreign key (phone_id, shop_id) references public.phones (id, shop_id),
  constraint stock_count_items_batch_fk foreign key (batch_id, shop_id) references public.accessory_batches (id, shop_id),
  constraint stock_count_items_found_by_fk foreign key (found_by, shop_id) references public.staff (id, shop_id)
);
create index stock_count_items_count_idx on public.stock_count_items (count_id);
create index stock_count_items_phone_idx on public.stock_count_items (phone_id) where phone_id is not null;
create index stock_count_items_batch_idx on public.stock_count_items (batch_id) where batch_id is not null;

-- حركة المخزون تعرف الجرد الذي أنشأها.
alter table public.stock_movements add column count_id uuid;
alter table public.stock_movements add constraint stock_movements_count_fk
  foreign key (count_id, shop_id) references public.stock_counts (id, shop_id);

-- القراءة: الجرد يراه من قام به والمالك. التكلفة (قيمة الخسارة) لا تُمنح مباشرة.
alter table public.stock_counts enable row level security;
alter table public.stock_count_items enable row level security;
revoke all on public.stock_counts, public.stock_count_items from anon, authenticated;
grant select on public.stock_counts to authenticated;
grant select (id, shop_id, count_id, phone_id, batch_id, quantity, found_at, found_by) on public.stock_count_items to authenticated;
create policy stock_counts_select on public.stock_counts
  for select to authenticated
  using (shop_id = (select app.current_shop_id())
         and (staff_id = (select auth.uid()) or app.can((select auth.uid()), 'view_audit_lists')));
create policy stock_count_items_select on public.stock_count_items
  for select to authenticated
  using (shop_id = (select app.current_shop_id())
         and exists (select 1 from public.stock_counts c where c.id = stock_count_items.count_id
                      and (c.staff_id = (select auth.uid()) or app.can((select auth.uid()), 'view_audit_lists'))));

-- ============================================================
-- 3) الجرد (القسم 2.15 و11.11)
-- ============================================================

-- نطاق الجرد (المالك).
create function public.set_count_scope(p_phones boolean, p_skip_categories text[]) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_staff public.staff%rowtype;
begin
  v_staff := app.require('manage_settings');
  update public.shops
     set count_phones = coalesce(p_phones, true),
         count_skip_categories = coalesce((
           select array_agg(distinct btrim(c)) from unnest(p_skip_categories) c where nullif(btrim(c), '') is not null
         ), '{}')
   where id = v_staff.shop_id;
end;
$$;

-- ورقة الجرد: النطاق، والهواتف «في المخزون» والإكسسوارات بعددها المتوقع (بلا تكلفة).
create function public.stock_count_sheet() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_shop public.shops%rowtype;
begin
  select * into v_shop from public.shops s where s.id = app.current_shop_id();
  if not found or not app.can(auth.uid(), 'stock_count') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'count_phones', v_shop.count_phones,
    'skip_categories', to_jsonb(v_shop.count_skip_categories),
    'categories', coalesce((
      select jsonb_agg(distinct a.category order by a.category) from public.accessories a where a.shop_id = v_shop.id
    ), '[]'::jsonb),
    'phones', case when v_shop.count_phones then coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', p.id, 'imei', p.imei, 'imei2', p.imei2, 'color', p.color, 'condition', p.condition,
               'label', m.brand || ' ' || m.name || ' ' || m.storage
             ) order by m.brand, m.name, m.storage, p.imei)
        from public.phones p join public.models m on m.id = p.model_id
       where p.shop_id = v_shop.id and p.status = 'in_stock'
    ), '[]'::jsonb) else '[]'::jsonb end,
    'accessories', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'category', x.category, 'expected', x.expected)
                       order by x.category, x.name)
        from (
          select a.id, a.name, a.category,
                 coalesce((select sum(b.quantity_remaining) from public.accessory_batches b where b.accessory_id = a.id), 0)::integer as expected,
                 a.is_active
            from public.accessories a
           where a.shop_id = v_shop.id and not (a.category = any (v_shop.count_skip_categories))
        ) x
       where x.is_active or x.expected > 0
    ), '[]'::jsonb)
  );
end;
$$;

-- تأكيد الجرد. الجرد كامل للنطاق: كل إكسسوار في النطاق يجب أن يُعدّ.
-- p_scanned: IMEI الهواتف الموجودة فعلاً (الهاتف الذي لم يُمسح يصير «مفقود» وتُسجَّل خسارته بتكلفته).
-- p_phone_ids: الهواتف التي رآها الجهاز في ورقة الجرد؛ إن تغيّر المخزون أثناء الجرد يُرفض (stock_changed).
-- p_accessories: [{ "accessory_id": uuid, "expected": int, "counted": int }]
-- النقص يُخصم من أقدم دفعة أولاً (11.11). الزيادة لا تغيّر شيئاً: تُدخل بالطريقة العادية.
create function public.stock_count(
  p_client_id   uuid,
  p_scanned     text[],
  p_phone_ids   uuid[],
  p_accessories jsonb,
  p_note        text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_staff     public.staff%rowtype;
  v_shop      public.shops%rowtype;
  v_existing  uuid;
  v_count_id  uuid;
  v_scanned   text[];
  v_phone     record;
  v_missing   integer := 0;
  v_matched   integer := 0;
  v_expected_ids uuid[];
  v_extra_imeis  text[];
  v_acc       record;
  v_item      jsonb;
  v_counted   integer;
  v_short     integer;
  v_short_total integer := 0;
  v_left      integer;
  v_take      integer;
  v_batch     record;
  v_acc_details jsonb := '[]'::jsonb;
  v_extras    jsonb := '[]'::jsonb;
  v_note      text := nullif(btrim(coalesce(p_note, '')), '');
  v_loss      bigint;
  v_loss_unknown integer;
begin
  v_staff := app.require('stock_count');
  perform app.require_started(v_staff.shop_id);
  if p_client_id is null then
    raise exception 'invalid_request' using errcode = '22023';
  end if;
  select c.id into v_existing from public.stock_counts c where c.client_id = p_client_id;
  if found then
    return jsonb_build_object('duplicate', true, 'count_id', v_existing);
  end if;
  select * into v_shop from public.shops s where s.id = v_staff.shop_id for update;

  if p_accessories is not null and jsonb_typeof(p_accessories) <> 'array' then
    raise exception 'invalid_request' using errcode = '22023';
  end if;

  -- IMEI ممسوحة: أرقام فقط، بلا تكرار
  select coalesce(array_agg(distinct x), '{}') into v_scanned
    from (select btrim(s) as x from unnest(coalesce(p_scanned, '{}')) s) q
   where x ~ '^[0-9]{15}$';

  insert into public.stock_counts (shop_id, client_id, staff_id, note)
  values (v_shop.id, p_client_id, v_staff.id, v_note)
  returning id into v_count_id;

  -- ---------- الهواتف ----------
  if v_shop.count_phones then
    -- المخزون لم يتغير أثناء الجرد
    select coalesce(array_agg(p.id order by p.id), '{}') into v_expected_ids
      from public.phones p where p.shop_id = v_shop.id and p.status = 'in_stock';
    if v_expected_ids is distinct from coalesce((select array_agg(x order by x) from (select distinct unnest(p_phone_ids) x) q), '{}') then
      raise exception 'stock_changed' using errcode = 'P0001';
    end if;

    for v_phone in
      select p.id, p.cost, (p.imei = any (v_scanned) or p.imei2 = any (v_scanned)) as seen
        from public.phones p
       where p.shop_id = v_shop.id and p.status = 'in_stock'
       order by p.id
       for update
    loop
      if v_phone.seen then
        v_matched := v_matched + 1;
      else
        -- الهاتف الناقص يصبح «مفقود»، وخسارته بتكلفته (القسم 2.15)
        update public.phones set status = 'lost' where id = v_phone.id;
        insert into public.stock_movements (shop_id, kind, phone_id, quantity, staff_id, note, count_id)
        values (v_shop.id, 'count_adjust', v_phone.id, -1, v_staff.id, v_note, v_count_id);
        insert into public.stock_count_items (shop_id, count_id, phone_id, quantity, cost)
        values (v_shop.id, v_count_id, v_phone.id, 1, v_phone.cost);
        v_missing := v_missing + 1;
      end if;
    end loop;

    -- ممسوح لا يطابق أي هاتف في المخزون = زيادة (تُدخل بالطريقة العادية)
    select coalesce(array_agg(s order by s), '{}') into v_extra_imeis
      from unnest(v_scanned) s
     where not exists (select 1 from public.phones p
                        where p.shop_id = v_shop.id and p.id = any (v_expected_ids) and (p.imei = s or p.imei2 = s));
  end if;

  -- ---------- الإكسسوارات ----------
  for v_acc in
    select a.id, a.name, a.category,
           coalesce((select sum(b.quantity_remaining) from public.accessory_batches b where b.accessory_id = a.id), 0)::integer as expected
      from public.accessories a
     where a.shop_id = v_shop.id and not (a.category = any (v_shop.count_skip_categories))
     order by a.id
     for update
  loop
    select x.value into v_item from jsonb_array_elements(coalesce(p_accessories, '[]'::jsonb)) as x(value)
     where x.value ->> 'accessory_id' = v_acc.id::text limit 1;
    if v_item is null then
      -- الإكسسوار غير النشط وعدده صفر لا يظهر في ورقة الجرد
      if v_acc.expected = 0 then
        continue;
      end if;
      raise exception 'count_incomplete' using errcode = '22023';
    end if;
    if coalesce(v_item ->> 'counted', '') !~ '^[0-9]+$' then
      raise exception 'invalid_quantity' using errcode = '22023';
    end if;
    if coalesce(v_item ->> 'expected', '') !~ '^[0-9]+$' or (v_item ->> 'expected')::integer <> v_acc.expected then
      raise exception 'stock_changed' using errcode = 'P0001';
    end if;
    v_counted := (v_item ->> 'counted')::integer;
    v_acc_details := v_acc_details || jsonb_build_object('accessory_id', v_acc.id, 'name', v_acc.name,
                                                         'category', v_acc.category, 'expected', v_acc.expected, 'counted', v_counted);

    if v_counted > v_acc.expected then
      v_extras := v_extras || jsonb_build_object('accessory_id', v_acc.id, 'name', v_acc.name, 'quantity', v_counted - v_acc.expected);
    elsif v_counted < v_acc.expected then
      v_short := v_acc.expected - v_counted;
      v_short_total := v_short_total + v_short;
      v_left := v_short;
      -- من أقدم دفعة أولاً، مثل البيع (11.11)
      for v_batch in
        select b.id, b.quantity_remaining, b.unit_cost from public.accessory_batches b
         where b.accessory_id = v_acc.id and b.quantity_remaining > 0
         order by b.received_at, b.id
         for update
      loop
        exit when v_left = 0;
        v_take := least(v_left, v_batch.quantity_remaining);
        update public.accessory_batches set quantity_remaining = quantity_remaining - v_take where id = v_batch.id;
        insert into public.stock_movements (shop_id, kind, batch_id, quantity, staff_id, note, count_id)
        values (v_shop.id, 'count_adjust', v_batch.id, -v_take, v_staff.id, v_note, v_count_id);
        insert into public.stock_count_items (shop_id, count_id, batch_id, quantity, cost)
        values (v_shop.id, v_count_id, v_batch.id, v_take, v_take * v_batch.unit_cost);
        v_left := v_left - v_take;
      end loop;
    end if;
  end loop;

  if not v_shop.count_phones and jsonb_array_length(v_acc_details) = 0 then
    raise exception 'nothing_to_count' using errcode = '22023';
  end if;

  update public.stock_counts
     set details = jsonb_build_object(
           'count_phones', v_shop.count_phones,
           'skip_categories', to_jsonb(v_shop.count_skip_categories),
           'phones_expected', coalesce(cardinality(v_expected_ids), 0),
           'phones_matched', v_matched,
           'phones_missing', v_missing,
           'extra_imeis', to_jsonb(coalesce(v_extra_imeis, '{}')),
           'accessories', v_acc_details,
           'accessories_short', v_short_total,
           'accessory_extras', v_extras)
   where id = v_count_id;

  select coalesce(sum(i.cost), 0), count(*) filter (where i.cost is null)
    into v_loss, v_loss_unknown
    from public.stock_count_items i where i.count_id = v_count_id;

  return jsonb_build_object(
    'duplicate', false, 'count_id', v_count_id,
    'phones_missing', v_missing, 'accessories_short', v_short_total,
    'extra_imeis', to_jsonb(coalesce(v_extra_imeis, '{}')), 'accessory_extras', v_extras,
    -- قيمة الخسارة لمن يرى التكلفة فقط
    'loss', case when app.can(v_staff.id, 'view_cost') then v_loss end,
    'loss_without_cost', v_loss_unknown
  );
end;
$$;

-- هاتف «مفقود» وُجد: يعود إلى المخزون بنفس الصف، وتُلغى خسارته (11.11). المالك فقط.
create function public.mark_phone_found(p_item_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_staff public.staff%rowtype;
  v_item  public.stock_count_items%rowtype;
  v_phone public.phones%rowtype;
begin
  v_staff := app.require('mark_found');
  perform app.require_started(v_staff.shop_id);
  select * into v_item from public.stock_count_items i
   where i.id = p_item_id and i.shop_id = v_staff.shop_id and i.phone_id is not null and i.found_at is null
   for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  select * into v_phone from public.phones p where p.id = v_item.phone_id for update;
  if v_phone.status <> 'lost' then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.phones p
              where p.shop_id = v_phone.shop_id and p.status = 'in_stock'
                and (p.imei in (v_phone.imei, v_phone.imei2) or p.imei2 in (v_phone.imei, v_phone.imei2))) then
    raise exception 'imei_in_stock: %', v_phone.imei using errcode = '23505';
  end if;

  update public.phones set status = 'in_stock' where id = v_phone.id;
  insert into public.stock_movements (shop_id, kind, phone_id, quantity, staff_id, count_id)
  values (v_phone.shop_id, 'count_adjust', v_phone.id, 1, v_staff.id, v_item.count_id);
  update public.stock_count_items set found_at = now(), found_by = v_staff.id where id = v_item.id;
end;
$$;

-- ============================================================
-- 4) تعديل التكلفة (القسم 2.14)
-- ============================================================

-- يصحّح تكلفة هاتف أو دفعة إكسسوار، في المخزون أو مباعة. الربح يُصحَّح في يوم البيع الأصلي،
-- ويُسجَّل في «تعديلات التكلفة» بالقيمة القديمة والجديدة، ومن عدّل ومتى. المالك فقط.
-- الهاتف: الفرق بين القديمة والجديدة يُطبَّق على كل بيعة له وعلى مرتجعاتها وخسارة الجرد،
--   فتبقى الضريبة والتكاليف الإضافية المضافة كما هي.
--   هاتف بلا تكلفة: تكلفته = سعر الشراء المكتوب + تكاليفه الإضافية المسجلة (11.9)، ويدخل الربح في يوم بيعه (السيناريو 6).
-- الدفعة: تكلفة القطعة تتغير، وتُعاد حساب أسطر البيع التي خرجت منها ومرتجعاتها وخسائر الجرد.
create function public.edit_cost(p_phone_id uuid, p_batch_id uuid, p_new_cost integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_staff public.staff%rowtype;
  v_phone public.phones%rowtype;
  v_batch public.accessory_batches%rowtype;
  v_old   integer;
  v_new   integer;
  v_diff  integer;
begin
  v_staff := app.require('edit_cost');
  if num_nonnulls(p_phone_id, p_batch_id) <> 1 then
    raise exception 'invalid_request' using errcode = '22023';
  end if;
  if p_new_cost is null or p_new_cost < 0 then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;

  if p_phone_id is not null then
    select * into v_phone from public.phones p where p.id = p_phone_id and p.shop_id = v_staff.shop_id for update;
    if not found then
      raise exception 'not_found' using errcode = 'P0002';
    end if;
    v_old := v_phone.cost;

    if v_old is null then
      v_new := p_new_cost + coalesce((select sum(c.amount) from public.phone_costs c
                                       where c.phone_id = v_phone.id and c.voided_at is null), 0)::integer;
      update public.phones set cost = v_new where id = v_phone.id;
      update public.sale_items set cost = v_new where phone_id = v_phone.id and cost is null;
      update public.sale_return_items ri set cost = v_new
        from public.sale_items si
       where si.id = ri.sale_item_id and si.phone_id = v_phone.id and ri.cost is null;
      update public.stock_count_items set cost = v_new where phone_id = v_phone.id and cost is null;
    else
      v_new := p_new_cost;
      v_diff := v_new - v_old;
      if v_diff = 0 then
        raise exception 'no_change' using errcode = '22023';
      end if;
      if exists (select 1 from public.sale_items si where si.phone_id = v_phone.id and si.cost + v_diff < 0)
         or exists (select 1 from public.sale_return_items ri join public.sale_items si on si.id = ri.sale_item_id
                     where si.phone_id = v_phone.id and ri.cost + v_diff < 0)
         or exists (select 1 from public.stock_count_items i where i.phone_id = v_phone.id and i.cost + v_diff < 0) then
        raise exception 'invalid_amount' using errcode = '22023';
      end if;
      update public.phones set cost = v_new where id = v_phone.id;
      update public.sale_items set cost = cost + v_diff where phone_id = v_phone.id and cost is not null;
      update public.sale_return_items ri set cost = ri.cost + v_diff
        from public.sale_items si
       where si.id = ri.sale_item_id and si.phone_id = v_phone.id and ri.cost is not null;
      update public.stock_count_items set cost = cost + v_diff where phone_id = v_phone.id and cost is not null;
    end if;

    insert into public.cost_edits (shop_id, phone_id, old_cost, new_cost, edited_by)
    values (v_staff.shop_id, v_phone.id, v_old, v_new, v_staff.id);
  else
    select * into v_batch from public.accessory_batches b where b.id = p_batch_id and b.shop_id = v_staff.shop_id for update;
    if not found then
      raise exception 'not_found' using errcode = 'P0002';
    end if;
    v_old := v_batch.unit_cost;
    v_new := p_new_cost;
    if v_old is not distinct from v_new then
      raise exception 'no_change' using errcode = '22023';
    end if;

    update public.accessory_batches set unit_cost = v_new where id = v_batch.id;
    update public.sale_item_batches set unit_cost = v_new where batch_id = v_batch.id;

    -- أسطر البيع التي خرجت من هذه الدفعة: التكلفة = مجموع قطع دفعاتها، أو بلا تكلفة إن بقيت دفعة بلا تكلفة (11.6)
    update public.sale_items si
       set cost = x.cost
      from (
        select sb.sale_item_id,
               case when bool_and(sb.unit_cost is not null) then sum(sb.quantity::bigint * sb.unit_cost)::integer end as cost
          from public.sale_item_batches sb
         where sb.sale_item_id in (select sale_item_id from public.sale_item_batches where batch_id = v_batch.id)
         group by sb.sale_item_id
      ) x
     where si.id = x.sale_item_id;

    -- مرتجعاتها: تكلفة القطع التي عادت إلى كل دفعة في ذلك الإرجاع
    update public.sale_return_items ri
       set cost = case when si.cost is null then null else (
             select case when bool_and(sb.unit_cost is not null) then sum(sm.quantity::bigint * sb.unit_cost)::integer end
               from public.stock_movements sm
               join public.sale_item_batches sb on sb.sale_item_id = sm.sale_item_id and sb.batch_id = sm.batch_id
              where sm.return_id = ri.return_id and sm.sale_item_id = ri.sale_item_id and sm.kind = 'return'
           ) end
      from public.sale_items si
     where si.id = ri.sale_item_id
       and ri.sale_item_id in (select sale_item_id from public.sale_item_batches where batch_id = v_batch.id);

    update public.stock_count_items set cost = quantity * v_new where batch_id = v_batch.id;

    insert into public.cost_edits (shop_id, batch_id, old_cost, new_cost, edited_by)
    values (v_staff.shop_id, v_batch.id, v_old, v_new, v_staff.id);
  end if;

  return jsonb_build_object('old_cost', v_old, 'new_cost', v_new);
end;
$$;

-- المنتجات بلا تكلفة (القسم 2.14): هواتف ودفعات تحتاج إكمال تكلفتها. المالك.
create function public.missing_costs() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_shop uuid := app.current_shop_id();
begin
  if v_shop is null or not app.can(auth.uid(), 'edit_cost') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'phones', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', p.id, 'imei', p.imei, 'status', p.status, 'color', p.color, 'received_at', p.received_at,
               'label', m.brand || ' ' || m.name || ' ' || m.storage,
               'extra_costs', coalesce((select sum(c.amount) from public.phone_costs c
                                         where c.phone_id = p.id and c.voided_at is null), 0)
             ) order by p.received_at)
        from public.phones p join public.models m on m.id = p.model_id
       where p.shop_id = v_shop and p.cost is null and p.status in ('in_stock', 'sold', 'lost')
    ), '[]'::jsonb),
    'batches', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', b.id, 'accessory_id', a.id, 'name', a.name, 'category', a.category,
               'received_at', b.received_at, 'quantity_initial', b.quantity_initial,
               'quantity_remaining', b.quantity_remaining
             ) order by b.received_at)
        from public.accessory_batches b join public.accessories a on a.id = b.accessory_id
       where b.shop_id = v_shop and b.unit_cost is null
    ), '[]'::jsonb)
  );
end;
$$;

-- ============================================================
-- 5) الأرباح (القسم 2.14، الشاشة 10)
-- ============================================================

-- الربح الإجمالي = (سعر البيع − التكلفة − الضريبة إن دفعها المحل) يوم البيع − أثر المرتجعات يوم الإرجاع
--                 + (دخل الخدمات − تكاليفها).
-- الربح الصافي  = الإجمالي − المصروفات − خسائر الجرد − عجز المطابقة + زيادة المطابقة.
-- المنتج بلا تكلفة لا يدخل في الربح، ويظهر منفصلاً في «مبيعات بلا تكلفة».
-- لا تدخل: حركات المالك، والتحويل، ودفع المورد، والسلفة، وإيداع الزبون، والدين الافتتاحي، وشراء المستعمل،
-- والتكاليف الإضافية على الهاتف (تُضاف إلى تكلفته).
-- النقاط يومية، وشهرية إن زادت الفترة عن 3 أشهر (11.11). «اليوم» حسب توقيت قاعدة البيانات (UTC).
create function public.profit_report(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_shop    uuid := app.current_shop_id();
  v_monthly boolean;
  v_result  jsonb;
begin
  if v_shop is null or not app.can(auth.uid(), 'view_reports') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 3700 then
    raise exception 'invalid_request' using errcode = '22023';
  end if;
  v_monthly := p_to - p_from > 92;

  with
  sales_d as (
    select s.sold_at::date as d,
           sum(i.unit_price::bigint * i.quantity) filter (where i.cost is not null) as revenue,
           sum(i.unit_price::bigint * i.quantity - i.cost - i.tax) filter (where i.cost is not null) as profit,
           sum(i.unit_price::bigint * i.quantity) filter (where i.cost is null) as nc_value,
           count(*) filter (where i.cost is null) as nc_items
      from public.sales s join public.sale_items i on i.sale_id = s.id
     where s.shop_id = v_shop and s.status <> 'voided'
       and s.sold_at >= p_from::timestamptz and s.sold_at < (p_to + 1)::timestamptz
     group by 1
  ),
  returns_d as (
    -- الضريبة التي عادت مع الهاتف إلى تكلفته لم تعد خسارة (11.7)
    select r.created_at::date as d,
           sum(ri.amount::bigint - ri.cost - ri.tax_added_to_cost) filter (where ri.cost is not null) as profit,
           sum(ri.amount) filter (where ri.cost is null) as nc_value
      from public.sale_returns r join public.sale_return_items ri on ri.return_id = r.id
     where r.shop_id = v_shop and r.voided_at is null
       and r.created_at >= p_from::timestamptz and r.created_at < (p_to + 1)::timestamptz
     group by 1
  ),
  money_d as (
    select t.created_at::date as d,
           sum(t.amount) filter (where t.type = 'service') as services_in,
           sum(t.amount) filter (where t.type = 'service_cost') as services_cost,
           sum(t.amount) filter (where t.type = 'expense') as expenses,
           sum(t.amount) filter (where t.type = 'reconciliation' and t.direction = 'out') as recon_short,
           sum(t.amount) filter (where t.type = 'reconciliation' and t.direction = 'in') as recon_surplus
      from public.transactions t
     where t.shop_id = v_shop and t.voided_at is null
       and t.type in ('service', 'service_cost', 'expense', 'reconciliation')
       and t.created_at >= p_from::timestamptz and t.created_at < (p_to + 1)::timestamptz
     group by 1
  ),
  loss_d as (
    select c.created_at::date as d,
           sum(i.cost) filter (where i.cost is not null) as losses,
           count(*) filter (where i.cost is null) as nc_losses
      from public.stock_counts c join public.stock_count_items i on i.count_id = c.id
     where c.shop_id = v_shop and i.found_at is null
       and c.created_at >= p_from::timestamptz and c.created_at < (p_to + 1)::timestamptz
     group by 1
  ),
  days as (
    select g::date as d from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') g
  ),
  daily as (
    select days.d,
           coalesce(s.revenue, 0) as revenue,
           coalesce(s.profit, 0) as sales_profit,
           coalesce(r.profit, 0) as returns_profit,
           coalesce(m.services_in, 0) as services_in,
           coalesce(m.services_cost, 0) as services_cost,
           coalesce(m.expenses, 0) as expenses,
           coalesce(l.losses, 0) as losses,
           coalesce(m.recon_short, 0) as recon_short,
           coalesce(m.recon_surplus, 0) as recon_surplus,
           coalesce(s.nc_value, 0) as nc_value,
           coalesce(s.nc_items, 0) as nc_items,
           coalesce(r.nc_value, 0) as nc_returns,
           coalesce(l.nc_losses, 0) as nc_losses
      from days
      left join sales_d s on s.d = days.d
      left join returns_d r on r.d = days.d
      left join money_d m on m.d = days.d
      left join loss_d l on l.d = days.d
  ),
  with_profit as (
    select daily.*,
           sales_profit - returns_profit + services_in - services_cost as gross,
           sales_profit - returns_profit + services_in - services_cost - expenses - losses - recon_short + recon_surplus as net
      from daily
  ),
  series as (
    select case when v_monthly then date_trunc('month', d)::date else d end as period,
           sum(gross) as gross, sum(net) as net
      from with_profit group by 1
  )
  select jsonb_build_object(
    'from', p_from, 'to', p_to, 'granularity', case when v_monthly then 'month' else 'day' end,
    'totals', (select jsonb_build_object(
        'revenue', sum(revenue), 'sales_profit', sum(sales_profit), 'returns_profit', sum(returns_profit),
        'services_in', sum(services_in), 'services_cost', sum(services_cost),
        'gross', sum(gross), 'expenses', sum(expenses), 'losses', sum(losses),
        'recon_short', sum(recon_short), 'recon_surplus', sum(recon_surplus), 'net', sum(net),
        'no_cost_sales', sum(nc_value) - sum(nc_returns), 'no_cost_items', sum(nc_items),
        'no_cost_losses', sum(nc_losses))
      from with_profit),
    'series', (select jsonb_agg(jsonb_build_object('period', period, 'gross', gross, 'net', net) order by period) from series),
    'expenses_by_category', coalesce((
      select jsonb_agg(jsonb_build_object('code', x.code, 'name', x.name, 'amount', x.amount) order by x.amount desc)
        from (
          select ec.code, ec.name, sum(t.amount) as amount
            from public.transactions t join public.expense_categories ec on ec.id = t.expense_category_id
           where t.shop_id = v_shop and t.type = 'expense' and t.voided_at is null
             and t.created_at >= p_from::timestamptz and t.created_at < (p_to + 1)::timestamptz
           group by ec.id
        ) x
    ), '[]'::jsonb),
    'missing_cost_count', (
      select count(*) from public.phones p
       where p.shop_id = v_shop and p.cost is null and p.status in ('in_stock', 'sold', 'lost')
    ) + (select count(*) from public.accessory_batches b where b.shop_id = v_shop and b.unit_cost is null)
  ) into v_result;

  return v_result;
end;
$$;

-- ============================================================
-- 6) السجلات للمالك (الشاشة 11)
-- ============================================================

-- p_kind: returns | voids | cost_edits | counts. آخر p_limit عنصر.
create function public.audit_list(p_kind text, p_limit integer default 200) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_shop  uuid := app.current_shop_id();
  v_limit integer := least(greatest(coalesce(p_limit, 200), 1), 1000);
begin
  if v_shop is null or not app.can(auth.uid(), 'view_audit_lists') then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if p_kind = 'returns' then
    return coalesce((
      select jsonb_agg(x.j order by x.at desc) from (
        select r.created_at as at, jsonb_build_object(
                 'id', r.id, 'created_at', r.created_at, 'staff_name', st.display_name,
                 'sale_id', r.sale_id, 'receipt_no', s.receipt_no,
                 'return_value', r.return_value, 'debt_cancelled', r.debt_cancelled,
                 'refund_amount', r.refund_amount, 'refund_method_code', pm.code, 'refund_method_name', pm.name,
                 'trade_in_returned', r.trade_in_returned, 'note', r.note,
                 'voided_at', r.voided_at, 'void_reason', r.void_reason,
                 'items', (select jsonb_agg(jsonb_build_object(
                                    'label', coalesce(m.brand || ' ' || m.name || ' ' || m.storage, a.name),
                                    'imei', p.imei, 'quantity', ri.quantity, 'amount', ri.amount))
                             from public.sale_return_items ri
                             join public.sale_items si on si.id = ri.sale_item_id
                             left join public.phones p on p.id = si.phone_id
                             left join public.models m on m.id = p.model_id
                             left join public.accessories a on a.id = si.accessory_id
                            where ri.return_id = r.id)
               ) as j
          from public.sale_returns r
          join public.sales s on s.id = r.sale_id
          join public.staff st on st.id = r.staff_id
          left join public.payment_methods pm on pm.id = r.refund_method_id
         where r.shop_id = v_shop
         order by r.created_at desc limit v_limit
      ) x
    ), '[]'::jsonb);

  elsif p_kind = 'voids' then
    -- العمليات الملغاة مرة واحدة: البيعة مع حركاتها، والإرجاع مع رده، والمصروف بكل أسطره،
    -- والخدمة مع تكلفتها، والتحويل بطرفيه، وسداد الدين مع إيداعه الزائد.
    return coalesce((
      select jsonb_agg(v.j order by v.at desc) from (
        select * from (
          select s.voided_at as at, jsonb_build_object(
                   'kind', 'sale', 'id', s.id, 'receipt_no', s.receipt_no, 'amount', s.total,
                   'created_at', s.sold_at, 'staff_name', st.display_name,
                   'voided_at', s.voided_at, 'voided_by_name', vb.display_name, 'void_reason', s.void_reason) as j
            from public.sales s
            join public.staff st on st.id = s.staff_id
            join public.staff vb on vb.id = s.voided_by
           where s.shop_id = v_shop and s.voided_at is not null
          union all
          select r.voided_at, jsonb_build_object(
                   'kind', 'return', 'id', r.id, 'receipt_no', s.receipt_no, 'amount', r.return_value,
                   'created_at', r.created_at, 'staff_name', st.display_name,
                   'voided_at', r.voided_at, 'voided_by_name', vb.display_name, 'void_reason', r.void_reason)
            from public.sale_returns r
            join public.sales s on s.id = r.sale_id
            join public.staff st on st.id = r.staff_id
            join public.staff vb on vb.id = r.voided_by
           where r.shop_id = v_shop and r.voided_at is not null
          union all
          select t.voided_at, jsonb_build_object(
                   'kind', 'transaction', 'id', t.id, 'type', t.type,
                   'amount', case when t.type = 'expense'
                                  then (select sum(x.amount) from public.transactions x
                                         where x.id = t.id or x.related_transaction_id = t.id and x.type = 'expense')
                                  else t.amount end,
                   'method_code', pm.code, 'method_name', pm.name,
                   'category_code', ec.code, 'category_name', ec.name,
                   'created_at', t.created_at, 'staff_name', st.display_name,
                   'voided_at', t.voided_at, 'voided_by_name', vb.display_name, 'void_reason', t.void_reason)
            from public.transactions t
            join public.payment_methods pm on pm.id = t.payment_method_id
            join public.staff st on st.id = t.staff_id
            join public.staff vb on vb.id = t.voided_by
            left join public.expense_categories ec on ec.id = t.expense_category_id
           where t.shop_id = v_shop and t.voided_at is not null
             and t.sale_id is null                                             -- حركات البيعة والرد مع البيعة/الإرجاع
             and t.type not in ('refund', 'phone_cost', 'service_cost')        -- التكلفة الإضافية في phone_costs
             and not (t.type = 'expense' and t.related_transaction_id is not null)
             and not (t.type = 'customer_deposit' and t.related_transaction_id is not null)
             and not (t.type = 'transfer' and t.direction = 'in')
          union all
          select c.voided_at, jsonb_build_object(
                   'kind', 'phone_cost', 'id', c.id, 'cost_kind', c.kind, 'amount', c.amount,
                   'imei', p.imei, 'label', m.brand || ' ' || m.name || ' ' || m.storage,
                   'created_at', c.created_at, 'staff_name', st.display_name,
                   'voided_at', c.voided_at, 'voided_by_name', vb.display_name, 'void_reason', c.void_reason)
            from public.phone_costs c
            join public.phones p on p.id = c.phone_id
            join public.models m on m.id = p.model_id
            join public.staff st on st.id = c.staff_id
            join public.staff vb on vb.id = c.voided_by
           where c.shop_id = v_shop and c.voided_at is not null
        ) u
        order by u.at desc limit v_limit
      ) v
    ), '[]'::jsonb);

  elsif p_kind = 'cost_edits' then
    return coalesce((
      select jsonb_agg(x.j order by x.at desc) from (
        select e.edited_at as at, jsonb_build_object(
                 'id', e.id, 'edited_at', e.edited_at, 'staff_name', st.display_name,
                 'old_cost', e.old_cost, 'new_cost', e.new_cost,
                 'kind', case when e.phone_id is not null then 'phone' else 'batch' end,
                 'label', coalesce(m.brand || ' ' || m.name || ' ' || m.storage, a.name),
                 'imei', p.imei, 'batch_received_at', b.received_at, 'phone_status', p.status
               ) as j
          from public.cost_edits e
          join public.staff st on st.id = e.edited_by
          left join public.phones p on p.id = e.phone_id
          left join public.models m on m.id = p.model_id
          left join public.accessory_batches b on b.id = e.batch_id
          left join public.accessories a on a.id = b.accessory_id
         where e.shop_id = v_shop
         order by e.edited_at desc limit v_limit
      ) x
    ), '[]'::jsonb);

  elsif p_kind = 'counts' then
    return coalesce((
      select jsonb_agg(x.j order by x.at desc) from (
        select c.created_at as at, jsonb_build_object(
                 'id', c.id, 'created_at', c.created_at, 'staff_name', st.display_name, 'note', c.note,
                 'details', c.details,
                 'loss', (select coalesce(sum(i.cost), 0) from public.stock_count_items i
                           where i.count_id = c.id and i.found_at is null),
                 'items', coalesce((
                   select jsonb_agg(jsonb_build_object(
                            'id', i.id, 'kind', case when i.phone_id is not null then 'phone' else 'accessory' end,
                            'label', coalesce(m.brand || ' ' || m.name || ' ' || m.storage, a.name),
                            'imei', p.imei, 'quantity', i.quantity, 'cost', i.cost,
                            'found_at', i.found_at, 'found_by_name', fb.display_name,
                            'phone_status', p.status
                          ) order by (i.phone_id is null), coalesce(m.brand || ' ' || m.name, a.name))
                     from public.stock_count_items i
                     left join public.phones p on p.id = i.phone_id
                     left join public.models m on m.id = p.model_id
                     left join public.accessory_batches b on b.id = i.batch_id
                     left join public.accessories a on a.id = b.accessory_id
                     left join public.staff fb on fb.id = i.found_by
                    where i.count_id = c.id
                 ), '[]'::jsonb)
               ) as j
          from public.stock_counts c
          join public.staff st on st.id = c.staff_id
         where c.shop_id = v_shop
         order by c.created_at desc limit v_limit
      ) x
    ), '[]'::jsonb);
  end if;

  raise exception 'invalid_request' using errcode = '22023';
end;
$$;

-- ============================================================
-- 7) الصلاحيات
-- ============================================================

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.set_count_scope(boolean, text[])',
    'public.stock_count_sheet()',
    'public.stock_count(uuid, text[], uuid[], jsonb, text)',
    'public.mark_phone_found(uuid)',
    'public.edit_cost(uuid, uuid, integer)',
    'public.missing_costs()',
    'public.profit_report(date, date)',
    'public.audit_list(text, integer)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end;
$$;

commit;
