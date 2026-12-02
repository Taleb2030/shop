// اختبارات المرحلة 1: الجداول والقيود، RLS، إخفاء التكلفة، can()، القوائم الافتراضية.
// تعمل على PGlite: npm run test:db
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createDb, asUser, asAnon, expectError, rows } from './support/db.mjs';
import { ACTIONS, can as tsCan } from '../../packages/core/src/permissions.ts';
import { DEFAULT_PAYMENT_METHODS, DEFAULT_EXPENSE_CATEGORIES } from '../../packages/core/src/defaults.ts';

// معرّفات ثابتة
const U = {
  ownerA: '00000000-0000-0000-0000-00000000a001',
  empA: '00000000-0000-0000-0000-00000000a002',
  empACost: '00000000-0000-0000-0000-00000000a003',
  empABuy: '00000000-0000-0000-0000-00000000a004',
  empAOff: '00000000-0000-0000-0000-00000000a005',
  ownerB: '00000000-0000-0000-0000-00000000b001',
  empB: '00000000-0000-0000-0000-00000000b002',
  ownerL: '00000000-0000-0000-0000-00000000c001',
  empL: '00000000-0000-0000-0000-00000000c002',
  admin: '00000000-0000-0000-0000-00000000d001',
  outsider: '00000000-0000-0000-0000-00000000e001',
};
const S = {
  A: '10000000-0000-0000-0000-00000000000a', // وضع الإعداد، تجربة سارية
  B: '10000000-0000-0000-0000-00000000000b', // بدأ العمل، مدفوع
  L: '10000000-0000-0000-0000-00000000000c', // منتهي الاشتراك
};
const M = {
  global: '20000000-0000-0000-0000-000000000001',
  privateA: '20000000-0000-0000-0000-000000000002',
};
const P = {
  A: '30000000-0000-0000-0000-00000000000a',
  B: '30000000-0000-0000-0000-00000000000b',
};
const IMEI_A = '356789012345678';

let db;

before(async () => {
  db = await createDb();
  await db.exec(`
    insert into auth.users (id) values
      ('${U.ownerA}'), ('${U.empA}'), ('${U.empACost}'), ('${U.empABuy}'), ('${U.empAOff}'),
      ('${U.ownerB}'), ('${U.empB}'), ('${U.ownerL}'), ('${U.empL}'), ('${U.admin}'), ('${U.outsider}');

    insert into public.platform_admins (user_id) values ('${U.admin}');
    update public.platform_settings set support_phone = '22200000';

    insert into public.shops (id, name, login_code, owner_name, owner_phone, trial_ends_at, monthly_price, started_at, paid_until) values
      ('${S.A}', 'محل النور', 'nour', 'أحمد', '22211111', now() + interval '30 days', 3000, null, null),
      ('${S.B}', 'محل الأمل', 'amal', 'محمد', '22222222', now() - interval '60 days', 3000, now() - interval '10 days', now() + interval '20 days'),
      ('${S.L}', 'محل منتهي', 'old', 'سيدي', '22233333', now() - interval '1 day', 3000, now() - interval '40 days', null);

    insert into public.staff (id, shop_id, display_name, role, can_see_cost, can_buy_used, is_active) values
      ('${U.ownerA}',   '${S.A}', 'أحمد',  'owner',    false, false, true),
      ('${U.empA}',     '${S.A}', 'علي',   'employee', false, false, true),
      ('${U.empACost}', '${S.A}', 'عمر',   'employee', true,  false, true),
      ('${U.empABuy}',  '${S.A}', 'سالم',  'employee', false, true,  true),
      ('${U.empAOff}',  '${S.A}', 'موقوف', 'employee', true,  true,  false),
      ('${U.ownerB}',   '${S.B}', 'محمد',  'owner',    false, false, true),
      ('${U.empB}',     '${S.B}', 'يحيى',  'employee', true,  true,  true),
      ('${U.ownerL}',   '${S.L}', 'سيدي',  'owner',    false, false, true),
      ('${U.empL}',     '${S.L}', 'باب',   'employee', false, false, true);
    -- مستخدمون غيّروا كلمة المرور المؤقتة (المرحلة 3 تمنع الكتابة قبل ذلك).
    update public.staff set must_change_password = false;

    insert into public.models (id, shop_id, brand, name, storage) values
      ('${M.global}',   null,     'Apple',   'iPhone 13', '128GB'),
      ('${M.privateA}', '${S.A}', 'Samsung', 'A15',       '64GB');

    insert into public.phones (id, shop_id, model_id, imei, source, cost, suggested_price, added_by) values
      ('${P.A}', '${S.A}', '${M.global}', '${IMEI_A}',        'supplier', 9000, 11000, '${U.ownerA}'),
      ('${P.B}', '${S.B}', '${M.global}', '111111111111111', 'supplier', 8000, 10000, '${U.ownerB}');

    insert into public.accessories (id, shop_id, name, category) values
      ('40000000-0000-0000-0000-00000000000a', '${S.A}', 'كابل Type-C', 'كابلات');
    insert into public.accessory_batches (shop_id, accessory_id, quantity_initial, quantity_remaining, unit_cost, added_by) values
      ('${S.A}', '40000000-0000-0000-0000-00000000000a', 10, 10, 100, '${U.ownerA}');

    insert into public.customers (shop_id, name, phone) values
      ('${S.A}', 'زبون أ', '22244444'),
      ('${S.B}', 'زبون ب', null);

    -- حركة مال للبائع وأخرى للمالك في المحل B
    insert into public.transactions (shop_id, type, direction, amount, payment_method_id, expense_category_id, staff_id)
    select '${S.B}', 'expense', 'out', 500,
           (select id from public.payment_methods where shop_id = '${S.B}' and code = 'cash'),
           (select id from public.expense_categories where shop_id = '${S.B}' and code = 'lunch'),
           unnest(array['${U.empB}'::uuid, '${U.ownerB}'::uuid]);
  `);
});

