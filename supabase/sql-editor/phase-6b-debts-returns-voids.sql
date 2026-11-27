-- ملف مُولَّد تلقائياً بـ scripts/bundle-migrations.mjs — لا تعدّله يدوياً.
-- الملفات: 20261127000017_debts_returns_voids.sql … 20261127000017_debts_returns_voids.sql (1)
-- طريقة الاستعمال: انسخ الملف كاملاً والصقه في Supabase ← SQL Editor ← Run.
-- كله في transaction واحدة: إن ظهر خطأ لا يُطبَّق أي شيء.

begin;

-- ============================================================
-- 20261127000017_debts_returns_voids.sql
-- ============================================================
-- المرحلة 6 (الجزء ب) — الديون والسداد ورصيد الزبون، والإرجاع، والإلغاء.
-- المرجع: القسم 2.9، 2.10، 2.11، 2.12، 4، و11.7.
-- يُلصق بعد ملف الجزء أ (20261127000016_phase6_enums.sql).

-- ============================================================
-- 1) «رصيد الزبون» طريقة دفع من النظام
-- ============================================================

alter table public.payment_methods drop constraint payment_methods_system_kinds;
alter table public.payment_methods add constraint payment_methods_system_kinds
  check (is_system = (kind in ('debt', 'trade_in', 'loan_offset', 'customer_credit')));

create or replace function app.create_shop_defaults() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.payment_methods (shop_id, code, kind, is_system, sort_order) values
    (new.id, 'cash',            'cash',            false, 1),  -- نقداً
    (new.id, 'bankily',         'app',             false, 2),  -- بنكيلي
    (new.id, 'masrvi',          'app',             false, 3),  -- مصرفي
    (new.id, 'sedad',           'app',             false, 4),  -- سداد
    (new.id, 'debt',            'debt',            true,  5),  -- دين
    (new.id, 'trade_in',        'trade_in',        true,  6),  -- هاتف مقابل
    (new.id, 'loan_offset',     'loan_offset',     true,  7),  -- خصم من السلفة
    (new.id, 'customer_credit', 'customer_credit', true,  8);  -- رصيد الزبون (11.7)

  insert into public.expense_categories (shop_id, code, sort_order) values
    (new.id, 'rent',         1),
    (new.id, 'electricity',  2),
    (new.id, 'lunch',        3),
    (new.id, 'salaries',     4),
    (new.id, 'phone_credit', 5),
    (new.id, 'transport',    6),
    (new.id, 'other',        7);
  return new;
end;
$$;

-- المحلات الموجودة
insert into public.payment_methods (shop_id, code, kind, is_system, sort_order)
select s.id, 'customer_credit', 'customer_credit', true, 8 from public.shops s
 where not exists (select 1 from public.payment_methods pm where pm.shop_id = s.id and pm.kind = 'customer_credit');

-- ============================================================
-- 2) إضافات على الجداول
-- ============================================================

-- ربط حركة «شراء مستعمل» بالهاتف، لإلغائها (القسم 2.12).
alter table public.transactions add column phone_id uuid;
alter table public.transactions add constraint transactions_phone_fk
  foreign key (phone_id, shop_id) references public.phones (id, shop_id);
create index transactions_phone_idx on public.transactions (phone_id) where phone_id is not null;

update public.transactions t
   set phone_id = sm.phone_id
  from public.stock_movements sm
 where t.type = 'used_phone_purchase' and t.phone_id is null
   and sm.kind = 'customer_purchase' and sm.shop_id = t.shop_id
   and sm.created_at = t.created_at and sm.staff_id = t.staff_id;

-- سجل المرتجعات: من أرجع، ومتى، وماذا، وكم أُلغي من الدين، وكم رُدّ (القسم 2.11 و11.7).
create table public.sale_returns (
  id                   uuid primary key default gen_random_uuid(),
  shop_id              uuid not null references public.shops (id) on delete cascade,
  client_id            uuid not null unique,
  sale_id              uuid not null,
  staff_id             uuid not null,
  created_at           timestamptz not null default now(),
  return_value         integer not null check (return_value >= 0),  -- قيمة المنتجات المُرجَعة
  debt_cancelled       integer not null default 0 check (debt_cancelled >= 0),
  trade_in_returned    boolean not null default false,              -- أُعيد الهاتف القديم للزبون
  refund_amount        integer not null default 0 check (refund_amount >= 0),
  refund_method_id     uuid,
  refund_transaction_id uuid,
  note                 text,
  voided_at            timestamptz,
  voided_by            uuid,
  void_reason          text,

  constraint sale_returns_id_shop_key unique (id, shop_id),
  constraint sale_returns_sale_fk foreign key (sale_id, shop_id) references public.sales (id, shop_id),
  constraint sale_returns_staff_fk foreign key (staff_id, shop_id) references public.staff (id, shop_id),
  constraint sale_returns_method_fk foreign key (refund_method_id, shop_id) references public.payment_methods (id, shop_id),
  constraint sale_returns_refund_tx_fk foreign key (refund_transaction_id, shop_id) references public.transactions (id, shop_id),
  constraint sale_returns_voided_by_fk foreign key (voided_by, shop_id) references public.staff (id, shop_id),
  constraint sale_returns_void_consistent check (
    (voided_at is null) = (voided_by is null) and (voided_at is null) = (void_reason is null)
  )
);
create index sale_returns_sale_idx on public.sale_returns (sale_id);

-- حركة المخزون تعرف الإرجاع الذي أنشأها (لإلغائه بدقة).
alter table public.stock_movements add column return_id uuid;
alter table public.stock_movements add constraint stock_movements_return_fk
  foreign key (return_id, shop_id) references public.sale_returns (id, shop_id);
create index stock_movements_return_idx on public.stock_movements (return_id) where return_id is not null;
create index sale_returns_shop_idx on public.sale_returns (shop_id, created_at desc);

create table public.sale_return_items (
  id                uuid primary key default gen_random_uuid(),
  shop_id           uuid not null references public.shops (id) on delete cascade,
  return_id         uuid not null,
  sale_item_id      uuid not null,
  quantity          integer not null check (quantity > 0),
  amount            integer not null check (amount >= 0),  -- سعر البيع × الكمية
  cost              integer,                               -- تكلفة القطع المُرجَعة (null = بلا تكلفة)
  tax_added_to_cost integer not null default 0,            -- ضريبة الهاتف أُضيفت إلى تكلفته (11.7)

  constraint sale_return_items_return_fk foreign key (return_id, shop_id) references public.sale_returns (id, shop_id),
  constraint sale_return_items_item_fk foreign key (sale_item_id, shop_id) references public.sale_items (id, shop_id)
);
create index sale_return_items_return_idx on public.sale_return_items (return_id);
create index sale_return_items_item_idx on public.sale_return_items (sale_item_id);

