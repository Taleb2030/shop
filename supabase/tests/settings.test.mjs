// اختبارات المرحلة 9: البائعون، والإعدادات، وطرق الدفع، والموديلات الخاصة، والتصدير.
// المرجع: القسم 2.1، 2.2، 2.8، 2.16، و11.12.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createDb, asUser, asServiceRole, actAs, expectError, rows } from './support/db.mjs';
import { isValidImei } from '../../packages/core/src/imei.ts';

const U = {
  owner: '00000000-0000-0000-0000-00000000b001',
  emp: '00000000-0000-0000-0000-00000000b002',
  old: '00000000-0000-0000-0000-00000000b003', // بائع موقوف
  fresh: '00000000-0000-0000-0000-00000000b004', // حساب Auth جديد لبائع جديد
  other: '00000000-0000-0000-0000-00000000b009', // مالك محل آخر
};
const SHOP = '10000000-0000-0000-0000-00000000000b';
const OTHER = '10000000-0000-0000-0000-00000000000c';
const MODEL = '20000000-0000-0000-0000-00000000b001';
const PRIVATE = '20000000-0000-0000-0000-00000000b002';
const PHONE = '30000000-0000-0000-0000-00000000b001';

function imei(n) {
  const body = String(35100000000000 + n).padStart(14, '0');
  for (let d = 0; d <= 9; d++) if (isValidImei(body + d)) return body + d;
}

let db;
let M;
const id = () => crypto.randomUUID();
const one = async (tx, sql, params) => (await rows(tx, sql, params))[0];

async function asSuper(tx, sql, params = []) {
  await tx.exec('reset role');
  await tx.query(sql, params);
  await tx.exec('set local role authenticated');
}

before(async () => {
  db = await createDb();
  await db.exec(`
    insert into auth.users (id) values ('${U.owner}'), ('${U.emp}'), ('${U.old}'), ('${U.fresh}'), ('${U.other}');
    insert into public.shops (id, name, login_code, owner_name, owner_phone, trial_ends_at, monthly_price, started_at) values
      ('${SHOP}',  'محل النور', 'nour', 'أحمد', '22211111', now() + interval '60 days', 3000, null),
      ('${OTHER}', 'محل آخر',  'other', 'سيدي', '22233333', now() + interval '60 days', 3000, now() - interval '10 days');
    insert into public.staff (id, shop_id, display_name, role, can_see_cost, is_active, must_change_password) values
      ('${U.owner}', '${SHOP}',  'أحمد', 'owner',    false, true,  false),
      ('${U.emp}',   '${SHOP}',  'Ali',  'employee', false, true,  false),
      ('${U.old}',   '${SHOP}',  'محمد', 'employee', false, false, false),
      ('${U.other}', '${OTHER}', 'سيدي', 'owner',    false, true,  false);
    insert into public.models (id, shop_id, brand, name, storage) values
      ('${MODEL}', null, 'Apple', 'iPhone 13', '128GB'),
      ('${PRIVATE}', '${SHOP}', 'Samsong', 'A15', '128GB');
    insert into public.phones (id, shop_id, model_id, imei, source, cost, added_by) values
      ('${PHONE}', '${SHOP}', '${PRIVATE}', '${imei(1)}', 'opening', 4000, '${U.owner}');
    insert into public.customers (shop_id, name) values ('${OTHER}', 'زبون محل آخر');
    update public.payment_methods set opening_balance = 3000 where shop_id = '${SHOP}' and code = 'sedad';
    update public.shops set started_at = now() - interval '10 days' where id = '${SHOP}';
  `);
  M = Object.fromEntries((await rows(db, `select code, id from public.payment_methods where shop_id = $1`, [SHOP])).map((r) => [r.code, r.id]));
});

// ------------------------------------------------------------------
// البائعون
// ------------------------------------------------------------------