// ------------------------------------------------------------------
// القوائم الافتراضية
// ------------------------------------------------------------------

test('defaults: every new shop gets payment methods and expense categories (§3.4)', async () => {
  for (const shop of [S.A, S.B, S.L]) {
    const pm = await rows(db, `select code, kind, is_system from public.payment_methods where shop_id = $1 order by sort_order`, [shop]);
    assert.deepEqual(
      pm.map((r) => [r.code, r.kind, r.is_system]),
      DEFAULT_PAYMENT_METHODS.map((d) => [d.code, d.kind, d.isSystem]),
    );
    const ec = await rows(db, `select code from public.expense_categories where shop_id = $1 order by sort_order`, [shop]);
    assert.deepEqual(ec.map((r) => r.code), [...DEFAULT_EXPENSE_CATEGORIES]);
  }
});

test('defaults: system payment methods cannot be deleted or changed', async () => {
  const debtId = (await rows(db, `select id from public.payment_methods where shop_id = $1 and code = 'debt'`, [S.A]))[0].id;
  await db.transaction(async (tx) => {
    let e = await expectError(tx, `delete from public.payment_methods where id = $1`, [debtId]);
    assert.match(e.message, /system_payment_method_cannot_be_deleted/);
    e = await expectError(tx, `update public.payment_methods set kind = 'cash' where id = $1`, [debtId]);
    assert.match(e.message, /payment_method_identity_is_immutable|payment_methods_system_kinds/);
    e = await expectError(tx, `insert into public.payment_methods (shop_id, name, kind, is_system) values ($1, 'دين 2', 'debt', true)`, [S.A]);
    assert.match(e.message, /payment_methods_one_system_kind/);
    await tx.rollback();
  });
});

test('defaults: opening balance editable in setup mode, locked after start (§2.3)', async () => {
  await db.transaction(async (tx) => {
    await tx.query(`update public.payment_methods set opening_balance = 5000 where shop_id = $1 and code = 'cash'`, [S.A]);
    const e = await expectError(tx, `update public.payment_methods set opening_balance = 5000 where shop_id = $1 and code = 'cash'`, [S.B]);
    assert.match(e.message, /opening_balance_locked/);
    const e2 = await expectError(tx, `update public.payment_methods set opening_balance = 10 where shop_id = $1 and code = 'debt'`, [S.A]);
    assert.match(e2.message, /payment_methods_non_money_balance/);
    await tx.rollback();
  });
});

// ------------------------------------------------------------------
// القيود
// ------------------------------------------------------------------