alter table public.sale_returns enable row level security;
alter table public.sale_return_items enable row level security;
revoke all on public.sale_returns, public.sale_return_items from anon, authenticated;
grant select on public.sale_returns to authenticated;
grant select (id, shop_id, return_id, sale_item_id, quantity, amount, tax_added_to_cost) on public.sale_return_items to authenticated;
create policy sale_returns_select on public.sale_returns
  for select to authenticated using (shop_id = (select app.current_shop_id()));
create policy sale_return_items_select on public.sale_return_items
  for select to authenticated using (shop_id = (select app.current_shop_id()));

-- ============================================================
-- 3) أدوات
-- ============================================================

-- رصيد الزبون (القسم 11.7): إيداعات − استردادات − ما دُفع به + ما رُدّ إليه. الحركات الملغاة لا تُحسب.
create function app.customer_credit_balance(p_customer_id uuid) returns integer
language plpgsql stable security definer set search_path = '' as $$
declare
  v_balance bigint;
begin
  select coalesce(sum(
           case
             when t.type = 'customer_deposit' then t.amount
             when t.type = 'customer_withdrawal' then -t.amount
             when pm.kind = 'customer_credit' and t.direction = 'in' then -t.amount
             when pm.kind = 'customer_credit' and t.direction = 'out' then t.amount
             else 0
           end), 0)
    into v_balance
    from public.transactions t
    join public.payment_methods pm on pm.id = t.payment_method_id
   where t.customer_id = p_customer_id and t.voided_at is null;
  return v_balance::integer;
end;
$$;

-- دين متأخر (القسم 2.10): بعد موعد السداد إن وُجد، وإلا بعد debt_overdue_days من تاريخه.
create function app.debt_is_overdue(p_due_date date, p_created_at timestamptz, p_overdue_days integer)
returns boolean language sql stable set search_path = '' as $$
  select case
    when p_due_date is not null then p_due_date < current_date
    else p_created_at + make_interval(days => p_overdue_days) < now()
  end;
$$;

-- «رصيد الزبون» يُستعمل للدفع فقط إن كان الزبون معروفاً ورصيده يكفي.
create function app.check_customer_credit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_kind public.payment_method_kind;
begin
  select pm.kind into v_kind from public.payment_methods pm where pm.id = new.payment_method_id;
  if v_kind = 'customer_credit' and new.direction = 'in' then
    if new.customer_id is null then
      raise exception 'customer_required_for_credit' using errcode = '22023';
    end if;
    perform 1 from public.customers c where c.id = new.customer_id for update;
    if app.customer_credit_balance(new.customer_id) < new.amount then
      raise exception 'insufficient_credit' using errcode = '22023';
    end if;
  end if;
  return new;
end;
$$;

create trigger transactions_check_customer_credit
  before insert on public.transactions
  for each row execute function app.check_customer_credit();

revoke all on function app.customer_credit_balance(uuid), app.debt_is_overdue(date, timestamptz, integer), app.check_customer_credit() from public;
grant execute on function app.customer_credit_balance(uuid), app.debt_is_overdue(date, timestamptz, integer) to authenticated, service_role;

-- طريقة سداد/رد: مالية (نقد/تطبيق) أو «رصيد الزبون»، مفعّلة، من نفس المحل.
create function app.money_or_credit_method(p_shop_id uuid, p_method_id uuid) returns public.payment_methods
language plpgsql stable security definer set search_path = '' as $$
declare
  v_method public.payment_methods%rowtype;
begin
  select * into v_method from public.payment_methods pm
   where pm.id = p_method_id and pm.shop_id = p_shop_id and pm.is_enabled
     and pm.kind in ('cash', 'app', 'customer_credit');
  if not found then
    raise exception 'invalid_payment_method' using errcode = '22023';
  end if;
  return v_method;
end;
$$;
revoke all on function app.money_or_credit_method(uuid, uuid) from public;
grant execute on function app.money_or_credit_method(uuid, uuid) to authenticated, service_role;

-- ============================================================
-- 4) السداد ورصيد الزبون (القسم 2.10 و11.7)
-- ============================================================

