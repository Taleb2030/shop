-- ملف مُولَّد تلقائياً بـ scripts/bundle-migrations.mjs — لا تعدّله يدوياً.
-- الملفات: 20261127000021_money.sql … 20261127000021_money.sql (1)
-- طريقة الاستعمال: انسخ الملف كاملاً والصقه في Supabase ← SQL Editor ← Run.
-- كله في transaction واحدة: إن ظهر خطأ لا يُطبَّق أي شيء.

begin;

-- ============================================================
-- 20261127000021_money.sql
-- ============================================================
-- المرحلة 7 — المال: المصروفات، والخدمات، والسلفة، وحركات المالك، ودفع ثمن البضاعة، والأرصدة، والمطابقة.
-- المرجع: القسم 2.10، 2.13، 2.14، 4، و11.10.
-- يُلصق بعد المرحلة 6 وملفات التكلفة (يستبدل void_transaction من المرحلة 6).

-- ============================================================
-- 1) إضافات على الجداول
-- ============================================================

-- السلفة: الدين يعرف حركة المال التي أنشأته (لإلغائها).
alter table public.debts add column source_transaction_id uuid;
alter table public.debts add constraint debts_source_tx_fk
  foreign key (source_transaction_id, shop_id) references public.transactions (id, shop_id);

-- المطابقة: الصف يعرف حركة الفرق، ومعرّف العملية من الجهاز.
alter table public.reconciliations add column transaction_id uuid;
alter table public.reconciliations add column client_id uuid;
alter table public.reconciliations add constraint reconciliations_tx_fk
  foreign key (transaction_id, shop_id) references public.transactions (id, shop_id);
create index reconciliations_client_idx on public.reconciliations (client_id) where client_id is not null;

-- سلف البائعين: المالك يرى الكل، والبائع يرى سلفته هو فقط (قرار صاحب المشروع، 11.10).
drop policy debts_select on public.debts;
create policy debts_select on public.debts
  for select to authenticated
  using (
    shop_id = (select app.current_shop_id())
    and (
      staff_debtor_id is null
      or staff_debtor_id = (select auth.uid())
      or app.can((select auth.uid()), 'view_reports')
    )
  );

-- ============================================================
-- 2) الأرصدة (القسم 2.13)
-- ============================================================

-- الرصيد المتوقع لطريقة مالية = رصيد البداية + ما دخل − ما خرج (الحركات غير الملغاة).
create function app.method_balance(p_method_id uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select (pm.opening_balance + coalesce((
           select sum(case when t.direction = 'in' then t.amount else -t.amount end)
             from public.transactions t
            where t.payment_method_id = pm.id and t.voided_at is null
         ), 0))::integer
    from public.payment_methods pm
   where pm.id = p_method_id and pm.kind in ('cash', 'app');
$$;
revoke all on function app.method_balance(uuid) from public;
grant execute on function app.method_balance(uuid) to authenticated, service_role;

-- الأرصدة لكل الطرق المالية (للمالك فقط).
create function public.balances() returns table (
  payment_method_id uuid, code text, name text, kind public.payment_method_kind, is_enabled boolean,
  opening_balance integer, total_in integer, total_out integer, expected integer, last_reconciled_at timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_shop uuid := app.current_shop_id();
begin
  if v_shop is null or not app.can(auth.uid(), 'view_reports') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query
    select pm.id, pm.code, pm.name, pm.kind, pm.is_enabled, pm.opening_balance,
           coalesce(sum(t.amount) filter (where t.direction = 'in'), 0)::integer,
           coalesce(sum(t.amount) filter (where t.direction = 'out'), 0)::integer,
           (pm.opening_balance
             + coalesce(sum(t.amount) filter (where t.direction = 'in'), 0)
             - coalesce(sum(t.amount) filter (where t.direction = 'out'), 0))::integer,
           (select max(r.created_at) from public.reconciliations r where r.payment_method_id = pm.id)
      from public.payment_methods pm
      left join public.transactions t on t.payment_method_id = pm.id and t.voided_at is null
     where pm.shop_id = v_shop and pm.kind in ('cash', 'app')
     group by pm.id
     order by pm.sort_order;
end;
$$;

-- ملخص اليوم للمالك (الشاشة 4): المبيعات، والمرتجعات، والمصروفات، والخدمات، والسداد. الأرباح في المرحلة 8.
create function public.today_summary() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_shop uuid := app.current_shop_id();
begin
  if v_shop is null or not app.can(auth.uid(), 'view_reports') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'sales_count', (select count(*) from public.sales s
                     where s.shop_id = v_shop and s.status <> 'voided' and s.sold_at::date = current_date),
    'sales_total', (select coalesce(sum(s.total), 0) from public.sales s
                     where s.shop_id = v_shop and s.status <> 'voided' and s.sold_at::date = current_date),
    'returns_total', (select coalesce(sum(r.return_value), 0) from public.sale_returns r
                       where r.shop_id = v_shop and r.voided_at is null and r.created_at::date = current_date),
    'expenses_total', (select coalesce(sum(t.amount), 0) from public.transactions t
                        where t.shop_id = v_shop and t.type = 'expense' and t.voided_at is null and t.created_at::date = current_date),
    'services_total', (select coalesce(sum(t.amount), 0) from public.transactions t
                        where t.shop_id = v_shop and t.type = 'service' and t.voided_at is null and t.created_at::date = current_date),
    'services_cost', (select coalesce(sum(t.amount), 0) from public.transactions t
                       where t.shop_id = v_shop and t.type = 'service_cost' and t.voided_at is null and t.created_at::date = current_date),
    'debt_payments_total', (select coalesce(sum(t.amount), 0) from public.transactions t
                             where t.shop_id = v_shop and t.type = 'debt_payment' and t.voided_at is null and t.created_at::date = current_date)
  );
end;
$$;

-- ============================================================
-- 3) أدوات
-- ============================================================

