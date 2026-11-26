-- ملف مُولَّد تلقائياً بـ scripts/bundle-migrations.mjs — لا تعدّله يدوياً.
-- الملفات: 20261126000001_enums.sql … 20261126000011_shop_defaults.sql (11)
-- طريقة الاستعمال: انسخ الملف كاملاً والصقه في Supabase ← SQL Editor ← Run.
-- كله في transaction واحدة: إن ظهر خطأ لا يُطبَّق أي شيء.

begin;

-- ============================================================
-- 20261126000001_enums.sql
-- ============================================================
-- المرحلة 1 — الأساس: الأنواع (enums) ومخطط الدوال الداخلية.
-- المرجع: docs/phone-shops-build-kit.md القسم 3.

-- مخطط داخلي للدوال المساعدة (can، current_shop_id، ...).
-- لا يُعرض عبر API (Supabase يعرض public فقط)، لكن قواعد RLS تستدعي دواله.
create schema if not exists app;
revoke all on schema app from public;
grant usage on schema app to authenticated, service_role;

create type public.shop_status as enum ('trial', 'active', 'expired', 'suspended');
create type public.staff_role as enum ('owner', 'employee');

create type public.phone_condition as enum ('new', 'used');
create type public.phone_source as enum ('supplier', 'customer_purchase', 'trade_in', 'opening');
create type public.phone_status as enum ('in_stock', 'sold', 'lost');

create type public.stock_movement_kind as enum (
  'opening', 'receive', 'sale', 'return', 'count_adjust', 'trade_in', 'customer_purchase', 'void'
);

create type public.sale_status as enum ('completed', 'partially_returned', 'returned', 'voided');

create type public.debt_kind as enum ('sale', 'opening', 'loan');
create type public.debt_status as enum ('open', 'paid', 'cancelled');

-- debt / trade_in / loan_offset ليست مالاً (القسم 2.8 و2.10).
create type public.payment_method_kind as enum ('cash', 'app', 'debt', 'trade_in', 'loan_offset');

create type public.money_direction as enum ('in', 'out');

create type public.transaction_type as enum (
  'sale_payment',
  'debt_payment',
  'expense',
  'stock_purchase',
  'used_phone_purchase',
  'service',
  'service_cost',
  'loan',
  'refund',
  'phone_tax',
  'transfer',
  'owner_withdrawal',
  'owner_deposit',
  'reconciliation'
);

-- ============================================================
-- 20261126000002_shops_staff.sql
-- ============================================================
-- المرحلة 1 — المحل والمستخدمون. المرجع: القسم 3.1.

create table public.shops (
  id                    uuid primary key default gen_random_uuid(),
  name                  text not null check (length(btrim(name)) > 0),          -- الاسم العربي للعرض فقط
  login_code            text not null unique check (login_code ~ '^[a-z0-9]+$'), -- لاتيني صغير وأرقام فقط
  owner_name            text not null check (length(btrim(owner_name)) > 0),
  owner_phone           text not null,
  city                  text,
  status                public.shop_status not null default 'trial',
  trial_ends_at         timestamptz not null,
  paid_until            timestamptz,
  monthly_price         integer not null check (monthly_price >= 0),
  suspended_reason      text,
  started_at            timestamptz,                                               -- فارغ = وضع الإعداد
  debt_overdue_days     integer not null default 30 check (debt_overdue_days > 0),
  last_receipt_no       integer not null default 0 check (last_receipt_no >= 0),   -- عدّاد الوصولات
  active_device_id      text,
  active_device_at      timestamptz,
  deletion_requested_at timestamptz,
  created_at            timestamptz not null default now(),

  constraint shops_suspended_reason check (status <> 'suspended' or suspended_reason is not null)
);

comment on column public.shops.status is
  'للعرض. القفل الفعلي يُحسب من التواريخ في app.shop_effective_status() (القسم 11 من المرجع).';

create table public.staff (
  id                   uuid primary key references auth.users (id) on delete cascade,
  shop_id              uuid not null references public.shops (id) on delete cascade,
  display_name         text not null check (length(btrim(display_name)) > 0),
  role                 public.staff_role not null,
  can_see_cost         boolean not null default false,
  can_buy_used         boolean not null default false,
  is_active            boolean not null default true,  -- البائع لا يُحذف بل يُوقف
  must_change_password boolean not null default true,
  last_login_at        timestamptz,
  created_at           timestamptz not null default now(),

  -- لربط المراجع بنفس المحل (مفاتيح أجنبية مركّبة).
  constraint staff_id_shop_key unique (id, shop_id)
);

-- مالك واحد لكل محل.
create unique index staff_one_owner_per_shop on public.staff (shop_id) where role = 'owner';
create index staff_shop_idx on public.staff (shop_id);

-- ============================================================
-- 20261126000003_platform.sql
-- ============================================================
-- المرحلة 1 — جداول المنصة (Mauri-Alpha). المرجع: القسم 3.5.