test('create staff: owner only, unique name (case, spaces, and stopped staff count), forced password change', async () => {
  await asUser(db, U.emp, async (tx) => {
    assert.match((await expectError(tx, `select public.prepare_create_staff('سالم')`)).message, /forbidden/);
  });
  await asUser(db, U.owner, async (tx) => {
    const { r } = await one(tx, `select public.prepare_create_staff('  سالم  ') as r`);
    assert.equal(r.login_code, 'nour');
    for (const name of ['ali', '  ALI ', 'محمد', 'أحمد']) {
      assert.match((await expectError(tx, `select public.prepare_create_staff($1)`, [name])).message, /staff_name_taken/, name);
    }
    assert.match((await expectError(tx, `select public.prepare_create_staff('   ')`)).message, /invalid_staff_name/);
    assert.match((await expectError(tx, `select public.prepare_create_staff($1)`, ['x'.repeat(41)])).message, /invalid_staff_name/);
    // الخطوة الثانية لـ service role فقط
    assert.match((await expectError(tx, `select public.finish_create_staff($1, $2, 'سالم', true, false)`, [U.owner, U.fresh])).message, /permission denied/);
  });

  await asServiceRole(db, async (tx) => {
    // من ليس مالكاً لا يُنشئ بائعاً حتى عبر الخطوة الثانية
    assert.match((await expectError(tx, `select public.finish_create_staff($1, $2, 'سالم', true, false)`, [U.emp, U.fresh])).message, /forbidden/);
    assert.match((await expectError(tx, `select public.finish_create_staff($1, $2, 'ALI', true, false)`, [U.owner, U.fresh])).message, /staff_name_taken/);
    await tx.query(`select public.finish_create_staff($1, $2, ' سالم   ولد ', true, false)`, [U.owner, U.fresh]);
    const s = await one(tx, `select shop_id, display_name, role, can_see_cost, can_buy_used, must_change_password, is_active from public.staff where id = $1`, [U.fresh]);
    assert.deepEqual(s, { shop_id: SHOP, display_name: 'سالم ولد', role: 'employee', can_see_cost: true, can_buy_used: false,
      must_change_password: true, is_active: true });
  });
});

test('update staff: rename and permissions; the owner renames himself but keeps his permissions', async () => {
  await asUser(db, U.owner, async (tx) => {
    await tx.query(`select public.update_staff($1, 'Ali Salem', true, true)`, [U.emp]);
    assert.deepEqual(await one(tx, `select display_name, can_see_cost, can_buy_used from public.staff where id = $1`, [U.emp]),
      { display_name: 'Ali Salem', can_see_cost: true, can_buy_used: true });
    // نفس الاسم بحروف مختلفة لنفس البائع: مسموح
    await tx.query(`select public.update_staff($1, 'ALI SALEM', true, true)`, [U.emp]);
    assert.match((await expectError(tx, `select public.update_staff($1, 'محمد', true, true)`, [U.emp])).message, /staff_name_taken/);

    await tx.query(`select public.update_staff($1, 'أحمد ولد محمد', false, false)`, [U.owner]);
    const o = await one(tx, `select display_name, role from public.staff where id = $1`, [U.owner]);
    assert.deepEqual(o, { display_name: 'أحمد ولد محمد', role: 'owner' });
    assert.equal(await one(tx, `select app.can($1, 'view_cost') as c`, [U.owner]).then((r) => r.c), true);

    // بائع محل آخر
    assert.match((await expectError(tx, `select public.update_staff($1, 'x', true, true)`, [U.other])).message, /not_found/);
  });
  await asUser(db, U.emp, async (tx) => {
    assert.match((await expectError(tx, `select public.update_staff($1, 'علي', true, true)`, [U.emp])).message, /forbidden/);
  });
});