test('constraints: same IMEI twice in stock is rejected; allowed once the first is sold (scenario 10)', async () => {
  await db.transaction(async (tx) => {
    const insert = `insert into public.phones (shop_id, model_id, imei, source, added_by) values ($1, $2, $3, 'supplier', $4)`;
    const e = await expectError(tx, insert, [S.A, M.global, IMEI_A, U.ownerA]);
    assert.match(e.message, /phones_imei_in_stock_key/);
    // نفس IMEI في محل آخر مسموح
    await tx.query(insert, [S.B, M.global, IMEI_A, U.ownerB]);
    // بعد بيع الأول يُسمح بدخوله من جديد (مثلاً شراؤه مستعملاً)
    await tx.query(`update public.phones set status = 'sold' where id = $1`, [P.A]);
    await tx.query(insert, [S.A, M.global, IMEI_A, U.ownerA]);
    await tx.rollback();
  });
});

test('constraints: IMEI must be 15 digits', async () => {
  await db.transaction(async (tx) => {
    const e = await expectError(tx,
      `insert into public.phones (shop_id, model_id, imei, source, added_by) values ($1, $2, '12345', 'supplier', $3)`,
      [S.A, M.global, U.ownerA]);
    assert.match(e.message, /phones_imei_check/);
    await tx.rollback();
  });
});

test('constraints: phone cannot use another shop\'s private model', async () => {
  await db.transaction(async (tx) => {
    const e = await expectError(tx,
      `insert into public.phones (shop_id, model_id, imei, source, added_by) values ($1, $2, '222222222222222', 'supplier', $3)`,
      [S.B, M.privateA, U.ownerB]);
    assert.match(e.message, /model_not_available/);
    await tx.rollback();
  });
});

test('constraints: cross-shop references are rejected by composite foreign keys', async () => {
  await db.transaction(async (tx) => {
    // هاتف في المحل B مسجّل باسم بائع من المحل A
    const e = await expectError(tx,
      `insert into public.phones (shop_id, model_id, imei, source, added_by) values ($1, $2, '333333333333333', 'supplier', $3)`,
      [S.B, M.global, U.empA]);
    assert.match(e.message, /phones_added_by_fk/);
    await tx.rollback();
  });
});

test('constraints: models unique with NULLS NOT DISTINCT; shop copy of a global model is allowed (§2.4)', async () => {
  await db.transaction(async (tx) => {
    const e = await expectError(tx, `insert into public.models (shop_id, brand, name, storage) values (null, 'Apple', 'iPhone 13', '128GB')`);
    assert.match(e.message, /models_unique/);
    await tx.query(`insert into public.models (shop_id, brand, name, storage) values ($1, 'Apple', 'iPhone 13', '128GB')`, [S.A]);
    await tx.rollback();
  });
});

test('constraints: customer needs a name or a phone; debt has exactly one debtor', async () => {
  await db.transaction(async (tx) => {
    let e = await expectError(tx, `insert into public.customers (shop_id, name, phone) values ($1, '  ', null)`, [S.A]);
    assert.match(e.message, /customers_name_or_phone/);
    e = await expectError(tx,
      `insert into public.debts (shop_id, kind, amount, remaining, created_by) values ($1, 'opening', 100, 100, $2)`,
      [S.A, U.ownerA]);
    assert.match(e.message, /debts_one_debtor/);
    await tx.rollback();
  });
});

test('constraints: sale_items holds exactly one product; phone quantity is 1', async () => {
  await db.transaction(async (tx) => {
    await tx.query(`insert into public.sales (id, shop_id, client_id, receipt_no, staff_id, total)
                    values ('50000000-0000-0000-0000-000000000001', $1, gen_random_uuid(), 1, $2, 10000)`, [S.B, U.ownerB]);
    let e = await expectError(tx, `insert into public.sale_items (shop_id, sale_id, phone_id, quantity, unit_price)
                    values ($1, '50000000-0000-0000-0000-000000000001', $2, 2, 10000)`, [S.B, P.B]);
    assert.match(e.message, /sale_items_phone_qty/);
    e = await expectError(tx, `insert into public.sale_items (shop_id, sale_id, quantity, unit_price)
                    values ($1, '50000000-0000-0000-0000-000000000001', 1, 10000)`, [S.B]);
    assert.match(e.message, /sale_items_one_product/);
    e = await expectError(tx, `insert into public.sales (shop_id, client_id, receipt_no, staff_id, total)
                    values ($1, gen_random_uuid(), 1, $2, 10)`, [S.B, U.ownerB]);
    assert.match(e.message, /sales_receipt_no_key/);
    await tx.rollback();
  });
});