-- السداد على مجموع دين الزبون، من أقدم دين أولاً، ويُحفظ التوزيع.
-- المبلغ الزائد عن الدين يُحفظ إيداعاً للزبون (11.7). بـ«رصيد الزبون» لا يتجاوز الدين.
create function public.record_debt_payment(
  p_client_id    uuid,
  p_customer_id  uuid,
  p_amount       integer,
  p_method_id    uuid,
  p_reference_no text,
  p_note         text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_staff   public.staff%rowtype;
  v_method  public.payment_methods%rowtype;
  v_debt    record;
  v_open    bigint;
  v_pay     integer;
  v_deposit integer;
  v_left    integer;
  v_take    integer;
  v_tx_id   uuid;
  v_dep_id  uuid;
  v_allocs  jsonb := '[]'::jsonb;
begin
  v_staff := app.require('record_debt_payment');
  perform app.require_started(v_staff.shop_id);

  if p_client_id is null then
    raise exception 'invalid_request' using errcode = '22023';
  end if;
  if exists (select 1 from public.transactions t where t.client_id = p_client_id) then
    return jsonb_build_object('duplicate', true);
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;
  if not exists (select 1 from public.customers c where c.id = p_customer_id and c.shop_id = v_staff.shop_id) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  v_method := app.money_or_credit_method(v_staff.shop_id, p_method_id);

  select coalesce(sum(d.remaining), 0) into v_open
    from public.debts d
   where d.shop_id = v_staff.shop_id and d.customer_id = p_customer_id and d.status = 'open';

  v_pay := least(p_amount, v_open)::integer;
  v_deposit := p_amount - v_pay;
  if v_deposit > 0 and v_method.kind = 'customer_credit' then
    raise exception 'amount_exceeds_debt' using errcode = '22023';
  end if;

  if v_pay > 0 then
    insert into public.transactions (shop_id, client_id, type, direction, amount, payment_method_id, customer_id, reference_no, note, staff_id)
    values (v_staff.shop_id, p_client_id, 'debt_payment', 'in', v_pay, v_method.id, p_customer_id,
            nullif(btrim(coalesce(p_reference_no, '')), ''), nullif(btrim(coalesce(p_note, '')), ''), v_staff.id)
    returning id into v_tx_id;

    v_left := v_pay;
    for v_debt in
      select d.id, d.remaining from public.debts d
       where d.shop_id = v_staff.shop_id and d.customer_id = p_customer_id and d.status = 'open'
       order by d.created_at, d.id
       for update
    loop
      exit when v_left = 0;
      v_take := least(v_left, v_debt.remaining);
      insert into public.debt_allocations (shop_id, transaction_id, debt_id, amount)
      values (v_staff.shop_id, v_tx_id, v_debt.id, v_take);
      update public.debts
         set remaining = remaining - v_take,
             status = case when remaining - v_take = 0 then 'paid'::public.debt_status else status end
       where id = v_debt.id;
      v_allocs := v_allocs || jsonb_build_object('debt_id', v_debt.id, 'amount', v_take);
      v_left := v_left - v_take;
    end loop;
  end if;

  if v_deposit > 0 then
    insert into public.transactions (shop_id, client_id, type, direction, amount, payment_method_id, customer_id,
                                     reference_no, note, staff_id, related_transaction_id)
    values (v_staff.shop_id, case when v_pay = 0 then p_client_id end, 'customer_deposit', 'in', v_deposit, v_method.id,
            p_customer_id, nullif(btrim(coalesce(p_reference_no, '')), ''), nullif(btrim(coalesce(p_note, '')), ''),
            v_staff.id, v_tx_id)
    returning id into v_dep_id;
  end if;

  return jsonb_build_object('duplicate', false, 'paid', v_pay, 'deposit', v_deposit,
                            'transaction_id', coalesce(v_tx_id, v_dep_id), 'allocations', v_allocs);
end;
$$;

-- إيداع مباشر في رصيد الزبون (مال يدخل الطريقة المختارة؛ ليس ربحاً).
create function public.customer_deposit(
  p_client_id uuid, p_customer_id uuid, p_amount integer, p_method_id uuid, p_reference_no text, p_note text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_staff  public.staff%rowtype;
  v_method public.payment_methods%rowtype;
  v_id     uuid;
begin
  v_staff := app.require('record_debt_payment');
  perform app.require_started(v_staff.shop_id);
  if p_client_id is null then
    raise exception 'invalid_request' using errcode = '22023';
  end if;
  if exists (select 1 from public.transactions t where t.client_id = p_client_id) then
    return jsonb_build_object('duplicate', true);
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;
  if not exists (select 1 from public.customers c where c.id = p_customer_id and c.shop_id = v_staff.shop_id) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  v_method := app.money_or_credit_method(v_staff.shop_id, p_method_id);
  if v_method.kind = 'customer_credit' then
    raise exception 'invalid_payment_method' using errcode = '22023';
  end if;
  insert into public.transactions (shop_id, client_id, type, direction, amount, payment_method_id, customer_id, reference_no, note, staff_id)
  values (v_staff.shop_id, p_client_id, 'customer_deposit', 'in', p_amount, v_method.id, p_customer_id,
          nullif(btrim(coalesce(p_reference_no, '')), ''), nullif(btrim(coalesce(p_note, '')), ''), v_staff.id)
  returning id into v_id;
  return jsonb_build_object('duplicate', false, 'transaction_id', v_id);
end;
$$;

-- استرداد الزبون رصيده مالاً (مال يخرج من الطريقة المختارة). لا يتجاوز الرصيد.
create function public.customer_withdrawal(
  p_client_id uuid, p_customer_id uuid, p_amount integer, p_method_id uuid, p_reference_no text, p_note text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_staff  public.staff%rowtype;
  v_method public.payment_methods%rowtype;
  v_id     uuid;
begin
  v_staff := app.require('record_debt_payment');
  perform app.require_started(v_staff.shop_id);
  if p_client_id is null then
    raise exception 'invalid_request' using errcode = '22023';
  end if;
  if exists (select 1 from public.transactions t where t.client_id = p_client_id) then
    return jsonb_build_object('duplicate', true);
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;
  perform 1 from public.customers c where c.id = p_customer_id and c.shop_id = v_staff.shop_id for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  v_method := app.money_or_credit_method(v_staff.shop_id, p_method_id);
  if v_method.kind = 'customer_credit' then
    raise exception 'invalid_payment_method' using errcode = '22023';
  end if;
  if app.customer_credit_balance(p_customer_id) < p_amount then
    raise exception 'insufficient_credit' using errcode = '22023';
  end if;
  insert into public.transactions (shop_id, client_id, type, direction, amount, payment_method_id, customer_id, reference_no, note, staff_id)
  values (v_staff.shop_id, p_client_id, 'customer_withdrawal', 'out', p_amount, v_method.id, p_customer_id,
          nullif(btrim(coalesce(p_reference_no, '')), ''), nullif(btrim(coalesce(p_note, '')), ''), v_staff.id)
  returning id into v_id;
  return jsonb_build_object('duplicate', false, 'transaction_id', v_id);
end;
$$;

-- ============================================================
-- 5) الإرجاع (القسم 2.11 و2.9)
-- ============================================================

-- p_items: [{ "sale_item_id": uuid, "quantity": int }]
-- خطواته: المنتج يعود إلى المخزون (الهاتف بنفس الصف، والإكسسوار إلى دفعته) ← يُلغى دين البيعة أولاً
-- ← الباقي يُرَدّ بالطريقة المختارة ← البيعة «مُرجَعة» أو «مُرجَعة جزئياً». الأثر على الربح في يوم الإرجاع.
-- بيعة فيها مبادلة تُرجَع كاملة فقط (11.7): يُعاد الهاتف القديم + ما دُفع مالاً،
-- وإن بيع الهاتف القديم تُرَدّ قيمته مالاً وتبقى بيعته كما هي.
create function public.process_return(
  p_client_id        uuid,
  p_sale_id          uuid,
  p_items            jsonb,
  p_refund_method_id uuid,
  p_note             text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_staff       public.staff%rowtype;
  v_sale        public.sales%rowtype;
  v_existing    public.sale_returns%rowtype;
  v_item        jsonb;
  v_si          public.sale_items%rowtype;
  v_qty         integer;
  v_value       bigint := 0;
  v_return_id   uuid;
  v_debt        public.debts%rowtype;
  v_cancel      integer := 0;
  v_trade_value integer := 0;
  v_trade_phone public.phones%rowtype;
  v_trade_back  boolean := false;
  v_refund      integer;
  v_method      public.payment_methods%rowtype;
  v_refund_tx   uuid;
  v_batch       record;
  v_left        integer;
  v_take        integer;
  v_item_cost   bigint;
  v_cost_known  boolean;
  v_tax_add     integer;
  v_all_items   integer;
  v_req_items   integer;
begin
  v_staff := app.require('process_return');

  if p_client_id is null then
    raise exception 'invalid_request' using errcode = '22023';
  end if;
  select * into v_existing from public.sale_returns r where r.client_id = p_client_id;
  if found then
    return jsonb_build_object('duplicate', true, 'return_id', v_existing.id);
  end if;

  select * into v_sale from public.sales s where s.id = p_sale_id and s.shop_id = v_staff.shop_id for update;
  if not found or v_sale.status = 'voided' then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'empty_return' using errcode = '22023';
  end if;

  -- مبادلة؟ (سطر «هاتف مقابل» غير ملغى)
  select coalesce(sum(t.amount), 0)::integer into v_trade_value
    from public.transactions t join public.payment_methods pm on pm.id = t.payment_method_id
   where t.sale_id = v_sale.id and t.type = 'sale_payment' and pm.kind = 'trade_in' and t.voided_at is null;

  if v_trade_value > 0 then
    -- كاملة فقط: كل المنتجات بكل كمياتها، ولا إرجاع سابق
    select count(*) into v_all_items from public.sale_items i where i.sale_id = v_sale.id;
    select count(*) into v_req_items
      from public.sale_items i
     where i.sale_id = v_sale.id and i.returned_qty = 0
       and exists (select 1 from jsonb_array_elements(p_items) x
                    where (x ->> 'sale_item_id')::uuid = i.id and (x ->> 'quantity')::integer = i.quantity);
    if v_req_items <> v_all_items or jsonb_array_length(p_items) <> v_all_items then
      raise exception 'trade_in_sale_full_return_only' using errcode = '22023';
    end if;
  end if;

  insert into public.sale_returns (shop_id, client_id, sale_id, staff_id, return_value, note)
  values (v_staff.shop_id, p_client_id, v_sale.id, v_staff.id, 0, nullif(btrim(coalesce(p_note, '')), ''))
  returning id into v_return_id;

  -- ---------- المنتجات تعود إلى المخزون ----------
  for v_item in select * from jsonb_array_elements(p_items) loop
    select * into v_si from public.sale_items i
     where i.id = (v_item ->> 'sale_item_id')::uuid and i.sale_id = v_sale.id for update;
    if not found then
      raise exception 'not_found' using errcode = 'P0002';
    end if;
    if coalesce(v_item ->> 'quantity', '') !~ '^[0-9]+$' or (v_item ->> 'quantity')::integer <= 0 then
      raise exception 'invalid_quantity' using errcode = '22023';
    end if;
    v_qty := (v_item ->> 'quantity')::integer;
    if v_qty > v_si.quantity - v_si.returned_qty then
      raise exception 'return_exceeds_sold' using errcode = '22023';
    end if;

    v_tax_add := 0;
    if v_si.phone_id is not null then
      -- الهاتف يعود بنفس الصف. ضريبة دفعها المحل تُضاف إلى تكلفته فلا تضيع (11.7).
      v_tax_add := case when v_si.tax > 0 then v_si.tax else 0 end;
      update public.phones
         set status = 'in_stock',
             cost = case when cost is not null then cost + v_tax_add else cost end
       where id = v_si.phone_id;
      insert into public.stock_movements (shop_id, kind, phone_id, quantity, sale_id, sale_item_id, staff_id, return_id)
      values (v_staff.shop_id, 'return', v_si.phone_id, 1, v_sale.id, v_si.id, v_staff.id, v_return_id);
      v_item_cost := v_si.cost;
    else
      -- الإكسسوار يعود إلى الدفعة التي خرج منها (آخر ما خرج أولاً)
      v_left := v_qty;
      v_item_cost := 0;
      v_cost_known := true;
      for v_batch in
        select sb.batch_id, sb.unit_cost,
               sb.quantity - coalesce((
                 select sum(sm.quantity) from public.stock_movements sm
                  where sm.sale_item_id = v_si.id and sm.batch_id = sb.batch_id and sm.kind = 'return'
               ), 0) as returnable
          from public.sale_item_batches sb
          join public.accessory_batches b on b.id = sb.batch_id
         where sb.sale_item_id = v_si.id
         order by b.received_at desc, b.id desc
      loop
        exit when v_left = 0;
        continue when v_batch.returnable <= 0;
        v_take := least(v_left, v_batch.returnable);
        update public.accessory_batches set quantity_remaining = quantity_remaining + v_take where id = v_batch.batch_id;
        insert into public.stock_movements (shop_id, kind, batch_id, quantity, sale_id, sale_item_id, staff_id, return_id)
        values (v_staff.shop_id, 'return', v_batch.batch_id, v_take, v_sale.id, v_si.id, v_staff.id, v_return_id);
        if v_batch.unit_cost is null then
          v_cost_known := false;
        else
          v_item_cost := v_item_cost + v_take::bigint * v_batch.unit_cost;
        end if;
        v_left := v_left - v_take;
      end loop;
      if v_left > 0 then
        raise exception 'return_exceeds_sold' using errcode = '22023';
      end if;
      -- السطر بلا تكلفة يبقى بلا تكلفة عند الإرجاع (القسم 2.14)
      if v_si.cost is null or not v_cost_known then
        v_item_cost := null;
      end if;
    end if;

    update public.sale_items set returned_qty = returned_qty + v_qty where id = v_si.id;
    insert into public.sale_return_items (shop_id, return_id, sale_item_id, quantity, amount, cost, tax_added_to_cost)
    values (v_staff.shop_id, v_return_id, v_si.id, v_qty, v_si.unit_price * v_qty, v_item_cost, v_tax_add);
    v_value := v_value + v_si.unit_price::bigint * v_qty;
  end loop;

  -- ---------- يُلغى دين البيعة أولاً ----------
  select * into v_debt from public.debts d where d.sale_id = v_sale.id and d.status = 'open' for update;
  if found then
    v_cancel := least(v_debt.remaining, v_value)::integer;
    update public.debts
       set remaining = remaining - v_cancel,
           status = case
             when remaining - v_cancel > 0 then 'open'::public.debt_status
             when exists (select 1 from public.debt_allocations a join public.transactions t on t.id = a.transaction_id
                           where a.debt_id = v_debt.id and t.voided_at is null) then 'paid'::public.debt_status
             else 'cancelled'::public.debt_status
           end
     where id = v_debt.id;
  end if;

  -- ---------- الهاتف القديم (المبادلة) ----------
  v_refund := (v_value - v_cancel)::integer;
  if v_trade_value > 0 then
    select p.* into v_trade_phone
      from public.stock_movements sm join public.phones p on p.id = sm.phone_id
     where sm.sale_id = v_sale.id and sm.kind = 'trade_in'
     for update of p;
    if found and v_trade_phone.status = 'in_stock' then
      update public.phones set status = 'returned_to_customer' where id = v_trade_phone.id;
      insert into public.stock_movements (shop_id, kind, phone_id, quantity, sale_id, staff_id, return_id)
      values (v_staff.shop_id, 'return', v_trade_phone.id, -1, v_sale.id, v_staff.id, v_return_id);
      v_trade_back := true;
      v_refund := v_refund - v_trade_value;
    end if;
  end if;

  -- ---------- الباقي يُرَدّ للزبون ----------
  if v_refund > 0 then
    v_method := app.money_or_credit_method(v_staff.shop_id, p_refund_method_id);
    if v_method.kind = 'customer_credit' and v_sale.customer_id is null then
      raise exception 'customer_required_for_credit' using errcode = '22023';
    end if;
    insert into public.transactions (shop_id, type, direction, amount, payment_method_id, sale_id, customer_id, staff_id)
    values (v_staff.shop_id, 'refund', 'out', v_refund, v_method.id, v_sale.id, v_sale.customer_id, v_staff.id)
    returning id into v_refund_tx;
  end if;

  update public.sale_returns
     set return_value = v_value::integer,
         debt_cancelled = v_cancel,
         trade_in_returned = v_trade_back,
         refund_amount = greatest(v_refund, 0),
         refund_method_id = case when v_refund > 0 then v_method.id end,
         refund_transaction_id = v_refund_tx
   where id = v_return_id;

  update public.sales s
     set status = case
       when not exists (select 1 from public.sale_items i where i.sale_id = s.id and i.returned_qty < i.quantity)
         then 'returned'::public.sale_status
       else 'partially_returned'::public.sale_status
     end
   where s.id = v_sale.id;

  return jsonb_build_object(
    'duplicate', false, 'return_id', v_return_id, 'return_value', v_value,
    'debt_cancelled', v_cancel, 'trade_in_returned', v_trade_back,
    'trade_in_value', v_trade_value, 'refund_amount', greatest(v_refund, 0)
  );
end;
$$;

-- ============================================================
-- 6) الإلغاء (القسم 2.12)
-- ============================================================

-- البائع: عملياته هو فقط خلال 15 دقيقة. المالك: أي عملية في أي وقت (عبر can('void')).
-- لا حذف أبداً: «ملغاة» مع السبب ومن ألغاها ومتى. السبب إجباري.
create function app.require_void(p_created_by uuid, p_created_at timestamptz, p_reason text) returns public.staff
language plpgsql security definer set search_path = '' as $$
declare
  v_staff public.staff%rowtype;
begin
  v_staff := app.require('void', jsonb_build_object('created_by', p_created_by, 'created_at', p_created_at));
  if nullif(btrim(coalesce(p_reason, '')), '') is null then
    raise exception 'void_reason_required' using errcode = '22023';
  end if;
  return v_staff;
end;
$$;
revoke all on function app.require_void(uuid, timestamptz, text) from public;
grant execute on function app.require_void(uuid, timestamptz, text) to authenticated, service_role;

-- إلغاء بيعة: يعكس كل آثارها (المخزون، والدين، وأسطر الدفع، والضريبة).
-- ممنوع إن كان فيها إرجاع غير ملغى، أو سداد على دينها، أو بيع هاتفها المقابل (11.7).
create function public.void_sale(p_sale_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_sale  public.sales%rowtype;
  v_staff public.staff%rowtype;
  v_si    record;
  v_sb    record;
  v_trade public.phones%rowtype;
begin
  select * into v_sale from public.sales s where s.id = p_sale_id and s.shop_id = app.current_shop_id() for update;
  if not found or v_sale.status = 'voided' then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  v_staff := app.require_void(v_sale.staff_id, v_sale.sold_at, p_reason);

  if exists (select 1 from public.sale_returns r where r.sale_id = v_sale.id and r.voided_at is null) then
    raise exception 'void_returns_first' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.debts d
      join public.debt_allocations a on a.debt_id = d.id
      join public.transactions t on t.id = a.transaction_id
     where d.sale_id = v_sale.id and t.voided_at is null
  ) then
    raise exception 'void_debt_payments_first' using errcode = '22023';
  end if;

  select p.* into v_trade from public.stock_movements sm join public.phones p on p.id = sm.phone_id
   where sm.sale_id = v_sale.id and sm.kind = 'trade_in' for update of p;
  if found then
    if v_trade.status <> 'in_stock' then
      raise exception 'trade_in_phone_sold' using errcode = '22023';
    end if;
    update public.phones set status = 'voided' where id = v_trade.id;
    insert into public.stock_movements (shop_id, kind, phone_id, quantity, sale_id, staff_id, note)
    values (v_sale.shop_id, 'void', v_trade.id, -1, v_sale.id, v_staff.id, p_reason);
  end if;

  for v_si in select * from public.sale_items i where i.sale_id = v_sale.id loop
    if v_si.phone_id is not null then
      update public.phones set status = 'in_stock' where id = v_si.phone_id;
      insert into public.stock_movements (shop_id, kind, phone_id, quantity, sale_id, sale_item_id, staff_id, note)
      values (v_sale.shop_id, 'void', v_si.phone_id, 1, v_sale.id, v_si.id, v_staff.id, p_reason);
    else
      for v_sb in select * from public.sale_item_batches sb where sb.sale_item_id = v_si.id loop
        update public.accessory_batches set quantity_remaining = quantity_remaining + v_sb.quantity where id = v_sb.batch_id;
        insert into public.stock_movements (shop_id, kind, batch_id, quantity, sale_id, sale_item_id, staff_id, note)
        values (v_sale.shop_id, 'void', v_sb.batch_id, v_sb.quantity, v_sale.id, v_si.id, v_staff.id, p_reason);
      end loop;
    end if;
  end loop;

  update public.debts set remaining = 0, status = 'cancelled' where sale_id = v_sale.id and status <> 'cancelled';
  update public.transactions
     set voided_at = now(), voided_by = v_staff.id, void_reason = btrim(p_reason)
   where sale_id = v_sale.id and voided_at is null;
  update public.sales
     set status = 'voided', voided_at = now(), voided_by = v_staff.id, void_reason = btrim(p_reason)
   where id = v_sale.id;
end;
$$;

-- إلغاء حركة مال: سداد دين، أو إيداع/استرداد رصيد زبون، أو شراء هاتف مستعمل (11.7).
-- حركات البيعة تُلغى مع البيعة (void_sale)، وحركة رد الإرجاع مع الإرجاع (void_return).
create function public.void_transaction(p_transaction_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_tx    public.transactions%rowtype;
  v_staff public.staff%rowtype;
  v_alloc record;
  v_dep   public.transactions%rowtype;
  v_phone public.phones%rowtype;
begin
  select * into v_tx from public.transactions t
   where t.id = p_transaction_id and t.shop_id = app.current_shop_id() for update;
  if not found or v_tx.voided_at is not null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if v_tx.type not in ('debt_payment', 'customer_deposit', 'customer_withdrawal', 'used_phone_purchase') then
    raise exception 'void_not_supported' using errcode = '22023';
  end if;
  v_staff := app.require_void(v_tx.staff_id, v_tx.created_at, p_reason);

  update public.transactions
     set voided_at = now(), voided_by = v_staff.id, void_reason = btrim(p_reason)
   where id = v_tx.id;

  if v_tx.type = 'debt_payment' then
    -- يعود الدين كما كان قبل الدفعة
    for v_alloc in select a.debt_id, a.amount from public.debt_allocations a where a.transaction_id = v_tx.id loop
      update public.debts set remaining = remaining + v_alloc.amount, status = 'open' where id = v_alloc.debt_id;
    end loop;
    -- والجزء الزائد الذي صار إيداعاً يُلغى معها
    for v_dep in select * from public.transactions t where t.related_transaction_id = v_tx.id and t.voided_at is null loop
      update public.transactions set voided_at = now(), voided_by = v_staff.id, void_reason = btrim(p_reason) where id = v_dep.id;
    end loop;
  elsif v_tx.type = 'used_phone_purchase' then
    select * into v_phone from public.phones p where p.id = v_tx.phone_id for update;
    if not found or v_phone.status <> 'in_stock' then
      raise exception 'phone_not_in_stock: %', coalesce(v_phone.imei, '') using errcode = 'P0001';
    end if;
    update public.phones set status = 'voided' where id = v_phone.id;
    insert into public.stock_movements (shop_id, kind, phone_id, quantity, staff_id, note)
    values (v_tx.shop_id, 'void', v_phone.id, -1, v_staff.id, p_reason);
  end if;

  -- رصيد الزبون لا يصير سالباً (إيداع استُعمل بعد ذلك لا يُلغى قبل إلغاء ما استعمله)
  if v_tx.customer_id is not null and app.customer_credit_balance(v_tx.customer_id) < 0 then
    raise exception 'credit_already_used' using errcode = '22023';
  end if;
end;
$$;

-- إلغاء إرجاع (خطأ إدخال): المنتجات تعود «مباعة»، وما أُلغي من الدين يعود، وحركة الرد تُلغى.
-- ممنوع إن بيع المنتج المُرجَع مرة أخرى.
create function public.void_return(p_return_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_ret   public.sale_returns%rowtype;
  v_staff public.staff%rowtype;
  v_ri    record;
  v_sm    record;
  v_phone public.phones%rowtype;
  v_debt  public.debts%rowtype;
  v_customer uuid;
begin
  select * into v_ret from public.sale_returns r
   where r.id = p_return_id and r.shop_id = app.current_shop_id() for update;
  if not found or v_ret.voided_at is not null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  v_staff := app.require_void(v_ret.staff_id, v_ret.created_at, p_reason);

  for v_ri in
    select ri.*, si.phone_id from public.sale_return_items ri join public.sale_items si on si.id = ri.sale_item_id
     where ri.return_id = v_ret.id
  loop
    if v_ri.phone_id is not null then
      select * into v_phone from public.phones p where p.id = v_ri.phone_id for update;
      if v_phone.status <> 'in_stock' then
        raise exception 'returned_item_sold: %', v_phone.imei using errcode = 'P0001';
      end if;
      update public.phones
         set status = 'sold', cost = case when cost is not null then cost - v_ri.tax_added_to_cost else cost end
       where id = v_phone.id;
      insert into public.stock_movements (shop_id, kind, phone_id, quantity, sale_id, sale_item_id, staff_id, note)
      values (v_ret.shop_id, 'void', v_phone.id, -1, v_ret.sale_id, v_ri.sale_item_id, v_staff.id, p_reason);
    else
      -- نفس الدفعات التي عادت إليها القطع في هذا الإرجاع
      for v_sm in
        select sm.batch_id, sm.quantity from public.stock_movements sm
         where sm.return_id = v_ret.id and sm.sale_item_id = v_ri.sale_item_id and sm.batch_id is not null
      loop
        update public.accessory_batches set quantity_remaining = quantity_remaining - v_sm.quantity where id = v_sm.batch_id;
        if exists (select 1 from public.accessory_batches b where b.id = v_sm.batch_id and b.quantity_remaining < 0) then
          raise exception 'returned_item_sold: %', v_sm.batch_id using errcode = 'P0001';
        end if;
        insert into public.stock_movements (shop_id, kind, batch_id, quantity, sale_id, sale_item_id, staff_id, note)
        values (v_ret.shop_id, 'void', v_sm.batch_id, -v_sm.quantity, v_ret.sale_id, v_ri.sale_item_id, v_staff.id, p_reason);
      end loop;
    end if;
    update public.sale_items set returned_qty = returned_qty - v_ri.quantity where id = v_ri.sale_item_id;
  end loop;

  -- الهاتف القديم الذي أُعيد للزبون يعود إلى المخزون
  if v_ret.trade_in_returned then
    update public.phones p set status = 'in_stock'
      from public.stock_movements sm
     where sm.sale_id = v_ret.sale_id and sm.kind = 'trade_in' and p.id = sm.phone_id and p.status = 'returned_to_customer';
    insert into public.stock_movements (shop_id, kind, phone_id, quantity, sale_id, staff_id, note)
    select v_ret.shop_id, 'void', sm.phone_id, 1, v_ret.sale_id, v_staff.id, p_reason
      from public.stock_movements sm where sm.sale_id = v_ret.sale_id and sm.kind = 'trade_in';
  end if;

  -- ما أُلغي من الدين يعود
  if v_ret.debt_cancelled > 0 then
    select * into v_debt from public.debts d where d.sale_id = v_ret.sale_id for update;
    update public.debts set remaining = remaining + v_ret.debt_cancelled, status = 'open' where id = v_debt.id;
  end if;

  -- حركة الرد تُلغى
  if v_ret.refund_transaction_id is not null then
    update public.transactions
       set voided_at = now(), voided_by = v_staff.id, void_reason = btrim(p_reason)
     where id = v_ret.refund_transaction_id
    returning customer_id into v_customer;
    if v_customer is not null and app.customer_credit_balance(v_customer) < 0 then
      raise exception 'credit_already_used' using errcode = '22023';
    end if;
  end if;

  update public.sale_returns
     set voided_at = now(), voided_by = v_staff.id, void_reason = btrim(p_reason)
   where id = v_ret.id;

  update public.sales s
     set status = case
       when exists (select 1 from public.sale_items i where i.sale_id = s.id and i.returned_qty > 0) then
         case when exists (select 1 from public.sale_items i where i.sale_id = s.id and i.returned_qty < i.quantity)
              then 'partially_returned'::public.sale_status else 'returned'::public.sale_status end
       else 'completed'::public.sale_status
     end
   where s.id = v_ret.sale_id;
end;
$$;

-- ============================================================
-- 7) قراءات الشاشات
-- ============================================================

-- الديون حسب الزبون (الشاشة 7): مجموع المفتوح، والمتأخر، ورصيد الزبون.
create function public.debts_overview() returns table (
  customer_id uuid, name text, phone text, open_total integer, open_count integer,
  overdue boolean, oldest_at timestamptz, credit integer
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_shop uuid := app.current_shop_id();
  v_days integer;
begin
  if v_shop is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  select s.debt_overdue_days into v_days from public.shops s where s.id = v_shop;
  return query
    with open_debts as (
      select d.customer_id,
             sum(d.remaining)::integer as total,
             count(*)::integer as n,
             bool_or(app.debt_is_overdue(d.due_date, d.created_at, v_days)) as late,
             min(d.created_at) as oldest
        from public.debts d
       where d.shop_id = v_shop and d.status = 'open' and d.customer_id is not null
       group by d.customer_id
    ),
    credits as (
      select c.id, app.customer_credit_balance(c.id) as bal
        from public.customers c
       where c.shop_id = v_shop
         and exists (select 1 from public.transactions t
                       join public.payment_methods pm on pm.id = t.payment_method_id
                      where t.customer_id = c.id
                        and (t.type in ('customer_deposit', 'customer_withdrawal') or pm.kind = 'customer_credit'))
    )
    select c.id, c.name, c.phone,
           coalesce(o.total, 0), coalesce(o.n, 0), coalesce(o.late, false), o.oldest,
           coalesce(cr.bal, 0)
      from public.customers c
      left join open_debts o on o.customer_id = c.id
      left join credits cr on cr.id = c.id
     where c.shop_id = v_shop and (o.total > 0 or cr.bal > 0)
     order by coalesce(o.late, false) desc, o.oldest nulls last, c.name;
end;
$$;

-- حساب زبون: ديونه (مع المتأخر)، ورصيده، وحركاته (السداد والإيداع والاسترداد).
-- سجل الحركات للمالك ولصاحب الحركة فقط، كما في القسم 11.1 (البائع يرى حركاته هو).
create function public.customer_account(p_customer_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_shop  uuid := app.current_shop_id();
  v_me    uuid := app.current_staff_id();
  v_owner boolean;
  v_days  integer;
  v_c     public.customers%rowtype;
begin
  select * into v_c from public.customers c where c.id = p_customer_id and c.shop_id = v_shop;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  v_owner := app.can(v_me, 'view_reports');
  select s.debt_overdue_days into v_days from public.shops s where s.id = v_shop;

  return jsonb_build_object(
    'customer', jsonb_build_object('id', v_c.id, 'name', v_c.name, 'phone', v_c.phone),
    'credit', app.customer_credit_balance(v_c.id),
    'debts', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', d.id, 'kind', d.kind, 'amount', d.amount, 'remaining', d.remaining, 'status', d.status,
               'due_date', d.due_date, 'created_at', d.created_at, 'note', d.note,
               'opening_date_pending', d.opening_date_pending,
               'overdue', d.status = 'open' and app.debt_is_overdue(d.due_date, d.created_at, v_days),
               'sale_id', d.sale_id,
               'receipt_no', (select s.receipt_no from public.sales s where s.id = d.sale_id)
             ) order by d.created_at, d.id)
        from public.debts d where d.customer_id = v_c.id and d.status <> 'cancelled'
    ), '[]'::jsonb),
    'transactions', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', t.id, 'type', t.type, 'direction', t.direction, 'amount', t.amount,
               'method_code', pm.code, 'method_name', pm.name, 'method_kind', pm.kind,
               'reference_no', t.reference_no, 'note', t.note, 'created_at', t.created_at,
               'staff_id', t.staff_id, 'staff_name', st.display_name,
               'voided_at', t.voided_at, 'void_reason', t.void_reason, 'sale_id', t.sale_id
             ) order by t.created_at desc)
        from public.transactions t
        join public.payment_methods pm on pm.id = t.payment_method_id
        join public.staff st on st.id = t.staff_id
       where t.customer_id = v_c.id
         and (t.type in ('debt_payment', 'customer_deposit', 'customer_withdrawal')
              or (pm.kind = 'customer_credit'))
         and (v_owner or t.staff_id = v_me)
    ), '[]'::jsonb)
  );
