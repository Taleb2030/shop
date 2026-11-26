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