create table public.platform_admins (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

-- صف واحد فقط. القيم تُضبط من إعدادات اللوحة (المرحلة 10).
create table public.platform_settings (
  id                    boolean primary key default true check (id),
  default_monthly_price integer check (default_monthly_price >= 0),
  default_trial_days    integer check (default_trial_days >= 0),
  support_phone         text,
  updated_at            timestamptz not null default now()
);
insert into public.platform_settings (id) values (true);

-- shop_id بلا مفتاح أجنبي عمداً: الدفعات تبقى بعد الحذف النهائي للمحل لحساب إيراد Mauri-Alpha
-- (قرار صاحب المشروع، القسم 11). دوال اللوحة تتحقق من وجود المحل عند التسجيل.
create table public.subscription_payments (
  id          uuid primary key default gen_random_uuid(),
  shop_id     uuid not null,
  amount      integer not null check (amount > 0),
  method      text not null,
  months      integer not null check (months > 0),
  paid_at     timestamptz not null default now(),
  note        text,
  recorded_by uuid not null references auth.users (id)
);
create index subscription_payments_shop_idx on public.subscription_payments (shop_id, paid_at);
create index subscription_payments_paid_at_idx on public.subscription_payments (paid_at);

-- سجل عمليات اللوحة: من، ماذا، متى، على أي محل (القسم 2.17).
-- shop_id بلا مفتاح أجنبي عمداً: السجل يبقى بعد حذف المحل.
create table public.admin_audit_log (
  id         uuid primary key default gen_random_uuid(),
  admin_id   uuid references auth.users (id) on delete set null,
  action     text not null,
  shop_id    uuid,
  details    jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index admin_audit_log_created_idx on public.admin_audit_log (created_at desc);
create index admin_audit_log_shop_idx on public.admin_audit_log (shop_id, created_at desc);

-- ============================================================
-- 20261126000004_inventory.sql
-- ============================================================
-- المرحلة 1 — البضاعة: الموديلات، والهواتف، والإكسسوارات ودفعاتها. المرجع: القسم 3.2.

create table public.models (
  id         uuid primary key default gen_random_uuid(),
  shop_id    uuid references public.shops (id) on delete cascade,  -- null = القائمة العامة
  brand      text not null check (length(btrim(brand)) > 0),
  name       text not null check (length(btrim(name)) > 0),
  storage    text not null check (length(btrim(storage)) > 0),
  is_active  boolean not null default true,
  created_at timestamptz not null default now(),

  constraint models_unique unique nulls not distinct (brand, name, storage, shop_id)
);
create index models_shop_idx on public.models (shop_id);

create table public.phones (
  id              uuid primary key default gen_random_uuid(),
  shop_id         uuid not null references public.shops (id) on delete cascade,
  model_id        uuid not null references public.models (id),
  imei            text not null check (imei ~ '^[0-9]{15}$'),
  imei2           text check (imei2 ~ '^[0-9]{15}$'),
  color           text,
  condition       public.phone_condition not null default 'new',
  condition_note  text,
  source          public.phone_source not null,
  cost            integer check (cost >= 0),             -- null = بلا تكلفة بعد
  suggested_price integer check (suggested_price >= 0),
  status          public.phone_status not null default 'in_stock',
  received_at     timestamptz not null default now(),
  added_by        uuid not null,
  created_at      timestamptz not null default now(),

  constraint phones_id_shop_key unique (id, shop_id),
  constraint phones_added_by_fk foreign key (added_by, shop_id) references public.staff (id, shop_id)
);

-- حماية: نفس IMEI لا يوجد مرتين «في المخزون» في نفس المحل (القسم 2.5).
create unique index phones_imei_in_stock_key on public.phones (shop_id, imei) where status = 'in_stock';
create index phones_shop_model_status_idx on public.phones (shop_id, model_id, status);
create index phones_shop_imei_idx on public.phones (shop_id, imei);

-- الموديل يجب أن يكون عاماً أو خاصاً بنفس المحل.
create function app.check_phone_model() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.models m
    where m.id = new.model_id and (m.shop_id is null or m.shop_id = new.shop_id)
  ) then
    raise exception 'model_not_available' using errcode = '23503';
  end if;
  return new;
end;
$$;

create trigger phones_check_model
  before insert or update of model_id, shop_id on public.phones
  for each row execute function app.check_phone_model();

create table public.accessories (
  id              uuid primary key default gen_random_uuid(),
  shop_id         uuid not null references public.shops (id) on delete cascade,
  name            text not null check (length(btrim(name)) > 0),
  category        text not null check (length(btrim(category)) > 0),
  suggested_price integer check (suggested_price >= 0),
  is_active       boolean not null default true,
  created_at      timestamptz not null default now(),

  constraint accessories_id_shop_key unique (id, shop_id)
);
create index accessories_shop_idx on public.accessories (shop_id);

-- كل عملية شراء = دفعة منفصلة. لا متوسط (القسم 2.6).
create table public.accessory_batches (
  id                 uuid primary key default gen_random_uuid(),
  shop_id            uuid not null references public.shops (id) on delete cascade,
  accessory_id       uuid not null,
  quantity_initial   integer not null check (quantity_initial > 0),
  quantity_remaining integer not null check (quantity_remaining >= 0),
  unit_cost          integer check (unit_cost >= 0),  -- null = بلا تكلفة بعد
  received_at        timestamptz not null default now(),
  note               text,
  added_by           uuid not null,

  constraint accessory_batches_id_shop_key unique (id, shop_id),
  constraint accessory_batches_accessory_fk foreign key (accessory_id, shop_id) references public.accessories (id, shop_id),
  constraint accessory_batches_added_by_fk foreign key (added_by, shop_id) references public.staff (id, shop_id)
);
-- البيع يُخصم من أقدم دفعة أولاً.
create index accessory_batches_fifo_idx on public.accessory_batches (accessory_id, received_at, id)
  where quantity_remaining > 0;
create index accessory_batches_shop_idx on public.accessory_batches (shop_id);

-- ============================================================
-- 20261126000005_sales_debts.sql
-- ============================================================
-- المرحلة 1 — الزبائن، والمبيعات، وحركات المخزون، والديون، وتعديلات التكلفة. المرجع: القسم 3.2 و3.3.

create table public.customers (
  id         uuid primary key default gen_random_uuid(),
  shop_id    uuid not null references public.shops (id) on delete cascade,
  name       text,  -- إجباري عند الدين (يُفرض في دوال البيع والدين)
  phone      text,
  note       text,
  created_at timestamptz not null default now(),

  constraint customers_id_shop_key unique (id, shop_id),
  constraint customers_name_or_phone check (
    nullif(btrim(name), '') is not null or nullif(btrim(phone), '') is not null
  )
);
-- منع تكرار الزبائن: البحث بالاسم والهاتف (القسم 2.8).
create index customers_shop_name_idx on public.customers (shop_id, lower(name));
create index customers_shop_phone_idx on public.customers (shop_id, phone);

create table public.sales (
  id          uuid primary key default gen_random_uuid(),
  shop_id     uuid not null references public.shops (id) on delete cascade,
  client_id   uuid not null unique,  -- من الجهاز، لمنع التكرار
  receipt_no  integer not null check (receipt_no > 0),
  customer_id uuid,
  staff_id    uuid not null,
  sold_at     timestamptz not null default now(),
  total       integer not null check (total >= 0),
  status      public.sale_status not null default 'completed',
  note        text,
  voided_at   timestamptz,
  voided_by   uuid,
  void_reason text,

  constraint sales_id_shop_key unique (id, shop_id),
  constraint sales_receipt_no_key unique (shop_id, receipt_no),
  constraint sales_customer_fk foreign key (customer_id, shop_id) references public.customers (id, shop_id),
  constraint sales_staff_fk foreign key (staff_id, shop_id) references public.staff (id, shop_id),
  constraint sales_voided_by_fk foreign key (voided_by, shop_id) references public.staff (id, shop_id),
  constraint sales_void_consistent check (
    (status = 'voided') = (voided_at is not null)
    and (voided_at is null) = (voided_by is null)
    and (voided_at is null) = (void_reason is null)
  )
);
create index sales_shop_sold_at_idx on public.sales (shop_id, sold_at desc);
create index sales_customer_idx on public.sales (customer_id);

create table public.sale_items (
  id             uuid primary key default gen_random_uuid(),
  shop_id        uuid not null references public.shops (id) on delete cascade,
  sale_id        uuid not null,
  phone_id       uuid,
  accessory_id   uuid,
  quantity       integer not null check (quantity > 0),
  unit_price     integer not null check (unit_price >= 0),  -- السعر الفعلي بعد المساومة
  cost           integer check (cost >= 0),                  -- تكلفة السطر لحظة البيع؛ null = بلا تكلفة
  tax            integer not null default 0 check (tax >= 0), -- ضريبة الهاتف إن دفعها المحل
  warranty_until date,
  returned_qty   integer not null default 0,

  constraint sale_items_id_shop_key unique (id, shop_id),
  constraint sale_items_sale_fk foreign key (sale_id, shop_id) references public.sales (id, shop_id),
  constraint sale_items_phone_fk foreign key (phone_id, shop_id) references public.phones (id, shop_id),
  constraint sale_items_accessory_fk foreign key (accessory_id, shop_id) references public.accessories (id, shop_id),
  constraint sale_items_one_product check (num_nonnulls(phone_id, accessory_id) = 1),
  constraint sale_items_phone_qty check (phone_id is null or quantity = 1),
  constraint sale_items_tax_phone_only check (phone_id is not null or tax = 0),
  constraint sale_items_returned_qty check (returned_qty between 0 and quantity)
);
create index sale_items_sale_idx on public.sale_items (sale_id);
create index sale_items_phone_idx on public.sale_items (phone_id) where phone_id is not null;
create index sale_items_accessory_idx on public.sale_items (accessory_id) where accessory_id is not null;

-- من أي دفعة خرجت الإكسسوارات، لإعادتها إليها عند الإرجاع.
create table public.sale_item_batches (
  id           uuid primary key default gen_random_uuid(),
  shop_id      uuid not null references public.shops (id) on delete cascade,
  sale_item_id uuid not null,
  batch_id     uuid not null,
  quantity     integer not null check (quantity > 0),
  unit_cost    integer check (unit_cost >= 0),

  constraint sale_item_batches_key unique (sale_item_id, batch_id),
  constraint sale_item_batches_item_fk foreign key (sale_item_id, shop_id) references public.sale_items (id, shop_id),
  constraint sale_item_batches_batch_fk foreign key (batch_id, shop_id) references public.accessory_batches (id, shop_id)
);
create index sale_item_batches_batch_idx on public.sale_item_batches (batch_id);

create table public.stock_movements (
  id           uuid primary key default gen_random_uuid(),
  shop_id      uuid not null references public.shops (id) on delete cascade,
  kind         public.stock_movement_kind not null,
  phone_id     uuid,
  batch_id     uuid,
  quantity     integer not null check (quantity <> 0),  -- موجب = دخول، سالب = خروج
  sale_id      uuid,
  sale_item_id uuid,
  staff_id     uuid not null,
  note         text,
  created_at   timestamptz not null default now(),

  constraint stock_movements_one_target check (num_nonnulls(phone_id, batch_id) = 1),
  constraint stock_movements_phone_fk foreign key (phone_id, shop_id) references public.phones (id, shop_id),
  constraint stock_movements_batch_fk foreign key (batch_id, shop_id) references public.accessory_batches (id, shop_id),
  constraint stock_movements_sale_fk foreign key (sale_id, shop_id) references public.sales (id, shop_id),
  constraint stock_movements_sale_item_fk foreign key (sale_item_id, shop_id) references public.sale_items (id, shop_id),
  constraint stock_movements_staff_fk foreign key (staff_id, shop_id) references public.staff (id, shop_id)
);
create index stock_movements_shop_created_idx on public.stock_movements (shop_id, created_at desc);
create index stock_movements_phone_idx on public.stock_movements (phone_id) where phone_id is not null;
create index stock_movements_batch_idx on public.stock_movements (batch_id) where batch_id is not null;

create table public.debts (
  id              uuid primary key default gen_random_uuid(),
  shop_id         uuid not null references public.shops (id) on delete cascade,
  kind            public.debt_kind not null,
  customer_id     uuid,  -- المدين إن كان شخصاً
  staff_debtor_id uuid,  -- المدين إن كان بائعاً (سلفة)
  sale_id         uuid,  -- للبيعات فقط
  amount          integer not null check (amount > 0),
  remaining       integer not null,
  due_date        date,
  status          public.debt_status not null default 'open',
  note            text,
  created_at      timestamptz not null default now(),  -- للافتتاحي: التاريخ الأصلي
  created_by      uuid not null,

  constraint debts_id_shop_key unique (id, shop_id),
  constraint debts_customer_fk foreign key (customer_id, shop_id) references public.customers (id, shop_id),
  constraint debts_staff_debtor_fk foreign key (staff_debtor_id, shop_id) references public.staff (id, shop_id),
  constraint debts_sale_fk foreign key (sale_id, shop_id) references public.sales (id, shop_id),
  constraint debts_created_by_fk foreign key (created_by, shop_id) references public.staff (id, shop_id),
  constraint debts_one_debtor check (num_nonnulls(customer_id, staff_debtor_id) = 1),
  constraint debts_sale_link check ((kind = 'sale') = (sale_id is not null)),
  constraint debts_staff_debtor_is_loan check (staff_debtor_id is null or kind = 'loan'),
  constraint debts_remaining_range check (remaining between 0 and amount),
  constraint debts_paid_means_zero check (status <> 'paid' or remaining = 0)
);
-- السداد من الأقدم أولاً.
create index debts_customer_open_idx on public.debts (shop_id, customer_id, created_at) where status = 'open';
create index debts_staff_open_idx on public.debts (shop_id, staff_debtor_id, created_at) where status = 'open';
create index debts_sale_idx on public.debts (sale_id) where sale_id is not null;

create table public.cost_edits (
  id        uuid primary key default gen_random_uuid(),
  shop_id   uuid not null references public.shops (id) on delete cascade,
  phone_id  uuid,
  batch_id  uuid,
  old_cost  integer,
  new_cost  integer not null check (new_cost >= 0),
  edited_by uuid not null,
  edited_at timestamptz not null default now(),

  constraint cost_edits_one_target check (num_nonnulls(phone_id, batch_id) = 1),
  constraint cost_edits_phone_fk foreign key (phone_id, shop_id) references public.phones (id, shop_id),
  constraint cost_edits_batch_fk foreign key (batch_id, shop_id) references public.accessory_batches (id, shop_id),
  constraint cost_edits_edited_by_fk foreign key (edited_by, shop_id) references public.staff (id, shop_id)
);
create index cost_edits_shop_idx on public.cost_edits (shop_id, edited_at desc);

-- ============================================================
-- 20261126000006_money.sql
-- ============================================================
-- المرحلة 1 — المال: طرق الدفع، وتصنيفات المصروفات، والحركات المالية، والمطابقة. المرجع: القسم 3.4.

create table public.payment_methods (
  id              uuid primary key default gen_random_uuid(),
  shop_id         uuid not null references public.shops (id) on delete cascade,
  -- code: مفتاح ترجمة للعناصر الافتراضية (cash، bankily، ...). null لما يضيفه المالك.
  code            text,
  -- name: ما يكتبه المالك. العناصر الافتراضية تُترجَم في الواجهة من code.
  name            text,
  kind            public.payment_method_kind not null,
  is_system       boolean not null default false,
  opening_balance integer not null default 0,  -- يُقفل بعد البدء
  is_enabled      boolean not null default true,
  sort_order      integer not null default 0,

  constraint payment_methods_id_shop_key unique (id, shop_id),
  constraint payment_methods_code_key unique (shop_id, code),
  constraint payment_methods_label check (code is not null or nullif(btrim(name), '') is not null),
  -- debt وtrade_in وloan_offset طرق نظام، وليست مالاً.
  constraint payment_methods_system_kinds check (is_system = (kind in ('debt', 'trade_in', 'loan_offset'))),
  constraint payment_methods_non_money_balance check (kind in ('cash', 'app') or opening_balance = 0)
);
-- طريقة نظام واحدة من كل نوع لكل محل.
create unique index payment_methods_one_system_kind on public.payment_methods (shop_id, kind) where is_system;

create table public.expense_categories (
  id         uuid primary key default gen_random_uuid(),
  shop_id    uuid not null references public.shops (id) on delete cascade,
  code       text,
  name       text,
  is_enabled boolean not null default true,
  sort_order integer not null default 0,

  constraint expense_categories_id_shop_key unique (id, shop_id),
  constraint expense_categories_code_key unique (shop_id, code),
  constraint expense_categories_label check (code is not null or nullif(btrim(name), '') is not null)
);

-- كل حركة مال في جدول واحد (القسم 2.13).
create table public.transactions (
  id                     uuid primary key default gen_random_uuid(),
  shop_id                uuid not null references public.shops (id) on delete cascade,
  client_id              uuid unique,  -- من الجهاز، لمنع التكرار
  type                   public.transaction_type not null,
  direction              public.money_direction not null,
  amount                 integer not null check (amount > 0),
  payment_method_id      uuid not null,
  sale_id                uuid,
  customer_id            uuid,
  expense_category_id    uuid,
  staff_id_subject       uuid,  -- البائع المعني (راتب أو سلفة)
  transfer_group_id      uuid,  -- يربط طرفي التحويل
  related_transaction_id uuid,  -- يربط تكلفة الخدمة بالخدمة
  reference_no           text,
  note                   text,
  staff_id               uuid not null,
  created_at             timestamptz not null default now(),
  voided_at              timestamptz,
  voided_by              uuid,
  void_reason            text,

  constraint transactions_id_shop_key unique (id, shop_id),
  constraint transactions_payment_method_fk foreign key (payment_method_id, shop_id) references public.payment_methods (id, shop_id),
  constraint transactions_sale_fk foreign key (sale_id, shop_id) references public.sales (id, shop_id),
  constraint transactions_customer_fk foreign key (customer_id, shop_id) references public.customers (id, shop_id),
  constraint transactions_expense_category_fk foreign key (expense_category_id, shop_id) references public.expense_categories (id, shop_id),
  constraint transactions_staff_subject_fk foreign key (staff_id_subject, shop_id) references public.staff (id, shop_id),
  constraint transactions_related_fk foreign key (related_transaction_id, shop_id) references public.transactions (id, shop_id),
  constraint transactions_staff_fk foreign key (staff_id, shop_id) references public.staff (id, shop_id),
  constraint transactions_voided_by_fk foreign key (voided_by, shop_id) references public.staff (id, shop_id),
  constraint transactions_void_consistent check (
    (voided_at is null) = (voided_by is null)
    and (voided_at is null) = (void_reason is null)
  )
);
create index transactions_shop_created_idx on public.transactions (shop_id, created_at desc);
create index transactions_method_idx on public.transactions (payment_method_id) where voided_at is null;
create index transactions_sale_idx on public.transactions (sale_id) where sale_id is not null;
create index transactions_customer_idx on public.transactions (customer_id) where customer_id is not null;
create index transactions_staff_idx on public.transactions (shop_id, staff_id, created_at desc);
create index transactions_transfer_group_idx on public.transactions (transfer_group_id) where transfer_group_id is not null;

-- توزيع دفعة سداد على الديون (من الأقدم).
create table public.debt_allocations (
  id             uuid primary key default gen_random_uuid(),
  shop_id        uuid not null references public.shops (id) on delete cascade,
  transaction_id uuid not null,
  debt_id        uuid not null,
  amount         integer not null check (amount > 0),

  constraint debt_allocations_transaction_fk foreign key (transaction_id, shop_id) references public.transactions (id, shop_id),
  constraint debt_allocations_debt_fk foreign key (debt_id, shop_id) references public.debts (id, shop_id)
);
create index debt_allocations_transaction_idx on public.debt_allocations (transaction_id);
create index debt_allocations_debt_idx on public.debt_allocations (debt_id);

create table public.reconciliations (
  id                uuid primary key default gen_random_uuid(),
  shop_id           uuid not null references public.shops (id) on delete cascade,
  payment_method_id uuid not null,
  expected          integer not null,
  actual            integer not null,
  difference        integer not null,
  note              text,
  staff_id          uuid not null,
  created_at        timestamptz not null default now(),

  constraint reconciliations_payment_method_fk foreign key (payment_method_id, shop_id) references public.payment_methods (id, shop_id),
  constraint reconciliations_staff_fk foreign key (staff_id, shop_id) references public.staff (id, shop_id),
  constraint reconciliations_difference check (difference = actual - expected)
);
create index reconciliations_shop_idx on public.reconciliations (shop_id, created_at desc);

-- ============================================================
-- 20261126000007_helpers.sql
-- ============================================================
-- المرحلة 1 — دوال مساعدة تستعملها قواعد RLS ودوال RPC.
-- كلها security definer حتى لا تتكرر قواعد RLS على staff عند استدعائها من داخل قاعدة أخرى.

-- البائع الحالي (النشط فقط). البائع الموقوف = لا أحد.
create function app.current_staff_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select s.id from public.staff s where s.id = auth.uid() and s.is_active;
$$;

-- محل المستخدم الحالي. null لغير البائعين (ومنهم Mauri-Alpha).
create function app.current_shop_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select s.shop_id from public.staff s where s.id = auth.uid() and s.is_active;
$$;

create function app.is_platform_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.platform_admins a where a.user_id = auth.uid());
$$;