// ------------------------------------------------------------------
// can(): نسخة SQL مطابقة لنسخة الواجهة
// ------------------------------------------------------------------

test('can(): SQL action list equals TypeScript action list', async () => {
  const [{ actions }] = await rows(db, `select app.all_actions() as actions`);
  assert.deepEqual(actions, [...ACTIONS]);
});

test('can(): SQL and TypeScript agree for every action and staff profile', async () => {
  const staff = await rows(db, `select id, role, can_see_cost, can_buy_used, is_active, shop_id from public.staff`);
  const started = { [S.A]: false, [S.B]: true, [S.L]: true };
  for (const s of staff) {
    for (const action of ACTIONS) {
      if (action === 'void') continue; // مختبَر منفصلاً
      const [{ ok }] = await rows(db, `select app.can($1, $2) as ok`, [s.id, action]);
      const expected = tsCan(s, action, { shopStarted: started[s.shop_id] });
      assert.equal(ok, expected, `${s.id} ${action}`);
    }
  }
});

test('can(): void — employee own operations within 15 minutes; owner any (scenario 7)', async () => {
  const check = async (staffId, createdBy, minutesAgo) => {
    const [{ ok }] = await rows(db,
      `select app.can($1, 'void', jsonb_build_object('created_by', $2::uuid, 'created_at', now() - make_interval(mins => $3))) as ok`,
      [staffId, createdBy, minutesAgo]);
    return ok;
  };
  assert.equal(await check(U.empA, U.empA, 10), true);
  assert.equal(await check(U.empA, U.empA, 20), false);
  assert.equal(await check(U.empA, U.empACost, 1), false);
  assert.equal(await check(U.ownerA, U.empA, 60 * 24 * 30), true);
});

test('can(): unknown action raises; non-staff and inactive staff get false', async () => {
  await db.transaction(async (tx) => {
    const e = await expectError(tx, `select app.can($1, 'fly')`, [U.ownerA]);
    assert.match(e.message, /unknown_action/);
    await tx.rollback();
  });
  assert.equal((await rows(db, `select app.can($1, 'sell') as ok`, [U.admin]))[0].ok, false);
  assert.equal((await rows(db, `select app.can($1, 'view_cost') as ok`, [U.empAOff]))[0].ok, false);
});

test('can(): public.can() answers only for the current user', async () => {
  const res = await asUser(db, U.empACost, (tx) => rows(tx, `select public.can('view_cost') as a, public.can('view_reports') as b`));
  assert.deepEqual(res, [{ a: true, b: false }]);
});

test('app.require(): rejects locked shop and missing permission', async () => {
  await asUser(db, U.ownerL, async (tx) => {
    const e = await expectError(tx, `select app.require('sell')`);
    assert.match(e.message, /shop_locked/);
  });
  await asUser(db, U.empA, async (tx) => {
    const e = await expectError(tx, `select app.require('reconcile')`);
    assert.match(e.message, /forbidden/);
    await tx.query(`select app.require('sell')`);
  });
});

// ------------------------------------------------------------------
// RLS: عزل المحلات
// ------------------------------------------------------------------

test('RLS: each shop sees only its own rows', async () => {
  await asUser(db, U.empA, async (tx) => {
    const shops = await rows(tx, `select id from public.shops`);
    assert.deepEqual(shops.map((r) => r.id), [S.A]);
    const staffShops = await rows(tx, `select distinct shop_id from public.staff`);
    assert.deepEqual(staffShops.map((r) => r.shop_id), [S.A]);
    const phones = await rows(tx, `select id from public.phones_v`);
    assert.deepEqual(phones.map((r) => r.id), [P.A]);
    const customers = await rows(tx, `select shop_id from public.customers`);
    assert.ok(customers.every((r) => r.shop_id === S.A) && customers.length === 1);
    const pm = await rows(tx, `select distinct shop_id from public.payment_methods`);
    assert.deepEqual(pm.map((r) => r.shop_id), [S.A]);
  });
});