create function app.money_method(p_shop_id uuid, p_method_id uuid) returns public.payment_methods
language plpgsql stable security definer set search_path = '' as $$
declare
  v_method public.payment_methods%rowtype;
begin
  select * into v_method from public.payment_methods pm
   where pm.id = p_method_id and pm.shop_id = p_shop_id and pm.is_enabled and pm.kind in ('cash', 'app');
  if not found then
    raise exception 'invalid_payment_method' using errcode = '22023';
  end if;
  return v_method;
end;
$$;
revoke all on function app.money_method(uuid, uuid) from public;
grant execute on function app.money_method(uuid, uuid) to authenticated, service_role;

-- معرّف عملية من الجهاز (منع التكرار): هل سُجّلت من قبل؟
create function app.client_seen(p_client_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.transactions t where t.client_id = p_client_id)
      or exists (select 1 from public.reconciliations r where r.client_id = p_client_id);
$$;
revoke all on function app.client_seen(uuid) from public;
grant execute on function app.client_seen(uuid) to authenticated, service_role;

-- يوزّع مبلغاً على سلف بائع مفتوحة من الأقدم أولاً، ويحفظ التوزيع (القسم 2.10).
create function app.allocate_staff_loans(p_shop_id uuid, p_staff_id uuid, p_transaction_id uuid, p_amount integer)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_debt record;
  v_left integer := p_amount;
  v_take integer;
begin
  for v_debt in
    select d.id, d.remaining from public.debts d
     where d.shop_id = p_shop_id and d.staff_debtor_id = p_staff_id and d.kind = 'loan' and d.status = 'open'
     order by d.created_at, d.id
     for update
  loop
    exit when v_left = 0;
    v_take := least(v_left, v_debt.remaining);
    insert into public.debt_allocations (shop_id, transaction_id, debt_id, amount)
    values (p_shop_id, p_transaction_id, v_debt.id, v_take);
    update public.debts
       set remaining = remaining - v_take,
           status = case when remaining - v_take = 0 then 'paid'::public.debt_status else status end
     where id = v_debt.id;
    v_left := v_left - v_take;
  end loop;
  if v_left > 0 then
    raise exception 'loan_offset_exceeds' using errcode = '22023';
  end if;
end;
$$;
revoke all on function app.allocate_staff_loans(uuid, uuid, uuid, integer) from public;

-- مجموع السلف المفتوحة لبائع.
create function app.staff_loans_open(p_staff_id uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(d.remaining), 0)::integer from public.debts d
   where d.staff_debtor_id = p_staff_id and d.kind = 'loan' and d.status = 'open';
$$;
revoke all on function app.staff_loans_open(uuid) from public;
grant execute on function app.staff_loans_open(uuid) to authenticated, service_role;

-- ============================================================
-- 4) المصروفات (القسم 2.13 و2.10)
-- ============================================================