test('stop staff: signed out at once, hidden from the login list, cannot write; then reactivated', async () => {
  await asUser(db, U.owner, async (tx) => {
    assert.match((await expectError(tx, `select public.set_staff_active($1, false)`, [U.owner])).message, /forbidden/);
    await tx.query(`select public.set_staff_active($1, false)`, [U.emp]);
    await tx.exec('reset role'); // active_device_id لا يُقرأ من التطبيق
    assert.deepEqual(await one(tx, `select is_active, active_device_id from public.staff where id = $1`, [U.emp]),
      { is_active: false, active_device_id: null });
    await tx.exec('set local role authenticated');
    const list = await rows(tx, `select display_name from public.get_shop_login_list('nour')`);
    assert.ok(!list.some((r) => r.display_name === 'Ali'));

    await actAs(tx, U.emp);
    assert.equal((await one(tx, `select public.my_session() as s`)).s, null);
    assert.match((await expectError(tx, `select public.record_service($1, 1000, $2, null, null, null, null)`, [id(), M.cash])).message, /not_authenticated/);

    await actAs(tx, U.owner);
    await tx.query(`select public.set_staff_active($1, true)`, [U.emp]);
    assert.equal((await one(tx, `select is_active from public.staff where id = $1`, [U.emp])).is_active, true);
  });
});

test('reset staff password: owner only, for employees; forces a change, signs out, clears the login lock', async () => {
  await asUser(db, U.owner, async (tx) => {
    await tx.query(`select public.prepare_reset_staff_password($1)`, [U.emp]);
    assert.match((await expectError(tx, `select public.prepare_reset_staff_password($1)`, [U.owner])).message, /forbidden/);
    assert.match((await expectError(tx, `select public.prepare_reset_staff_password($1)`, [U.other])).message, /not_found/);
  });
  await asUser(db, U.emp, async (tx) => {
    assert.match((await expectError(tx, `select public.prepare_reset_staff_password($1)`, [U.old])).message, /forbidden/);
  });
  await asServiceRole(db, async (tx) => {
    await tx.query(`update public.staff set active_device_id = 'dev-emp-000000000001', failed_login_count = 5, locked_until = now() + interval '5 minutes' where id = $1`, [U.emp]);
    assert.match((await expectError(tx, `select public.finish_reset_staff_password($1, $2)`, [U.other, U.emp])).message, /not_found/);
    await tx.query(`select public.finish_reset_staff_password($1, $2)`, [U.owner, U.emp]);
    assert.deepEqual(
      await one(tx, `select must_change_password, active_device_id, failed_login_count, locked_until from public.staff where id = $1`, [U.emp]),
      { must_change_password: true, active_device_id: null, failed_login_count: 0, locked_until: null });
  });
});

test('a locked shop cannot manage staff or settings', async () => {
  await asUser(db, U.owner, async (tx) => {
    await asSuper(tx, `update public.shops set trial_ends_at = now() - interval '1 day' where id = $1`, [SHOP]);
    assert.match((await expectError(tx, `select public.prepare_create_staff('جديد')`)).message, /shop_locked/);
    assert.match((await expectError(tx, `select public.set_staff_active($1, false)`, [U.emp])).message, /shop_locked/);
    assert.match((await expectError(tx, `select public.set_debt_overdue_days(10)`)).message, /shop_locked/);
    const r = await rows(tx, `update public.payment_methods set is_enabled = false where id = $1 returning id`, [M.sedad]);
    assert.equal(r.length, 0, 'RLS: no write in a locked shop');
  });
  await asServiceRole(db, async (tx) => {
    await tx.query(`update public.shops set trial_ends_at = now() - interval '1 day' where id = $1`, [SHOP]);
    assert.match((await expectError(tx, `select public.finish_create_staff($1, $2, 'جديد', false, false)`, [U.owner, U.fresh])).message, /shop_locked/);
  });
});

// ------------------------------------------------------------------
// الإعدادات
// ------------------------------------------------------------------

test('debt overdue days: owner only, 1 to 365', async () => {
  await asUser(db, U.owner, async (tx) => {
    await tx.query(`select public.set_debt_overdue_days(45)`);
    assert.equal((await one(tx, `select debt_overdue_days from public.shops where id = $1`, [SHOP])).debt_overdue_days, 45);
    for (const d of [0, 366, null]) {
      assert.match((await expectError(tx, `select public.set_debt_overdue_days($1)`, [d])).message, /invalid_days/);
    }
  });
  await asUser(db, U.emp, async (tx) => {
    assert.match((await expectError(tx, `select public.set_debt_overdue_days(10)`)).message, /forbidden/);
  });
});