test('RLS: models — global for everyone, private only for its shop', async () => {
  const seen = async (u) => (await asUser(db, u, (tx) => rows(tx, `select id from public.models order by brand`))).map((r) => r.id);
  assert.deepEqual(await seen(U.empA), [M.global, M.privateA]);
  assert.deepEqual(await seen(U.empB), [M.global]);
});

test('RLS: employee who enters stock can add a private model; cannot add a global one or one for another shop', async () => {
  // إدخال البضاعة لمن يرى التكلفة (11.9)؛ البائع بلا صلاحيات لا يضيف موديلات
  await asUser(db, U.empA, async (tx) => {
    const e = await expectError(tx, `insert into public.models (shop_id, brand, name, storage) values ($1, 'Tecno', 'Z', '1GB')`, [S.A]);
    assert.equal(e.code, '42501');
  });
  await asUser(db, U.empACost, async (tx) => {
    await tx.query(`insert into public.models (shop_id, brand, name, storage) values ($1, 'Tecno', 'Spark 10', '128GB')`, [S.A]);
    let e = await expectError(tx, `insert into public.models (shop_id, brand, name, storage) values (null, 'Tecno', 'X', '1GB')`);
    assert.equal(e.code, '42501');
    e = await expectError(tx, `insert into public.models (shop_id, brand, name, storage) values ($1, 'Tecno', 'Y', '1GB')`, [S.B]);
    assert.equal(e.code, '42501');
  });
});

test('RLS: tables written by RPC only reject direct writes from the app', async () => {
  await asUser(db, U.ownerA, async (tx) => {
    for (const sql of [
      `insert into public.sales (shop_id, client_id, receipt_no, staff_id, total) values ('${S.A}', gen_random_uuid(), 1, '${U.ownerA}', 1)`,
      `update public.phones set status = 'sold' where id = '${P.A}'`,
      `delete from public.phones where id = '${P.A}'`,
      `insert into public.transactions (shop_id, type, direction, amount, payment_method_id, staff_id)
         select '${S.A}', 'owner_deposit', 'in', 1, id, '${U.ownerA}' from public.payment_methods where code = 'cash'`,
      `update public.shops set started_at = now() where id = '${S.A}'`,
      `update public.staff set role = 'owner' where id = '${U.empA}'`,
    ]) {
      const e = await expectError(tx, sql);
      assert.equal(e.code, '42501', sql);
    }
  });
});

test('RLS: inactive staff and non-staff users see nothing', async () => {
  for (const u of [U.empAOff, U.outsider]) {
    await asUser(db, u, async (tx) => {
      assert.equal((await rows(tx, `select 1 from public.shops`)).length, 0);
      assert.equal((await rows(tx, `select 1 from public.phones_v`)).length, 0);
      assert.equal((await rows(tx, `select 1 from public.payment_methods`)).length, 0);
    });
  }
});

test('RLS: anonymous visitors have no table access', async () => {
  await asAnon(db, async (tx) => {
    for (const t of ['shops', 'staff', 'customers', 'phones_v', 'transactions', 'platform_settings']) {
      const e = await expectError(tx, `select 1 from public.${t}`);
      assert.equal(e.code, '42501', t);
    }
  });
});

// ------------------------------------------------------------------
// التكلفة مخفية (السيناريو 8)
// ------------------------------------------------------------------

test('cost: employee without can_see_cost cannot read cost, even by direct API query (scenario 8)', async () => {
  await asUser(db, U.empA, async (tx) => {
    for (const sql of [
      `select cost from public.phones`,
      `select * from public.phones`,
      `select id from public.phones where cost > 0`,
      `select unit_cost from public.accessory_batches`,
      `select cost from public.sale_items`,
      `select unit_cost from public.sale_item_batches`,
      `select opening_balance from public.payment_methods`,
    ]) {
      const e = await expectError(tx, sql);
      assert.equal(e.code, '42501', sql);
    }
    const [p] = await rows(tx, `select cost, suggested_price from public.phones_v`);
    assert.equal(p.cost, null);
    assert.equal(p.suggested_price, 11000);
    const [b] = await rows(tx, `select unit_cost, quantity_remaining from public.accessory_batches_v`);
    assert.equal(b.unit_cost, null);
    assert.equal(b.quantity_remaining, 10);
  });
});