-- مصروف بتصنيف، ودفع يُقسَّم على سطر أو أكثر (11.10). «خصم من السلفة» ليس مالاً: لا يُنقص رصيداً،
-- بل يسدّد سلفة البائع المعني من الأقدم، ولا يتجاوز سلفته المتبقية (السيناريو 14).
-- p_payments: [{ "method_id": uuid, "amount": int, "reference_no": text|null }]
-- p_staff_subject: البائع المعني (اختياري لأي تصنيف، 11.10).
create function public.record_expense(
  p_client_id     uuid,
  p_category_id   uuid,
  p_payments      jsonb,
  p_staff_subject uuid,
  p_note          text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_staff   public.staff%rowtype;
  v_pay     jsonb;
  v_method  public.payment_methods%rowtype;
  v_amount  integer;
  v_total   bigint := 0;
  v_offset  integer := 0;
  v_seen    uuid[] := '{}';
  v_main    uuid;
  v_tx      uuid;
begin
  v_staff := app.require('record_expense');
  perform app.require_started(v_staff.shop_id);
  if p_client_id is null then
    raise exception 'invalid_request' using errcode = '22023';
  end if;
  if app.client_seen(p_client_id) then
    return jsonb_build_object('duplicate', true);
  end if;
  if not exists (select 1 from public.expense_categories c
                  where c.id = p_category_id and c.shop_id = v_staff.shop_id and c.is_enabled) then
    raise exception 'invalid_category' using errcode = '22023';
  end if;
  if p_staff_subject is not null and not exists (
    select 1 from public.staff s where s.id = p_staff_subject and s.shop_id = v_staff.shop_id
  ) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if p_payments is null or jsonb_typeof(p_payments) <> 'array' or jsonb_array_length(p_payments) = 0 then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;

  -- التحقق
  for v_pay in select * from jsonb_array_elements(p_payments) loop
    select * into v_method from public.payment_methods pm
     where pm.id = (v_pay ->> 'method_id')::uuid and pm.shop_id = v_staff.shop_id and pm.is_enabled
       and pm.kind in ('cash', 'app', 'loan_offset');
    if not found then
      raise exception 'invalid_payment_method' using errcode = '22023';
    end if;
    if v_method.id = any (v_seen) then
      raise exception 'duplicate_payment_method' using errcode = '22023';
    end if;
    v_seen := v_seen || v_method.id;
    if coalesce(v_pay ->> 'amount', '') !~ '^[0-9]+$' or (v_pay ->> 'amount')::integer <= 0 then
      raise exception 'invalid_amount' using errcode = '22023';
    end if;
    v_amount := (v_pay ->> 'amount')::integer;
    v_total := v_total + v_amount;
    if v_method.kind = 'loan_offset' then
      v_offset := v_amount;
    end if;
  end loop;

  -- «خصم من السلفة»: فقط لبائع عليه سلفة مفتوحة، ولا يتجاوزها (القسم 2.10)
  if v_offset > 0 then
    if p_staff_subject is null then
      raise exception 'loan_offset_needs_staff' using errcode = '22023';
    end if;
    if not (app.can(v_staff.id, 'view_reports') or p_staff_subject = v_staff.id) then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    if app.staff_loans_open(p_staff_subject) < v_offset then
      raise exception 'loan_offset_exceeds' using errcode = '22023';
    end if;
  end if;

  -- التسجيل: السطر الأول هو الأساس، والباقي مرتبط به (related_transaction_id)
  for v_pay in select * from jsonb_array_elements(p_payments) loop
    select * into v_method from public.payment_methods pm where pm.id = (v_pay ->> 'method_id')::uuid;
    insert into public.transactions (shop_id, client_id, type, direction, amount, payment_method_id, expense_category_id,
                                     staff_id_subject, related_transaction_id, reference_no, note, staff_id)
    values (v_staff.shop_id, case when v_main is null then p_client_id end, 'expense', 'out',
            (v_pay ->> 'amount')::integer, v_method.id, p_category_id, p_staff_subject, v_main,
            nullif(btrim(coalesce(v_pay ->> 'reference_no', '')), ''), nullif(btrim(coalesce(p_note, '')), ''), v_staff.id)
    returning id into v_tx;
    if v_main is null then
      v_main := v_tx;
    end if;
    if v_method.kind = 'loan_offset' then
      perform app.allocate_staff_loans(v_staff.shop_id, p_staff_subject, v_tx, (v_pay ->> 'amount')::integer);
    end if;
  end loop;

  return jsonb_build_object('duplicate', false, 'transaction_id', v_main, 'total', v_total, 'loan_offset', v_offset);
end;
$$;

-- ============================================================
-- 5) الخدمات (القسم 2.13)
-- ============================================================