-- الحالة الفعلية للمحل محسوبة من التواريخ، فلا يعتمد القفل على مهمة مجدولة.
-- (قرار صاحب المشروع، القسم 11 من المرجع.)
create function app.shop_effective_status(
  p_status public.shop_status,
  p_trial_ends_at timestamptz,
  p_paid_until timestamptz
) returns public.shop_status
language sql stable set search_path = '' as $$
  select case
    when p_status = 'suspended' then 'suspended'::public.shop_status
    when now() >= greatest(p_trial_ends_at, coalesce(p_paid_until, p_trial_ends_at)) then 'expired'::public.shop_status
    when p_paid_until is not null and p_paid_until > now() then 'active'::public.shop_status
    else 'trial'::public.shop_status
  end;
$$;

-- المحل المنتهي أو الموقوف: القراءة مسموحة، وكل كتابة مرفوضة (القسم 2.16 و5).
create function app.shop_is_writable(p_shop_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select app.shop_effective_status(s.status, s.trial_ends_at, s.paid_until) in ('trial', 'active')
    from public.shops s where s.id = p_shop_id
  ), false);
$$;

-- البدء = خرج المحل من وضع الإعداد.
create function app.shop_is_started(p_shop_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select s.started_at is not null from public.shops s where s.id = p_shop_id), false);
$$;