test('payment methods: debt and trade-in can be hidden, loan offset and customer credit cannot; names are required', async () => {
  await asUser(db, U.owner, async (tx) => {
    await tx.query(`update public.payment_methods set is_enabled = false where id = any ($1)`, [[M.debt, M.trade_in]]);
    for (const code of ['loan_offset', 'customer_credit']) {
      assert.match((await expectError(tx, `update public.payment_methods set is_enabled = false where id = $1`, [M[code]])).message,
        /payment_method_cannot_be_hidden/, code);
    }
    // البيع بدين بعد إخفائه مرفوض
    assert.match((await expectError(tx,
      `select public.create_sale($1, $2::jsonb, $3::jsonb, $4::jsonb, null, null, null)`,
      [id(), JSON.stringify([{ type: 'phone', phone_id: PHONE, unit_price: 5000 }]),
        JSON.stringify([{ method_id: M.debt, amount: 5000 }]), JSON.stringify({ name: 'سالم' })])).message, /invalid_payment_method/);

    // إضافة طريقة: الاسم إجباري ويُنظَّف
    assert.match((await expectError(tx, `insert into public.payment_methods (shop_id, name, kind, sort_order) values ($1, '  ', 'app', 20)`, [SHOP])).message, /invalid_name/);
    const [added] = await rows(tx, `insert into public.payment_methods (shop_id, name, kind, sort_order) values ($1, '  Click   Pay ', 'app', 20) returning name`, [SHOP]);
    assert.equal(added.name, 'Click Pay');
    // إعادة تسمية الافتراضي، ثم الرجوع إلى الترجمة بمسح الاسم
    await tx.query(`update public.payment_methods set name = 'صندوق' where id = $1`, [M.cash]);
    await tx.query(`update public.payment_methods set name = '' where id = $1`, [M.cash]);
    assert.equal((await one(tx, `select name from public.payment_methods where id = $1`, [M.cash])).name, null);
    // الطرق الافتراضية لا تُحذف ولا يتغير نوعها
    assert.match((await expectError(tx, `insert into public.payment_methods (shop_id, name, kind, sort_order) values ($1, 'دين 2', 'debt', 21)`, [SHOP])).message, /row-level security/);
  });
  await asUser(db, U.emp, async (tx) => {
    const r = await rows(tx, `update public.payment_methods set is_enabled = false where id = $1 returning id`, [M.cash]);
    assert.equal(r.length, 0);
  });
});

test('a hidden money method keeps its balance; the owner can still transfer or withdraw from it, not into it', async () => {
  await asUser(db, U.owner, async (tx) => {
    await tx.query(`update public.payment_methods set is_enabled = false where id = $1`, [M.sedad]);
    const bal = async () => Number((await one(tx, `select app.method_balance($1) as b`, [M.sedad])).b);
    assert.equal(await bal(), 3000);

    assert.match((await expectError(tx, `select public.owner_money_move($1, 'transfer', 500, $2, $3, null)`, [id(), M.cash, M.sedad])).message, /invalid_payment_method/);
    assert.match((await expectError(tx, `select public.owner_money_move($1, 'deposit', 500, null, $2, null)`, [id(), M.sedad])).message, /invalid_payment_method/);
    await tx.query(`select public.owner_money_move($1, 'transfer', 2000, $2, $3, null)`, [id(), M.sedad, M.cash]);
    await tx.query(`select public.owner_money_move($1, 'withdrawal', 1000, $2, null, null)`, [id(), M.sedad]);
    assert.equal(await bal(), 0);
    // البائع لا يستعمل الطريقة المخفية
    await actAs(tx, U.emp);
    assert.match((await expectError(tx, `select public.record_service($1, 1000, $2, null, null, null, null)`, [id(), M.sedad])).message, /invalid_payment_method/);
  });
});