-- مبلغ داخل + طريقة + ملاحظة، وتكلفة اختيارية مع طريقتها. ربح الخدمة = المبلغ − تكلفتها.
-- التكلفة لا تُسجَّل مصروفاً (السيناريو 15).
create function public.record_service(
  p_client_id      uuid,
  p_amount         integer,
  p_method_id      uuid,
  p_reference_no   text,
  p_note           text,
  p_cost           integer,
  p_cost_method_id uuid
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_staff   public.staff%rowtype;
  v_method  public.payment_methods%rowtype;
  v_service uuid;
begin
  v_staff := app.require('record_service');
  perform app.require_started(v_staff.shop_id);
  if p_client_id is null then
    raise exception 'invalid_request' using errcode = '22023';
  end if;
  if app.client_seen(p_client_id) then
    return jsonb_build_object('duplicate', true);
  end if;
  if p_amount is null or p_amount <= 0 or (p_cost is not null and p_cost < 0) then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;
  v_method := app.money_method(v_staff.shop_id, p_method_id);

  insert into public.transactions (shop_id, client_id, type, direction, amount, payment_method_id, reference_no, note, staff_id)
  values (v_staff.shop_id, p_client_id, 'service', 'in', p_amount, v_method.id,
          nullif(btrim(coalesce(p_reference_no, '')), ''), nullif(btrim(coalesce(p_note, '')), ''), v_staff.id)
  returning id into v_service;

  if coalesce(p_cost, 0) > 0 then
    v_method := app.money_method(v_staff.shop_id, p_cost_method_id);
    insert into public.transactions (shop_id, type, direction, amount, payment_method_id, related_transaction_id, note, staff_id)
    values (v_staff.shop_id, 'service_cost', 'out', p_cost, v_method.id, v_service,
            nullif(btrim(coalesce(p_note, '')), ''), v_staff.id);
  end if;

  return jsonb_build_object('duplicate', false, 'transaction_id', v_service, 'profit', p_amount - coalesce(p_cost, 0));
end;
$$;

-- ============================================================
-- 6) السلفة النقدية (القسم 2.10)
-- ============================================================