revoke all on function
  app.current_staff_id(),
  app.current_shop_id(),
  app.is_platform_admin(),
  app.shop_effective_status(public.shop_status, timestamptz, timestamptz),
  app.shop_is_writable(uuid),
  app.shop_is_started(uuid)
from public;

grant execute on function
  app.current_staff_id(),
  app.current_shop_id(),
  app.is_platform_admin(),
  app.shop_effective_status(public.shop_status, timestamptz, timestamptz),
  app.shop_is_writable(uuid),
  app.shop_is_started(uuid)
to authenticated, service_role;

-- تحديث عمود status للعرض فقط (القفل الفعلي من shop_effective_status).
create function app.refresh_shop_statuses() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_count integer;
begin
  update public.shops s
     set status = app.shop_effective_status(s.status, s.trial_ends_at, s.paid_until)
   where s.status <> 'suspended'
     and s.status <> app.shop_effective_status(s.status, s.trial_ends_at, s.paid_until);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function app.refresh_shop_statuses() from public;
grant execute on function app.refresh_shop_statuses() to service_role;

-- جدولة كل ساعة عبر pg_cron إن كان متاحاً (متاح في Supabase).
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron with schema pg_catalog;
    perform cron.schedule('refresh-shop-statuses', '5 * * * *', 'select app.refresh_shop_statuses()');
  end if;