end;
$$;

-- تفاصيل بيعة لشاشتي الإرجاع والإلغاء: المنتجات وما بقي منها، والضمان، والمبادلة، والمرتجعات.
create function public.sale_details(p_sale_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_shop uuid := app.current_shop_id();
  v_sale public.sales%rowtype;
begin
  select * into v_sale from public.sales s where s.id = p_sale_id and s.shop_id = v_shop;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  return jsonb_build_object(
    'sale', jsonb_build_object(
      'id', v_sale.id, 'receipt_no', v_sale.receipt_no, 'sold_at', v_sale.sold_at, 'total', v_sale.total,
      'status', v_sale.status, 'staff_id', v_sale.staff_id, 'customer_id', v_sale.customer_id,
      'void_reason', v_sale.void_reason, 'voided_at', v_sale.voided_at
    ),
    'customer', (select jsonb_build_object('id', c.id, 'name', c.name, 'phone', c.phone,
                                           'credit', app.customer_credit_balance(c.id))
                   from public.customers c where c.id = v_sale.customer_id),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', i.id, 'kind', case when i.phone_id is not null then 'phone' else 'accessory' end,
               'label', coalesce(m.brand || ' ' || m.name || ' ' || m.storage, a.name), 'imei', p.imei,
               'quantity', i.quantity, 'returned_qty', i.returned_qty, 'unit_price', i.unit_price,
               'warranty_until', i.warranty_until
             ) order by (i.phone_id is null), coalesce(m.brand || ' ' || m.name || ' ' || m.storage, a.name), p.imei)
        from public.sale_items i
        left join public.phones p on p.id = i.phone_id
        left join public.models m on m.id = p.model_id
        left join public.accessories a on a.id = i.accessory_id
       where i.sale_id = v_sale.id
    ), '[]'::jsonb),
    'debt_remaining', coalesce((select sum(d.remaining)::integer from public.debts d
                                 where d.sale_id = v_sale.id and d.status = 'open'), 0),
    'trade_in', (
      select jsonb_build_object('value', (
                 select coalesce(sum(t.amount), 0)::integer from public.transactions t
                   join public.payment_methods pm on pm.id = t.payment_method_id
                  where t.sale_id = v_sale.id and t.type = 'sale_payment' and pm.kind = 'trade_in' and t.voided_at is null),
               'imei', p.imei, 'status', p.status,
               'label', m.brand || ' ' || m.name || ' ' || m.storage)
        from public.stock_movements sm
        join public.phones p on p.id = sm.phone_id
        join public.models m on m.id = p.model_id
       where sm.sale_id = v_sale.id and sm.kind = 'trade_in'
       limit 1
    ),
    'returns', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', r.id, 'created_at', r.created_at, 'staff_id', r.staff_id, 'staff_name', st.display_name,
               'return_value', r.return_value, 'debt_cancelled', r.debt_cancelled,
               'trade_in_returned', r.trade_in_returned, 'refund_amount', r.refund_amount,
               'refund_method_code', pm.code, 'refund_method_name', pm.name,
               'voided_at', r.voided_at, 'void_reason', r.void_reason
             ) order by r.created_at)
        from public.sale_returns r
        join public.staff st on st.id = r.staff_id
        left join public.payment_methods pm on pm.id = r.refund_method_id
       where r.sale_id = v_sale.id
    ), '[]'::jsonb)
  );