test('expense categories: hide, rename, add; employee cannot', async () => {
  await asUser(db, U.owner, async (tx) => {
    await tx.query(`update public.expense_categories set is_enabled = false where shop_id = $1 and code = 'lunch'`, [SHOP]);
    const [c] = await rows(tx, `insert into public.expense_categories (shop_id, name, sort_order) values ($1, ' صيانة ', 20) returning name`, [SHOP]);
    assert.equal(c.name, 'صيانة');
    assert.match((await expectError(tx, `insert into public.expense_categories (shop_id, name, sort_order) values ($1, null, 21)`, [SHOP])).message, /invalid_name/);

    await actAs(tx, U.emp);
    const visible = await rows(tx, `select code from public.expense_categories where code = 'lunch'`);
    assert.equal(visible.length, 0, 'employee sees enabled categories only');
    assert.match((await expectError(tx, `insert into public.expense_categories (shop_id, name, sort_order) values ($1, 'x', 22)`, [SHOP])).message, /row-level security/);
  });
});

test('private models: the owner fixes the name (shown everywhere) or hides it; employees cannot; global models untouched', async () => {
  await asUser(db, U.owner, async (tx) => {
    await tx.query(`update public.models set brand = 'Samsung' where id = $1`, [PRIVATE]);
    const { label } = await one(tx, `select m.brand || ' ' || m.name as label from public.phones_v p join public.models m on m.id = p.model_id where p.id = $1`, [PHONE]);
    assert.equal(label, 'Samsung A15');
    await tx.query(`update public.models set is_active = false where id = $1`, [PRIVATE]);
    // الهاتف الموجود يبقى ويُباع عادياً
    await tx.query(`select public.create_sale($1, $2::jsonb, $3::jsonb, null, null, null, null)`,
      [id(), JSON.stringify([{ type: 'phone', phone_id: PHONE, unit_price: 5000 }]), JSON.stringify([{ method_id: M.cash, amount: 5000 }])]);
    const r = await rows(tx, `update public.models set name = 'x' where id = $1 returning id`, [MODEL]);
    assert.equal(r.length, 0, 'global list belongs to Mauri-Alpha');
  });
  await asUser(db, U.emp, async (tx) => {
    const r = await rows(tx, `update public.models set brand = 'X' where id = $1 returning id`, [PRIVATE]);
    assert.equal(r.length, 0);
  });
});

// ------------------------------------------------------------------
// التصدير
// ------------------------------------------------------------------

test('export: owner only, own shop only, with costs; still works when the subscription has ended', async () => {
  await asUser(db, U.emp, async (tx) => {
    assert.match((await expectError(tx, `select public.export_data()`)).message, /forbidden/);
  });
  await asUser(db, U.owner, async (tx) => {
    await tx.query(`select public.create_sale($1, $2::jsonb, $3::jsonb, $4::jsonb, null, null, null)`,
      [id(), JSON.stringify([{ type: 'phone', phone_id: PHONE, unit_price: 5000 }]),
        JSON.stringify([{ method_id: M.cash, amount: 2000 }, { method_id: M.debt, amount: 3000 }]), JSON.stringify({ name: 'سالم' })]);
    await asSuper(tx, `update public.shops set trial_ends_at = now() - interval '1 day' where id = $1`, [SHOP]);

    const { d } = await one(tx, `select public.export_data() as d`);
    assert.equal(d.shop.login_code, 'nour');
    assert.deepEqual(d.phones.map((p) => [p.imei, p.cost, p.status, p.model]), [[imei(1), 4000, 'sold', 'Samsong A15 128GB']]);
    assert.deepEqual(d.sale_items.map((i) => [i.unit_price, i.cost]), [[5000, 4000]]);
    assert.deepEqual(d.debts.map((x) => [x.kind, x.debtor, x.amount, x.receipt_no]), [['sale', 'سالم', 3000, 1]]);
    assert.ok(d.customers.every((c) => c.name !== 'زبون محل آخر'), 'no data from another shop');
    assert.deepEqual(d.staff.map((s) => s.name), ['أحمد', 'Ali', 'محمد']);
    const cash = d.balances.find((b) => b.code === 'cash');
    assert.equal(cash.balance, 2000);
    for (const key of ['phone_costs', 'accessories', 'batches', 'sales', 'returns', 'transactions', 'reconciliations', 'counts', 'cost_edits']) {
      assert.ok(Array.isArray(d[key]), key);
    }
  });
});