end;
$$;

-- رقم دعم Mauri-Alpha للشاشة المقفلة وتنبيه انتهاء الاشتراك (القسم 2.16).
create function public.platform_support_phone() returns text
language sql stable security definer set search_path = '' as $$
  select ps.support_phone from public.platform_settings ps where ps.id;
$$;
revoke all on function public.platform_support_phone() from public, anon;
grant execute on function public.platform_support_phone() to authenticated;

-- ============================================================
-- 20261126000008_can.sql
-- ============================================================
-- المرحلة 1 — دالة الصلاحيات المركزية can(staff, action). المرجع: القسم 2.2.
--
-- كل فحص صلاحية يمر من هنا. نسخة مطابقة للواجهة في packages/core/src/permissions.ts،
-- واختبار supabase/tests يتأكد أن النسختين متطابقتان. أي تعديل هنا يُعدَّل هناك.
--
-- can() تجيب فقط عن «هل يحق لهذا الشخص؟». قفل المحل ووضع الإعداد يُفحصان بدوال منفصلة
-- (app.require و app.require_started و app.require_setup_mode)، كما يفصلهما القسم 4.

-- قائمة كل الإجراءات المعروفة. اسم غير موجود هنا = خطأ برمجي.
create function app.all_actions() returns text[]
language sql immutable set search_path = '' as $$
  select array[
    -- المالك والبائع
    'sell',                  -- البيع بكل طرق الدفع ومنها الدين
    'record_expense',        -- تسجيل مصروف
    'record_service',        -- تسجيل خدمة
    'record_debt_payment',   -- تسجيل سداد دين
    'process_return',        -- الإرجاع
    'receive_stock',         -- إضافة هواتف وإكسسوارات للمخزون، وإضافة موديل خاص ينقص
    'view_suggested_price',  -- رؤية سعر البيع المقترح
    'create_customer',       -- حفظ زبون جديد
    'stock_count',           -- الجرد
    -- حسب صلاحيات البائع
    'view_cost',             -- رؤية سعر التكلفة وإدخاله (can_see_cost)
    'buy_used',              -- شراء مستعمل / قبول مبادلة (can_buy_used)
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
    'manage_settings',       -- طرق الدفع، وتصنيفات المصروفات، والموديلات الخاصة، ومدة تأخر الدين
    'start_shop',            -- «ابدأ العمل» وأرصدة البداية
    'export_data',           -- التصدير إلى Excel
    'view_audit_lists'       -- قوائم المرتجعات والإلغاءات وتعديلات التكلفة والجرد
  ]::text[];