end;
$$;

-- رصيد زبون واحد (لشاشة البيع: طريقة «رصيد الزبون»).
create function public.customer_credit(p_customer_id uuid) returns integer
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.customers c where c.id = p_customer_id and c.shop_id = app.current_shop_id()) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  return app.customer_credit_balance(p_customer_id);
end;
$$;

-- ============================================================
-- 9) شراء المستعمل يربط حركة المال بالهاتف (لإلغائه)، وتكلفة المرتجعات لمن يحق له
-- ============================================================

-- نفس دالة المرحلة 5، مع phone_id على حركة المال.
create or replace function public.buy_used_phone(
  p_client_id      uuid,
  p_model_id       uuid,
  p_imei           text,
  p_imei2          text,
  p_color          text,
  p_condition_note text,
  p_price          integer,
  p_method_id      uuid,
  p_reference_no   text,
  p_customer       jsonb,
  p_note           text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_staff    public.staff%rowtype;
  v_imei     text := btrim(coalesce(p_imei, ''));
  v_imei2    text := nullif(btrim(coalesce(p_imei2, '')), '');
  v_customer uuid;
  v_phone_id uuid;
begin
  v_staff := app.require('buy_used');
  perform app.require_started(v_staff.shop_id);

  if p_client_id is null then
    raise exception 'invalid_request' using errcode = '22023';
  end if;
  if exists (select 1 from public.transactions t where t.client_id = p_client_id) then
    return jsonb_build_object('duplicate', true);
  end if;

  if p_price is null or p_price <= 0 then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.payment_methods pm
     where pm.id = p_method_id and pm.shop_id = v_staff.shop_id and pm.is_enabled and pm.kind in ('cash', 'app')
  ) then
    raise exception 'invalid_payment_method' using errcode = '22023';
  end if;
  if not app.imei_is_valid(v_imei) then
    raise exception 'invalid_imei: %', v_imei using errcode = '22023';
  end if;
  if v_imei2 is not null and (not app.imei_is_valid(v_imei2) or v_imei2 = v_imei) then
    raise exception 'invalid_imei: %', v_imei2 using errcode = '22023';
  end if;
  if exists (
    select 1 from public.phones p
     where p.shop_id = v_staff.shop_id and p.status = 'in_stock'
       and (p.imei in (v_imei, v_imei2) or p.imei2 in (v_imei, v_imei2))
  ) then
    raise exception 'imei_in_stock: %', v_imei using errcode = '23505';
  end if;

  -- الزبون البائع (اختياري)
  if p_customer is not null and jsonb_typeof(p_customer) = 'object' then
    if nullif(p_customer ->> 'id', '') is not null then
      select c.id into v_customer from public.customers c
       where c.id = (p_customer ->> 'id')::uuid and c.shop_id = v_staff.shop_id;
      if v_customer is null then
        raise exception 'not_found' using errcode = 'P0002';
      end if;
    elsif nullif(btrim(coalesce(p_customer ->> 'name', '')), '') is not null
       or nullif(btrim(coalesce(p_customer ->> 'phone', '')), '') is not null then
      insert into public.customers (shop_id, name, phone)
      values (v_staff.shop_id, nullif(btrim(coalesce(p_customer ->> 'name', '')), ''),
              nullif(btrim(coalesce(p_customer ->> 'phone', '')), ''))
      returning id into v_customer;
    end if;
  end if;

  insert into public.phones (shop_id, model_id, imei, imei2, color, condition, condition_note, source, cost, status, added_by)
  values (v_staff.shop_id, p_model_id, v_imei, v_imei2, nullif(btrim(coalesce(p_color, '')), ''), 'used',
          nullif(btrim(coalesce(p_condition_note, '')), ''), 'customer_purchase', p_price, 'in_stock', v_staff.id)
  returning id into v_phone_id;

  insert into public.stock_movements (shop_id, kind, phone_id, quantity, staff_id, note)
  values (v_staff.shop_id, 'customer_purchase', v_phone_id, 1, v_staff.id, nullif(btrim(coalesce(p_note, '')), ''));

  insert into public.transactions (shop_id, client_id, type, direction, amount, payment_method_id, customer_id, reference_no, note, staff_id, phone_id)
  values (v_staff.shop_id, p_client_id, 'used_phone_purchase', 'out', p_price, p_method_id, v_customer,
          nullif(btrim(coalesce(p_reference_no, '')), ''), nullif(btrim(coalesce(p_note, '')), ''), v_staff.id, v_phone_id);

  return jsonb_build_object('phone_id', v_phone_id, 'duplicate', false);