test('cost: owner and employees with can_see_cost read cost through the views', async () => {
  for (const u of [U.ownerA, U.empACost]) {
    const [p] = await asUser(db, u, (tx) => rows(tx, `select cost from public.phones_v`));
    assert.equal(p.cost, 9000, u);
    const [b] = await asUser(db, u, (tx) => rows(tx, `select unit_cost from public.accessory_batches_v`));
    assert.equal(b.unit_cost, 100, u);
  }
});

// ------------------------------------------------------------------
// المحل المقفل (السيناريو 9)
// ------------------------------------------------------------------

test('locked shop: reads allowed, every write rejected (scenario 9)', async () => {
  await asUser(db, U.ownerL, async (tx) => {
    assert.equal((await rows(tx, `select id from public.shops`)).length, 1);
    assert.ok((await rows(tx, `select id from public.payment_methods`)).length > 0);
    let e = await expectError(tx, `insert into public.customers (shop_id, name) values ($1, 'x')`, [S.L]);
    assert.equal(e.code, '42501');
    const r = await tx.query(`update public.payment_methods set is_enabled = false where shop_id = $1`, [S.L]);
    assert.equal(r.affectedRows, 0);
    e = await expectError(tx, `insert into public.payment_methods (shop_id, name, kind) values ($1, 'x', 'app')`, [S.L]);
    assert.equal(e.code, '42501');
    e = await expectError(tx, `insert into public.models (shop_id, brand, name, storage) values ($1, 'a', 'b', 'c')`, [S.L]);
    assert.equal(e.code, '42501');
  });
  assert.equal((await rows(db, `select app.shop_is_writable($1) as w`, [S.L]))[0].w, false);
  assert.equal((await rows(db, `select app.shop_is_writable($1) as w`, [S.A]))[0].w, true);
  assert.equal((await rows(db, `select app.shop_is_writable($1) as w`, [S.B]))[0].w, true);
});

test('locked shop: suspended shop is locked even with a paid subscription', async () => {
  await db.transaction(async (tx) => {
    await tx.query(`update public.shops set status = 'suspended', suspended_reason = 'test' where id = $1`, [S.B]);
    assert.equal((await rows(tx, `select app.shop_is_writable($1) as w`, [S.B]))[0].w, false);
    await tx.rollback();
  });
});

test('shop status: refresh_shop_statuses() syncs the display status from dates', async () => {
  await db.transaction(async (tx) => {
    await tx.query(`select app.refresh_shop_statuses()`);
    const st = Object.fromEntries((await rows(tx, `select id, status from public.shops`)).map((r) => [r.id, r.status]));
    assert.deepEqual(st, { [S.A]: 'trial', [S.B]: 'active', [S.L]: 'expired' });
    await tx.rollback();
  });
});

test('locked shop: support phone is readable for the locked screen', async () => {
  const [r] = await asUser(db, U.empL, (tx) => rows(tx, `select public.platform_support_phone() as p`));
  assert.equal(r.p, '22200000');
});

// ------------------------------------------------------------------
// المالك والبائع: إعدادات وحركات مال
// ------------------------------------------------------------------

test('payment methods: employee sees enabled only; owner sees all and manages them (§2.8)', async () => {
  await asUser(db, U.ownerA, async (tx) => {
    await tx.query(`update public.payment_methods set is_enabled = false where shop_id = $1 and code = 'sedad'`, [S.A]);
    await tx.query(`insert into public.payment_methods (shop_id, name, kind, sort_order) values ($1, 'Click', 'app', 8)`, [S.A]);
    assert.equal((await rows(tx, `select 1 from public.payment_methods`)).length, 9);
    const e = await expectError(tx, `insert into public.payment_methods (shop_id, name, kind) values ($1, 'x', 'debt')`, [S.A]);
    assert.equal(e.code, '42501');
    // المالك يعيد تسمية عنصر افتراضي؛ الرمز يبقى (القسم 11)
    await tx.query(`update public.payment_methods set name = 'كاش' where shop_id = $1 and code = 'cash'`, [S.A]);
    await tx.query(`update public.expense_categories set name = 'فطور' where shop_id = $1 and code = 'lunch'`, [S.A]);
    const [renamed] = await rows(tx, `select code, name from public.payment_methods where shop_id = $1 and name = 'كاش'`, [S.A]);
    assert.deepEqual(renamed, { code: 'cash', name: 'كاش' });
    const e2 = await expectError(tx, `update public.payment_methods set code = 'x' where shop_id = $1 and code = 'cash'`, [S.A]);
    assert.equal(e2.code, '42501', 'code column is not updatable');

    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: U.empA })]);
    const codes = (await rows(tx, `select code from public.payment_methods`)).map((r) => r.code);
    assert.equal(codes.includes('sedad'), false);
    assert.equal(codes.length, 8);
    const r = await tx.query(`update public.payment_methods set is_enabled = true where shop_id = $1`, [S.A]);
    assert.equal(r.affectedRows, 0, 'employee cannot manage payment methods');
  });
});