$$;

-- مدة إلغاء البائع لعملياته (القسم 2.12).
create function app.void_window() returns interval
language sql immutable set search_path = '' as $$ select interval '15 minutes' $$;

-- p_ctx لإجراء void: {"created_by": uuid, "created_at": timestamptz}
create function app.can(p_staff_id uuid, p_action text, p_ctx jsonb default '{}'::jsonb)
returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  v_staff      public.staff%rowtype;
  v_created_at timestamptz;
begin
  if p_action is null or not (p_action = any (app.all_actions())) then
    raise exception 'unknown_action: %', p_action using errcode = '22023';
  end if;

  select * into v_staff from public.staff s where s.id = p_staff_id;
  if not found or not v_staff.is_active then
    return false;
  end if;

  if v_staff.role = 'owner' then
    return true;
  end if;

  -- البائع
  case p_action
    when 'sell', 'record_expense', 'record_service', 'record_debt_payment', 'process_return',
         'receive_stock', 'view_suggested_price', 'create_customer', 'stock_count' then
      return true;

    when 'view_cost' then
      return v_staff.can_see_cost;

    when 'buy_used' then
      return v_staff.can_buy_used;

    when 'add_opening_debt' then
      return not app.shop_is_started(v_staff.shop_id);

    when 'void' then
      v_created_at := (p_ctx ->> 'created_at')::timestamptz;
      return (p_ctx ->> 'created_by')::uuid = v_staff.id
         and v_created_at is not null
         and now() - v_created_at <= app.void_window();

    else
      return false;
  end case;