-- مال يخرج ديناً لشخص (زبون) أو لبائع. ليست مصروفاً، ولا تُنقص الربح، وتُنقص رصيد الطريقة.
-- تظهر في الديون بعلامة «سلفة»، وتُسدَّد مثل أي دين. المالك فقط.
-- p_customer: { "id": uuid } أو { "name": text, "phone": text } (الاسم إجباري)
create function public.record_loan(
  p_client_id    uuid,
  p_amount       integer,
  p_method_id    uuid,
  p_customer     jsonb,
  p_staff_debtor uuid,
  p_due_date     date,
  p_note         text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_staff    public.staff%rowtype;
  v_method   public.payment_methods%rowtype;
  v_customer uuid;
  v_name     text;
  v_tx       uuid;
  v_debt     uuid;
begin
  v_staff := app.require('record_loan');
  perform app.require_started(v_staff.shop_id);
  if p_client_id is null then
    raise exception 'invalid_request' using errcode = '22023';
  end if;
  if app.client_seen(p_client_id) then
    return jsonb_build_object('duplicate', true);
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;
  v_method := app.money_method(v_staff.shop_id, p_method_id);

  if p_staff_debtor is not null then
    if p_customer is not null then
      raise exception 'invalid_request' using errcode = '22023';
    end if;
    -- المالك نفسه: «سحب المالك» لا سلفة (القسم 2.10)
    if not exists (select 1 from public.staff s
                    where s.id = p_staff_debtor and s.shop_id = v_staff.shop_id and s.role = 'employee') then
      raise exception 'invalid_loan_debtor' using errcode = '22023';
    end if;
  else
    if p_customer is null or jsonb_typeof(p_customer) <> 'object' then
      raise exception 'customer_name_required' using errcode = '22023';
    end if;
    if nullif(p_customer ->> 'id', '') is not null then
      select c.id, nullif(btrim(coalesce(c.name, '')), '') into v_customer, v_name
        from public.customers c where c.id = (p_customer ->> 'id')::uuid and c.shop_id = v_staff.shop_id;
      if v_customer is null then
        raise exception 'not_found' using errcode = 'P0002';
      end if;
    else
      v_name := nullif(btrim(coalesce(p_customer ->> 'name', '')), '');
      if v_name is not null then
        insert into public.customers (shop_id, name, phone)
        values (v_staff.shop_id, v_name, nullif(btrim(coalesce(p_customer ->> 'phone', '')), ''))
        returning id into v_customer;
      end if;
    end if;
    if v_name is null then
      raise exception 'customer_name_required' using errcode = '22023';
    end if;
  end if;

  insert into public.transactions (shop_id, client_id, type, direction, amount, payment_method_id, customer_id,
                                   staff_id_subject, note, staff_id)
  values (v_staff.shop_id, p_client_id, 'loan', 'out', p_amount, v_method.id, v_customer, p_staff_debtor,
          nullif(btrim(coalesce(p_note, '')), ''), v_staff.id)
  returning id into v_tx;

  insert into public.debts (shop_id, kind, customer_id, staff_debtor_id, amount, remaining, due_date, status, note,
                            created_by, source_transaction_id)
  values (v_staff.shop_id, 'loan', v_customer, p_staff_debtor, p_amount, p_amount, p_due_date, 'open',
          nullif(btrim(coalesce(p_note, '')), ''), v_staff.id, v_tx)
  returning id into v_debt;

  return jsonb_build_object('duplicate', false, 'transaction_id', v_tx, 'debt_id', v_debt);
end;
$$;

-- سداد سلفة بائع مالاً (من الأقدم، وبطريقة دفع). سلف الزبائن تُسدَّد بـ record_debt_payment.
create function public.record_staff_loan_payment(
  p_client_id uuid, p_staff_id uuid, p_amount integer, p_method_id uuid, p_reference_no text, p_note text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_staff  public.staff%rowtype;
  v_method public.payment_methods%rowtype;
  v_tx     uuid;
begin
  v_staff := app.require('record_debt_payment');
  perform app.require_started(v_staff.shop_id);
  if p_client_id is null then
    raise exception 'invalid_request' using errcode = '22023';
  end if;
  if app.client_seen(p_client_id) then
    return jsonb_build_object('duplicate', true);
  end if;
  -- سلف البائعين يراها المالك، والبائع سلفته هو فقط (11.10)
  if not (app.can(v_staff.id, 'view_reports') or p_staff_id = v_staff.id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;
  if not exists (select 1 from public.staff s where s.id = p_staff_id and s.shop_id = v_staff.shop_id) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if app.staff_loans_open(p_staff_id) < p_amount then
    raise exception 'amount_exceeds_debt' using errcode = '22023';
  end if;
  v_method := app.money_method(v_staff.shop_id, p_method_id);

  insert into public.transactions (shop_id, client_id, type, direction, amount, payment_method_id, staff_id_subject,
                                   reference_no, note, staff_id)
  values (v_staff.shop_id, p_client_id, 'debt_payment', 'in', p_amount, v_method.id, p_staff_id,
          nullif(btrim(coalesce(p_reference_no, '')), ''), nullif(btrim(coalesce(p_note, '')), ''), v_staff.id)
  returning id into v_tx;
  perform app.allocate_staff_loans(v_staff.shop_id, p_staff_id, v_tx, p_amount);
  return jsonb_build_object('duplicate', false, 'transaction_id', v_tx);
end;
$$;

-- سلف البائعين (المالك: الكل؛ البائع: سلفته هو فقط).
create function public.staff_loans() returns table (
  staff_id uuid, display_name text, open_total integer, loans jsonb
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_shop  uuid := app.current_shop_id();
  v_me    uuid := app.current_staff_id();
  v_owner boolean := app.can(v_me, 'view_reports');
begin
  if v_shop is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  return query
    select s.id, s.display_name,
           coalesce(sum(d.remaining) filter (where d.status = 'open'), 0)::integer,
           coalesce(jsonb_agg(jsonb_build_object(
             'id', d.id, 'amount', d.amount, 'remaining', d.remaining, 'status', d.status,
             'due_date', d.due_date, 'created_at', d.created_at, 'note', d.note
           ) order by d.created_at) filter (where d.status <> 'cancelled'), '[]'::jsonb)
      from public.staff s
      join public.debts d on d.staff_debtor_id = s.id and d.kind = 'loan'
     where s.shop_id = v_shop and (v_owner or s.id = v_me)
     group by s.id
    having coalesce(sum(d.remaining) filter (where d.status = 'open'), 0) > 0 or v_owner
     order by s.display_name;
end;
$$;

-- ============================================================
-- 7) حركات المالك ودفع ثمن البضاعة (القسم 2.13 و2.2)
-- ============================================================

-- تحويل بين الطرق / سحب المالك / إيداع المالك (ومنه مال الدعم الخارجي، 11.5). لا تؤثر على الأرباح. المالك فقط.
create function public.owner_money_move(
  p_client_id   uuid,
  p_kind        text,
  p_amount      integer,
  p_from_method uuid,
  p_to_method   uuid,
  p_note        text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_staff public.staff%rowtype;
  v_from  public.payment_methods%rowtype;
  v_to    public.payment_methods%rowtype;
  v_group uuid := gen_random_uuid();
  v_tx    uuid;
  v_note  text := nullif(btrim(coalesce(p_note, '')), '');
begin
  v_staff := app.require('owner_money_move');
  perform app.require_started(v_staff.shop_id);
  if p_client_id is null then
    raise exception 'invalid_request' using errcode = '22023';
  end if;
  if app.client_seen(p_client_id) then
    return jsonb_build_object('duplicate', true);
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;

  if p_kind = 'transfer' then
    v_from := app.money_method(v_staff.shop_id, p_from_method);
    v_to := app.money_method(v_staff.shop_id, p_to_method);
    if v_from.id = v_to.id then
      raise exception 'same_method' using errcode = '22023';
    end if;
    insert into public.transactions (shop_id, client_id, type, direction, amount, payment_method_id, transfer_group_id, note, staff_id)
    values (v_staff.shop_id, p_client_id, 'transfer', 'out', p_amount, v_from.id, v_group, v_note, v_staff.id)
    returning id into v_tx;
    insert into public.transactions (shop_id, type, direction, amount, payment_method_id, transfer_group_id, note, staff_id)
    values (v_staff.shop_id, 'transfer', 'in', p_amount, v_to.id, v_group, v_note, v_staff.id);
  elsif p_kind = 'withdrawal' then
    v_from := app.money_method(v_staff.shop_id, p_from_method);
    insert into public.transactions (shop_id, client_id, type, direction, amount, payment_method_id, note, staff_id)
    values (v_staff.shop_id, p_client_id, 'owner_withdrawal', 'out', p_amount, v_from.id, v_note, v_staff.id)
    returning id into v_tx;
  elsif p_kind = 'deposit' then
    v_to := app.money_method(v_staff.shop_id, p_to_method);
    insert into public.transactions (shop_id, client_id, type, direction, amount, payment_method_id, note, staff_id)
    values (v_staff.shop_id, p_client_id, 'owner_deposit', 'in', p_amount, v_to.id, v_note, v_staff.id)
    returning id into v_tx;
  else
    raise exception 'invalid_request' using errcode = '22023';
  end if;

  return jsonb_build_object('duplicate', false, 'transaction_id', v_tx);
end;
$$;

-- دفع ثمن البضاعة للمورد يوم حدوثه (القسم 2.13). ليس مصروفاً. المالك فقط.
create function public.record_stock_purchase(
  p_client_id uuid, p_amount integer, p_method_id uuid, p_reference_no text, p_note text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_staff  public.staff%rowtype;
  v_method public.payment_methods%rowtype;
  v_tx     uuid;
begin
  v_staff := app.require('stock_purchase');
  perform app.require_started(v_staff.shop_id);
  if p_client_id is null then
    raise exception 'invalid_request' using errcode = '22023';
  end if;
  if app.client_seen(p_client_id) then
    return jsonb_build_object('duplicate', true);
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;
  v_method := app.money_method(v_staff.shop_id, p_method_id);
  insert into public.transactions (shop_id, client_id, type, direction, amount, payment_method_id, reference_no, note, staff_id)
  values (v_staff.shop_id, p_client_id, 'stock_purchase', 'out', p_amount, v_method.id,
          nullif(btrim(coalesce(p_reference_no, '')), ''), nullif(btrim(coalesce(p_note, '')), ''), v_staff.id)
  returning id into v_tx;
  return jsonb_build_object('duplicate', false, 'transaction_id', v_tx);
end;
$$;

-- ============================================================
-- 8) المطابقة (القسم 2.13)
-- ============================================================

-- يكتب المالك الرصيد الفعلي لطريقة أو أكثر. يظهر الفرق، ويُصحَّح الرصيد إلى الفعلي بحركة «مطابقة»
-- (زيادة = داخل، عجز = خارج)، ويُسجَّل الفرق مع التاريخ والاسم (السيناريو 16).
-- p_items: [{ "method_id": uuid, "actual": int }]
create function public.reconcile(p_client_id uuid, p_items jsonb, p_note text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_staff    public.staff%rowtype;
  v_item     jsonb;
  v_method   public.payment_methods%rowtype;
  v_expected integer;
  v_actual   integer;
  v_diff     integer;
  v_tx       uuid;
  v_result   jsonb := '[]'::jsonb;
  v_first    boolean := true;
begin
  v_staff := app.require('reconcile');
  perform app.require_started(v_staff.shop_id);
  if p_client_id is null then
    raise exception 'invalid_request' using errcode = '22023';
  end if;
  if app.client_seen(p_client_id) then
    return jsonb_build_object('duplicate', true);
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'invalid_request' using errcode = '22023';
  end if;

  for v_item in select * from jsonb_array_elements(p_items) loop
    select * into v_method from public.payment_methods pm
     where pm.id = (v_item ->> 'method_id')::uuid and pm.shop_id = v_staff.shop_id and pm.kind in ('cash', 'app');
    if not found then
      raise exception 'invalid_payment_method' using errcode = '22023';
    end if;
    if coalesce(v_item ->> 'actual', '') !~ '^-?[0-9]+$' then
      raise exception 'invalid_amount' using errcode = '22023';
    end if;
    v_actual := (v_item ->> 'actual')::integer;
    v_expected := app.method_balance(v_method.id);
    v_diff := v_actual - v_expected;

    v_tx := null;
    if v_diff <> 0 then
      insert into public.transactions (shop_id, client_id, type, direction, amount, payment_method_id, note, staff_id)
      values (v_staff.shop_id, case when v_first then p_client_id end, 'reconciliation',
              case when v_diff > 0 then 'in' else 'out' end::public.money_direction, abs(v_diff), v_method.id,
              nullif(btrim(coalesce(p_note, '')), ''), v_staff.id)
      returning id into v_tx;
      v_first := false;
    end if;

    insert into public.reconciliations (shop_id, payment_method_id, expected, actual, difference, note, staff_id, transaction_id, client_id)
    values (v_staff.shop_id, v_method.id, v_expected, v_actual, v_diff, nullif(btrim(coalesce(p_note, '')), ''),
            v_staff.id, v_tx, p_client_id);

    v_result := v_result || jsonb_build_object('method_id', v_method.id, 'expected', v_expected, 'actual', v_actual, 'difference', v_diff);
  end loop;

  return jsonb_build_object('duplicate', false, 'items', v_result);
end;
$$;

-- ============================================================
-- 9) الإلغاء: كل حركات المال (يستبدل دالة المرحلة 6)
-- ============================================================

-- البائع: عملياته هو فقط خلال 15 دقيقة. المالك: أي عملية في أي وقت. السبب إجباري (القسم 2.12).
-- حركات البيعة تُلغى مع البيعة (void_sale)، ورد الإرجاع مع الإرجاع (void_return)،
-- وتكلفة الهاتف الإضافية بـ void_phone_cost.
create or replace function public.void_transaction(p_transaction_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_tx     public.transactions%rowtype;
  v_staff  public.staff%rowtype;
  v_main   uuid;
  v_row    public.transactions%rowtype;
  v_alloc  record;
  v_phone  public.phones%rowtype;
  v_debt   public.debts%rowtype;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  select * into v_tx from public.transactions t
   where t.id = p_transaction_id and t.shop_id = app.current_shop_id() for update;
  if not found or v_tx.voided_at is not null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if v_tx.type not in ('debt_payment', 'customer_deposit', 'customer_withdrawal', 'used_phone_purchase',
                       'expense', 'service', 'service_cost', 'loan', 'transfer', 'owner_withdrawal',
                       'owner_deposit', 'stock_purchase', 'reconciliation') then
    raise exception 'void_not_supported' using errcode = '22023';
  end if;
  v_staff := app.require_void(v_tx.staff_id, v_tx.created_at, p_reason);

  -- الحركات التي تُلغى معاً
  v_main := case
    when v_tx.type in ('expense', 'service_cost') then coalesce(v_tx.related_transaction_id, v_tx.id)
    else v_tx.id
  end;

  for v_row in
    select * from public.transactions t
     where t.voided_at is null and t.shop_id = v_tx.shop_id
       and (
         t.id = v_main
         or (v_tx.type in ('expense', 'service', 'service_cost') and t.related_transaction_id = v_main)
         or (v_tx.type = 'debt_payment' and t.related_transaction_id = v_main)                      -- الإيداع الزائد
         or (v_tx.type = 'transfer' and t.transfer_group_id = v_tx.transfer_group_id)              -- طرفا التحويل
       )
     for update
  loop
    update public.transactions set voided_at = now(), voided_by = v_staff.id, void_reason = v_reason where id = v_row.id;
    -- ما سُدّد بهذه الحركة يعود ديناً (سداد دين، أو «خصم من السلفة» في مصروف)
    for v_alloc in select a.debt_id, a.amount from public.debt_allocations a where a.transaction_id = v_row.id loop
      update public.debts set remaining = remaining + v_alloc.amount, status = 'open' where id = v_alloc.debt_id;
    end loop;
  end loop;

  if v_tx.type = 'used_phone_purchase' then
    select * into v_phone from public.phones p where p.id = v_tx.phone_id for update;
    if not found or v_phone.status <> 'in_stock' then
      raise exception 'phone_not_in_stock: %', coalesce(v_phone.imei, '') using errcode = 'P0001';
    end if;
    update public.phones set status = 'voided' where id = v_phone.id;
    insert into public.stock_movements (shop_id, kind, phone_id, quantity, staff_id, note)
    values (v_tx.shop_id, 'void', v_phone.id, -1, v_staff.id, v_reason);
  elsif v_tx.type = 'loan' then
    -- السلفة لا تُلغى إن سُدّد منها شيء (11.10)
    select * into v_debt from public.debts d where d.source_transaction_id = v_tx.id for update;
    if found then
      if exists (select 1 from public.debt_allocations a join public.transactions t on t.id = a.transaction_id
                  where a.debt_id = v_debt.id and t.voided_at is null) then
        raise exception 'loan_has_payments' using errcode = '22023';
      end if;
      update public.debts set remaining = 0, status = 'cancelled' where id = v_debt.id;
    end if;
  end if;

  -- رصيد الزبون لا يصير سالباً
  if v_tx.customer_id is not null and app.customer_credit_balance(v_tx.customer_id) < 0 then
    raise exception 'credit_already_used' using errcode = '22023';
  end if;
end;
$$;

-- ============================================================
-- 10) سجل المال
-- ============================================================

-- حركات المال بين تاريخين (المالك: الكل؛ البائع: حركاته هو، القسم 11.1).
create function public.money_log(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_shop  uuid := app.current_shop_id();
  v_me    uuid := app.current_staff_id();
  v_owner boolean := app.can(v_me, 'view_reports');
begin
  if v_shop is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', t.id, 'type', t.type, 'direction', t.direction, 'amount', t.amount,
             'method_code', pm.code, 'method_name', pm.name, 'method_kind', pm.kind,
             'category_code', ec.code, 'category_name', ec.name,
             'staff_id', t.staff_id, 'staff_name', st.display_name,
             'subject_name', subj.display_name, 'customer_name', coalesce(c.name, c.phone),
             'sale_id', t.sale_id, 'receipt_no', s.receipt_no,
             'related_transaction_id', t.related_transaction_id, 'transfer_group_id', t.transfer_group_id,
             'reference_no', t.reference_no, 'note', t.note, 'created_at', t.created_at,
             'voided_at', t.voided_at, 'void_reason', t.void_reason
           ) order by t.created_at desc, t.id)
      from public.transactions t
      join public.payment_methods pm on pm.id = t.payment_method_id
      join public.staff st on st.id = t.staff_id
      left join public.staff subj on subj.id = t.staff_id_subject
      left join public.expense_categories ec on ec.id = t.expense_category_id
      left join public.customers c on c.id = t.customer_id
      left join public.sales s on s.id = t.sale_id
     where t.shop_id = v_shop
       and t.created_at >= p_from::timestamptz
       and t.created_at < (p_to + 1)::timestamptz
       and (v_owner or t.staff_id = v_me)
  ), '[]'::jsonb);
end;
$$;

-- رصيد سلفة بائع واحد (لخيار «خصم من السلفة» في المصروف). المالك، أو البائع لنفسه.
create function public.staff_loan_balance(p_staff_id uuid) returns integer
language plpgsql stable security definer set search_path = '' as $$
declare
  v_me uuid := app.current_staff_id();
begin
  if not exists (select 1 from public.staff s where s.id = p_staff_id and s.shop_id = app.current_shop_id()) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if not (app.can(v_me, 'view_reports') or p_staff_id = v_me) then
    return null;
  end if;
  return app.staff_loans_open(p_staff_id);
end;
$$;

-- ============================================================
-- 11) الصلاحيات
-- ============================================================

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.balances()',
    'public.today_summary()',
    'public.record_expense(uuid, uuid, jsonb, uuid, text)',
    'public.record_service(uuid, integer, uuid, text, text, integer, uuid)',
    'public.record_loan(uuid, integer, uuid, jsonb, uuid, date, text)',
    'public.record_staff_loan_payment(uuid, uuid, integer, uuid, text, text)',
    'public.staff_loans()',
    'public.owner_money_move(uuid, text, integer, uuid, uuid, text)',
    'public.record_stock_purchase(uuid, integer, uuid, text, text)',
    'public.reconcile(uuid, jsonb, text)',
    'public.money_log(date, date)',
    'public.staff_loan_balance(uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end;
$$;

commit;