test('transactions: employee sees own only; owner sees all (§2.2, §5)', async () => {
  const count = async (u) => (await asUser(db, u, (tx) => rows(tx, `select staff_id from public.transactions`))).length;
  assert.equal(await count(U.empB), 1);
  assert.equal(await count(U.ownerB), 2);
});

test('employee can save a new customer', async () => {
  await asUser(db, U.empA, async (tx) => {
    await tx.query(`insert into public.customers (shop_id, phone) values ($1, '22255555')`, [S.A]);
    const e = await expectError(tx, `insert into public.customers (shop_id, phone) values ($1, '22255555')`, [S.B]);
    assert.equal(e.code, '42501');
  });
});

// ------------------------------------------------------------------
// Mauri-Alpha (السيناريو 12)
// ------------------------------------------------------------------

test('Mauri-Alpha cannot read any shop amounts or customers (scenario 12)', async () => {
  await asUser(db, U.admin, async (tx) => {
    for (const t of [
      'phones_v', 'accessory_batches_v', 'sale_items_v', 'customers', 'sales', 'debts',
      'transactions', 'payment_methods', 'expense_categories', 'reconciliations', 'staff', 'stock_movements',
    ]) {
      assert.equal((await rows(tx, `select 1 from public.${t}`)).length, 0, t);
    }
    // لكنها تدير المنصة
    assert.equal((await rows(tx, `select 1 from public.shops`)).length, 3);
    assert.equal((await rows(tx, `select 1 from public.platform_settings`)).length, 1);
    // القائمة العامة عبر الدالة المسجّلة في السجل (المرحلة 10)، لا الكتابة المباشرة (مراجعة المرحلة 12)
    await tx.query(`select public.admin_save_model(null, 'Xiaomi', 'Redmi 13', '128GB')`);
    await expectError(tx, `insert into public.models (shop_id, brand, name, storage) values (null, 'Xiaomi', 'Redmi 14', '128GB')`);
    // ولا ترى الموديلات الخاصة مباشرة (تُعرض لاحقاً بأعداد عبر دالة)
    assert.equal((await rows(tx, `select 1 from public.models where shop_id is not null`)).length, 0);
  });
});

test('permanent shop deletion removes all shop data but keeps subscription payments (§2.16, §11)', async () => {
  await db.transaction(async (tx) => {
    await tx.query(`insert into public.subscription_payments (shop_id, amount, method, months, recorded_by)
                    values ($1, 3000, 'bankily', 1, $2)`, [S.B, U.admin]);
    await tx.query(`delete from public.shops where id = $1`, [S.B]);
    for (const t of ['staff', 'phones', 'customers', 'transactions', 'payment_methods', 'expense_categories']) {
      assert.equal((await rows(tx, `select 1 from public.${t} where shop_id = $1`, [S.B])).length, 0, t);
    }
    assert.equal((await rows(tx, `select 1 from public.subscription_payments where shop_id = $1`, [S.B])).length, 1);
    await tx.rollback();
  });
});

test('shop staff cannot read platform tables', async () => {
  await asUser(db, U.ownerA, async (tx) => {
    for (const t of ['platform_admins', 'platform_settings', 'subscription_payments', 'admin_audit_log']) {
      assert.equal((await rows(tx, `select 1 from public.${t}`)).length, 0, t);
    }
  });
});