end;
$$;

-- يتحقق من: مستخدم نشط + المحل غير مقفل + الصلاحية. يعيد صف البائع أو يرفع خطأ.
-- رسائل الأخطاء مفاتيح ترجمة تعرضها الواجهة.
create function app.require(p_action text, p_ctx jsonb default '{}'::jsonb)
returns public.staff
language plpgsql stable security definer set search_path = '' as $$
declare
  v_staff public.staff%rowtype;
begin
  select * into v_staff from public.staff s where s.id = auth.uid() and s.is_active;
  if not found then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if not app.shop_is_writable(v_staff.shop_id) then
    raise exception 'shop_locked' using errcode = '42501';
  end if;
  if not app.can(v_staff.id, p_action, p_ctx) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return v_staff;
end;
$$;

create function app.require_started(p_shop_id uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.shop_is_started(p_shop_id) then
    raise exception 'shop_not_started' using errcode = 'P0001';
  end if;
end;
$$;

create function app.require_setup_mode(p_shop_id uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if app.shop_is_started(p_shop_id) then
    raise exception 'shop_already_started' using errcode = 'P0001';
  end if;
end;
$$;

revoke all on function
  app.all_actions(),
  app.void_window(),
  app.can(uuid, text, jsonb),
  app.require(text, jsonb),
  app.require_started(uuid),
  app.require_setup_mode(uuid)
from public;

grant execute on function
  app.all_actions(),
  app.void_window(),
  app.can(uuid, text, jsonb),
  app.require(text, jsonb),
  app.require_started(uuid),
  app.require_setup_mode(uuid)
to authenticated, service_role;

-- نسخة API للمستخدم الحالي فقط (لا يستطيع أحد السؤال عن صلاحيات غيره).
create function public.can(p_action text, p_ctx jsonb default '{}'::jsonb) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.can(auth.uid(), p_action, p_ctx);
$$;
revoke all on function public.can(text, jsonb) from public, anon;
grant execute on function public.can(text, jsonb) to authenticated;

-- ============================================================
-- 20261126000009_rls.sql
-- ============================================================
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

-- ============================================================
-- 20261126000010_cost_views.sql
-- ============================================================
-- المرحلة 1 — إخفاء أعمدة التكلفة. المرجع: القسم 5 (RLS يحمي الصفوف لا الأعمدة).
--
-- أعمدة التكلفة غير ممنوحة لـ authenticated على الجداول (الملف السابق)، فلا يستطيع البائع
-- قراءتها ولا التصفية بها حتى بطلب API مباشر (السيناريو 8).
-- هذه الـ views هي طريقة القراءة الوحيدة: تُرجع التكلفة فقط إن كان can(view_cost)،
-- وإلا null. تعمل بصلاحيات مالكها، لذلك تُصفّى بمحل المستخدم صراحةً.

create view public.phones_v with (security_barrier = true) as
select
  p.id, p.shop_id, p.model_id, p.imei, p.imei2, p.color, p.condition, p.condition_note, p.source,
  case when perm.see_cost then p.cost end as cost,
  p.suggested_price, p.status, p.received_at, p.added_by, p.created_at
from public.phones p
cross join lateral (select app.can(auth.uid(), 'view_cost') as see_cost) perm
where p.shop_id = app.current_shop_id();

create view public.accessory_batches_v with (security_barrier = true) as
select
  b.id, b.shop_id, b.accessory_id, b.quantity_initial, b.quantity_remaining,
  case when perm.see_cost then b.unit_cost end as unit_cost,
  b.received_at, b.note, b.added_by
from public.accessory_batches b
cross join lateral (select app.can(auth.uid(), 'view_cost') as see_cost) perm
where b.shop_id = app.current_shop_id();

create view public.sale_items_v with (security_barrier = true) as
select
  i.id, i.shop_id, i.sale_id, i.phone_id, i.accessory_id, i.quantity, i.unit_price,
  case when perm.see_cost then i.cost end as cost,
  i.tax, i.warranty_until, i.returned_qty
from public.sale_items i
cross join lateral (select app.can(auth.uid(), 'view_cost') as see_cost) perm
where i.shop_id = app.current_shop_id();

create view public.sale_item_batches_v with (security_barrier = true) as
select
  sb.id, sb.shop_id, sb.sale_item_id, sb.batch_id, sb.quantity,
  case when perm.see_cost then sb.unit_cost end as unit_cost
from public.sale_item_batches sb
cross join lateral (select app.can(auth.uid(), 'view_cost') as see_cost) perm
where sb.shop_id = app.current_shop_id();

revoke all on public.phones_v, public.accessory_batches_v, public.sale_items_v, public.sale_item_batches_v
  from public, anon, authenticated;
grant select on public.phones_v, public.accessory_batches_v, public.sale_items_v, public.sale_item_batches_v
  to authenticated;

-- ============================================================
-- 20261126000011_shop_defaults.sql
-- ============================================================
-- المرحلة 1 — القوائم الافتراضية عند إنشاء محل، وحماية طرق النظام. المرجع: القسم 3.4.
--
-- العناصر الافتراضية تُحفظ بـ code (مفتاح ترجمة) وname فارغ، فتظهر بلغة كل مستخدم.
-- (قرار صاحب المشروع، القسم 11 من المرجع.) نفس الرموز في packages/core/src/defaults.ts.

create function app.create_shop_defaults() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.payment_methods (shop_id, code, kind, is_system, sort_order) values
    (new.id, 'cash',        'cash',        false, 1),  -- نقداً
    (new.id, 'bankily',     'app',         false, 2),  -- بنكيلي
    (new.id, 'masrvi',      'app',         false, 3),  -- مصرفي
    (new.id, 'sedad',       'app',         false, 4),  -- سداد
    (new.id, 'debt',        'debt',        true,  5),  -- دين
    (new.id, 'trade_in',    'trade_in',    true,  6),  -- هاتف مقابل
    (new.id, 'loan_offset', 'loan_offset', true,  7);  -- خصم من السلفة (في مصروفات البائعين فقط)

  insert into public.expense_categories (shop_id, code, sort_order) values
    (new.id, 'rent',         1),  -- إيجار
    (new.id, 'electricity',  2),  -- كهرباء
    (new.id, 'lunch',        3),  -- غداء
    (new.id, 'salaries',     4),  -- رواتب
    (new.id, 'phone_credit', 5),  -- رصيد هاتف
    (new.id, 'transport',    6),  -- نقل
    (new.id, 'other',        7);  -- أخرى

  return new;
end;
$$;

create trigger shops_create_defaults
  after insert on public.shops
  for each row execute function app.create_shop_defaults();

-- حماية طرق الدفع:
-- - طرق النظام (دين، هاتف مقابل، خصم من السلفة) لا تُحذف.
-- - النوع والرمز وكونها طريقة نظام لا تتغير.
-- - رصيد البداية يُقفل بعد «ابدأ العمل»؛ التصحيح عبر المطابقة (القسم 2.3).
-- - المالك يستطيع إعادة تسمية العناصر الافتراضية: الاسم في name يغلب الترجمة (القسم 11).
create function app.protect_payment_methods() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    -- مسموح فقط ضمن الحذف النهائي للمحل نفسه (cascade، والمحل قد حُذف فعلاً).
    if old.is_system and exists (select 1 from public.shops s where s.id = old.shop_id) then
      raise exception 'system_payment_method_cannot_be_deleted' using errcode = 'P0001';
    end if;
    return old;
  end if;

  if new.shop_id <> old.shop_id or new.kind <> old.kind or new.is_system <> old.is_system
     or new.code is distinct from old.code then
    raise exception 'payment_method_identity_is_immutable' using errcode = 'P0001';
  end if;

  if new.opening_balance <> old.opening_balance and app.shop_is_started(old.shop_id) then
    raise exception 'opening_balance_locked' using errcode = 'P0001';
  end if;

  return new;
end;
$$;

create trigger payment_methods_protect
  before update or delete on public.payment_methods
  for each row execute function app.protect_payment_methods();

create function app.protect_expense_categories() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.shop_id <> old.shop_id or new.code is distinct from old.code then
    raise exception 'expense_category_identity_is_immutable' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create trigger expense_categories_protect
  before update on public.expense_categories
  for each row execute function app.protect_expense_categories();

revoke all on function
  app.create_shop_defaults(),
  app.protect_payment_methods(),
  app.protect_expense_categories()
from public;

commit;