end;
$$;


-- تكلفة القطع المُرجَعة تظهر فقط لمن يحق له (القسم 5)، مثل باقي أعمدة التكلفة.
create view public.sale_return_items_v with (security_barrier = true) as
select
  ri.id, ri.shop_id, ri.return_id, ri.sale_item_id, ri.quantity, ri.amount,
  case when perm.see_cost then ri.cost end as cost,
  ri.tax_added_to_cost
from public.sale_return_items ri
cross join lateral (select app.can(auth.uid(), 'view_cost') as see_cost) perm
where ri.shop_id = app.current_shop_id();
revoke all on public.sale_return_items_v from public, anon, authenticated;
grant select on public.sale_return_items_v to authenticated;

-- ============================================================
-- 8) الصلاحيات
-- ============================================================

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.record_debt_payment(uuid, uuid, integer, uuid, text, text)',
    'public.customer_deposit(uuid, uuid, integer, uuid, text, text)',
    'public.customer_withdrawal(uuid, uuid, integer, uuid, text, text)',
    'public.process_return(uuid, uuid, jsonb, uuid, text)',
    'public.void_sale(uuid, text)',
    'public.void_transaction(uuid, text)',
    'public.void_return(uuid, text)',
    'public.debts_overview()',
    'public.customer_account(uuid)',
    'public.sale_details(uuid)',
    'public.customer_credit(uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end;
$$;

commit;
