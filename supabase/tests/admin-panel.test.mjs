// اختبارات المرحلة 10: لوحة Mauri-Alpha كاملة.
// المرجع: القسم 2.16، 2.17، 5، 11.2، 11.4، و11.13.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createDb, asUser, asServiceRole, actAs, expectError, rows } from './support/db.mjs';
import { isValidImei } from '../../packages/core/src/imei.ts';

const ADMIN = '00000000-0000-0000-0000-00000000d001';
const U = {
  owner: '00000000-0000-0000-0000-00000000c001',
  emp: '00000000-0000-0000-0000-00000000c002',
  owner2: '00000000-0000-0000-0000-00000000c003',
  owner3: '00000000-0000-0000-0000-00000000c004',
};
const SHOP = '10000000-0000-0000-0000-0000000000d1'; // نشط، فيه بيانات
const TRIAL = '10000000-0000-0000-0000-0000000000d2'; // تجربة تنتهي بعد 5 أيام، خامل
const EXPIRED = '10000000-0000-0000-0000-0000000000d3'; // منتهٍ
const MODEL = '20000000-0000-0000-0000-0000000000d1';
const PHONE = '30000000-0000-0000-0000-0000000000d1';
const PHONE2 = '30000000-0000-0000-0000-0000000000d2';
const CABLE = '40000000-0000-0000-0000-0000000000d1';
const BATCH = '60000000-0000-0000-0000-0000000000d1';

function imei(n) {
  const body = String(35200000000000 + n).padStart(14, '0');
  for (let d = 0; d <= 9; d++) if (isValidImei(body + d)) return body + d;
}

let db;
let M;
let C;
const id = () => crypto.randomUUID();
const one = async (tx, sql, params) => (await rows(tx, sql, params))[0];
const asAdmin = (fn) => asUser(db, ADMIN, fn, { claimDevices: false });
const days = (a, b) => Math.round((new Date(a) - new Date(b)) / 86400000);

before(async () => {
  db = await createDb();
  await db.exec(`
    insert into auth.users (id, email) values ('${ADMIN}', 'admin@mauri-alpha.test'), ('${U.owner}', null), ('${U.emp}', null),
      ('${U.owner2}', null), ('${U.owner3}', null);
    insert into public.platform_admins (user_id) values ('${ADMIN}');
    insert into public.shops (id, name, login_code, owner_name, owner_phone, city, status, trial_ends_at, paid_until, monthly_price, created_at) values
      ('${SHOP}', 'محل النور', 'nour', 'أحمد', '22211111', 'نواكشوط', 'active', now() - interval '20 days', now() + interval '3 days', 3000, now() - interval '50 days'),
      ('${TRIAL}', 'محل الأمل', 'amal', 'سيدي', '22222222', null, 'trial', now() + interval '5 days', null, 2500, now()),
      ('${EXPIRED}', 'محل قديم', 'old', 'محمد', '22233333', null, 'expired', now() - interval '2 days', null, 2000, now() - interval '40 days');
    insert into public.staff (id, shop_id, display_name, role, can_see_cost, must_change_password, last_login_at) values
      ('${U.owner}',  '${SHOP}',    'أحمد', 'owner',    true,  false, now() - interval '30 days'),
      ('${U.emp}',    '${SHOP}',    'علي',  'employee', false, false, null),
      ('${U.owner2}', '${TRIAL}',   'سيدي', 'owner',    true,  false, now() - interval '10 days'),
      ('${U.owner3}', '${EXPIRED}', 'محمد', 'owner',    true,  false, null);
    insert into public.models (id, shop_id, brand, name, storage) values ('${MODEL}', null, 'Apple', 'iPhone 13', '128GB');
    insert into public.models (shop_id, brand, name, storage) values
      ('${SHOP}', 'Samsung', 'A15', '128GB'), ('${TRIAL}', 'samsung', 'a15', '128gb'), ('${TRIAL}', 'Tecno', 'Spark 20', '256GB');
    insert into public.phones (id, shop_id, model_id, imei, source, cost, added_by, created_at) values
      ('${PHONE}',  '${SHOP}', '${MODEL}', '${imei(1)}', 'opening', 9000, '${U.owner}', now() - interval '30 days'),
      ('${PHONE2}', '${SHOP}', '${MODEL}', '${imei(2)}', 'opening', 9000, '${U.owner}', now() - interval '30 days');
    insert into public.accessories (id, shop_id, name, category) values ('${CABLE}', '${SHOP}', 'كابل', 'كابلات');
    insert into public.accessory_batches (id, shop_id, accessory_id, quantity_initial, quantity_remaining, unit_cost, received_at, added_by)
    values ('${BATCH}', '${SHOP}', '${CABLE}', 10, 10, 100, now() - interval '30 days', '${U.owner}');
    update public.payment_methods set opening_balance = 10000 where shop_id = '${SHOP}' and code = 'cash';
    update public.shops set started_at = now() - interval '40 days' where id = '${SHOP}';
    insert into public.subscription_payments (shop_id, amount, method, months, paid_at, recorded_by) values
      ('${SHOP}', 3000, 'cash', 1, now() - interval '400 days', '${ADMIN}');
  `);
  M = Object.fromEntries((await rows(db, `select code, id from public.payment_methods where shop_id = $1`, [SHOP])).map((r) => [r.code, r.id]));
  C = Object.fromEntries((await rows(db, `select code, id from public.expense_categories where shop_id = $1`, [SHOP])).map((r) => [r.code, r.id]));
});

const ADMIN_CALLS = [
  [`select public.admin_dashboard()`],
  [`select public.admin_shop($1)`, [SHOP]],
  [`select * from public.admin_shops()`],
  [`select public.admin_update_shop($1, 'x', 'y', '22211111', null, 1)`, [SHOP]],
  [`select public.admin_record_payment($1, 3000, 1, 'cash', null)`, [SHOP]],
  [`select public.admin_suspend_shop($1, 'x')`, [SHOP]],
  [`select public.admin_reactivate_shop($1)`, [SHOP]],
  [`select public.admin_release_device($1)`, [U.emp]],
  [`select public.admin_set_deletion_request($1, true)`, [SHOP]],
  [`select public.admin_shop_models()`],
  [`select public.admin_promote_model('Samsung', 'A15', '128GB')`],
  [`select public.admin_save_model(null, 'X', 'Y', '64GB')`],
  [`select public.admin_set_model_active($1, false)`, [MODEL]],
  [`select public.admin_update_settings(3000, 14, '22299999')`],
  [`select public.admin_audit()`],
];

test('every panel function refuses shop users; service-role-only functions refuse the panel', async () => {
  await asUser(db, U.owner, async (tx) => {
    for (const [sql, params] of ADMIN_CALLS) {
      assert.match((await expectError(tx, sql, params)).message, /forbidden/, sql);
    }
  });
  await asAdmin(async (tx) => {
    for (const sql of [
      `select public.admin_finish_owner_reset($1, $2)`,
      `select public.admin_shop_owner($1, $2)`,
    ]) {
      assert.match((await expectError(tx, sql, [ADMIN, SHOP])).message, /permission denied/, sql);
    }
    assert.match((await expectError(tx, `select public.admin_delete_shop($1, $2, 'nour', true)`, [ADMIN, SHOP])).message, /permission denied/);
  });
});

test('dashboard: counts by status, expiring this week, revenue and new shops this month, idle shops', async () => {
  await asAdmin(async (tx) => {
    await tx.query(`select public.admin_record_payment($1, 2500, 1, 'bankily', null)`, [EXPIRED]);
    const { d } = await one(tx, `select public.admin_dashboard() as d`);
    assert.deepEqual(d.by_status, { active: 2, trial: 1, expired: 0, suspended: 0 });
    // نور تنتهي بعد 3 أيام، والأمل بعد 5 أيام (تجربة). المحل القديم دفع فصار ينتهي بعد شهر.
    assert.deepEqual(d.expiring.map((s) => s.name), ['محل النور', 'محل الأمل']);
    assert.equal(d.expiring[0].owner_phone, '22211111');
    assert.equal(Number(d.revenue_month), 2500, 'the 400-day-old payment is not this month');
    assert.ok(d.new_month.some((s) => s.name === 'محل الأمل'));
    assert.ok(!d.new_month.some((s) => s.name === 'محل النور'));
    // آخر نشاط: النور 30 يوماً (دخول + هاتف)، الأمل 10 أيام (دخول)، والقديم بلا نشاط → كلها خاملة
    assert.deepEqual(d.idle.map((s) => s.name).sort(), ['محل الأمل', 'محل النور', 'محل قديم'].sort());
  });
  // نشاط اليوم في النور (بيعة) يُخرجه من الخاملة: الجلسة المفتوحة تُحسب نشاطاً
  await asUser(db, U.owner, async (tx) => {
    await tx.query(`select public.create_sale($1, $2::jsonb, $3::jsonb, null, null, null, null)`,
      [id(), JSON.stringify([{ type: 'phone', phone_id: PHONE, unit_price: 10000 }]), JSON.stringify([{ method_id: M.cash, amount: 10000 }])]);
    await tx.exec('reset role');
    await actAs(tx, ADMIN);
    await tx.exec('set local role authenticated');
    const { d } = await one(tx, `select public.admin_dashboard() as d`);
    assert.ok(!d.idle.some((s) => s.name === 'محل النور'));
  });
});

test('shop page: data, payments, activity as counts only (no money, no customer names), staff for support', async () => {
  await asUser(db, U.owner, async (tx) => {
    await tx.query(`select public.create_sale($1, $2::jsonb, $3::jsonb, $4::jsonb, null, null, null)`,
      [id(), JSON.stringify([{ type: 'phone', phone_id: PHONE, unit_price: 12345 }]),
        JSON.stringify([{ method_id: M.cash, amount: 2345 }, { method_id: M.debt, amount: 10000 }]), JSON.stringify({ name: 'زبون سري' })]);
    await tx.exec('reset role');
    await actAs(tx, ADMIN);
    await tx.exec('set local role authenticated');
    const { s } = await one(tx, `select public.admin_shop($1) as s`, [SHOP]);
    assert.equal(s.shop.login_code, 'nour');
    assert.equal(s.shop.status, 'active');
    assert.deepEqual({ ...s.activity, last_activity: undefined }, {
      sales_this_month: 1, sales_last_month: 0, active_staff: 1, phones_in_stock: 1, started: true, last_activity: undefined,
    });
    assert.deepEqual(s.staff.map((x) => [x.display_name, x.role]), [['أحمد', 'owner'], ['علي', 'employee']]);
    const text = JSON.stringify(s);
    assert.ok(!text.includes('زبون سري'), 'no customer names');
    assert.ok(!text.includes('12345') && !text.includes('2345'), 'no shop amounts');
    assert.equal(s.payments.length, 1);
  });
});

test('edit shop data: name, owner, phone, city, price; login code never changes; logged', async () => {
  await asAdmin(async (tx) => {
    await tx.query(`select public.admin_update_shop($1, ' محل النور الجديد ', 'أحمد سالم', '22299999', '', 3500)`, [SHOP]);
    assert.deepEqual(await one(tx, `select name, owner_name, owner_phone, city, monthly_price, login_code from public.shops where id = $1`, [SHOP]),
      { name: 'محل النور الجديد', owner_name: 'أحمد سالم', owner_phone: '22299999', city: null, monthly_price: 3500, login_code: 'nour' });
    for (const [args, err] of [
      [['', 'a', '22299999', null, 1], /invalid_shop_name/],
      [['x', '', '22299999', null, 1], /invalid_owner_name/],
      [['x', 'a', '2229999', null, 1], /invalid_owner_phone/],
      [['x', 'a', '22299999', null, -1], /invalid_monthly_price/],
    ]) {
      assert.match((await expectError(tx, `select public.admin_update_shop($1, $2, $3, $4, $5, $6)`, [SHOP, ...args])).message, err);
    }
    const log = await one(tx, `select action, details from public.admin_audit_log where action = 'update_shop'`);
    assert.equal(log.details.before.name, 'محل النور');
    assert.equal(log.details.after.monthly_price, 3500);
  });
});

test('payment extends the subscription from the last end date if still ahead, otherwise from today (11.13)', async () => {
  await asAdmin(async (tx) => {
    const end = async (shop) => (await one(tx, `select paid_until, status from public.shops where id = $1`, [shop]));
    const now = (await one(tx, `select now() as n`)).n;

    // تجربة باقٍ منها 5 أيام + شهر
    const r = (await one(tx, `select public.admin_record_payment($1, 2500, 1, 'cash', ' أول دفعة ') as r`, [TRIAL])).r;
    let e = await end(TRIAL);
    const expected = new Date(now); expected.setUTCDate(expected.getUTCDate() + 5); expected.setUTCMonth(expected.getUTCMonth() + 1);
    assert.ok(Math.abs(days(e.paid_until, expected)) <= 1, `trial: ${e.paid_until}`);
    assert.equal(e.status, 'active');
    assert.equal(new Date(r.paid_until).getTime(), new Date(e.paid_until).getTime());

    // اشتراك نشط ينتهي بعد 3 أيام + 2 شهرين
    await tx.query(`select public.admin_record_payment($1, 6000, 2, 'bankily', null)`, [SHOP]);
    e = await end(SHOP);
    const exp2 = new Date(now); exp2.setUTCDate(exp2.getUTCDate() + 3); exp2.setUTCMonth(exp2.getUTCMonth() + 2);
    assert.ok(Math.abs(days(e.paid_until, exp2)) <= 1);

    // منتهٍ منذ يومين → من اليوم + 1 شهر، ويُفتح فوراً
    await tx.query(`select public.admin_record_payment($1, 2000, 1, 'sedad', null)`, [EXPIRED]);
    e = await end(EXPIRED);
    const exp3 = new Date(now); exp3.setUTCMonth(exp3.getUTCMonth() + 1);
    assert.ok(Math.abs(days(e.paid_until, exp3)) <= 1);
    assert.equal(e.status, 'active');
    assert.equal((await one(tx, `select app.shop_is_writable($1) as w`, [EXPIRED])).w, true);

    for (const [args, err] of [
      [[0, 1, 'cash'], /invalid_amount/], [[100, 0, 'cash'], /invalid_months/], [[100, 37, 'cash'], /invalid_months/],
      [[100, 1, 'visa'], /invalid_method/],
    ]) {
      assert.match((await expectError(tx, `select public.admin_record_payment($1, $2, $3, $4, null)`, [SHOP, ...args])).message, err);
    }
    const pays = await rows(tx, `select amount, method, note, recorded_by from public.subscription_payments where shop_id = $1`, [TRIAL]);
    assert.deepEqual(pays, [{ amount: 2500, method: 'cash', note: 'أول دفعة', recorded_by: ADMIN }]);
    assert.equal((await one(tx, `select count(*)::int as n from public.admin_audit_log where action = 'record_payment'`)).n, 3);
  });
});

test('suspend with a reason locks the shop; payment keeps it suspended; reactivation returns to the date-based status', async () => {
  await asAdmin(async (tx) => {
    assert.match((await expectError(tx, `select public.admin_suspend_shop($1, '  ')`, [SHOP])).message, /reason_required/);
    await tx.query(`select public.admin_suspend_shop($1, 'لم يدفع')`, [SHOP]);
    assert.deepEqual(await one(tx, `select status, suspended_reason from public.shops where id = $1`, [SHOP]), { status: 'suspended', suspended_reason: 'لم يدفع' });
    assert.equal((await one(tx, `select app.shop_is_writable($1) as w`, [SHOP])).w, false);
    await tx.query(`select public.admin_record_payment($1, 3000, 1, 'cash', null)`, [SHOP]);
    assert.equal((await one(tx, `select status from public.shops where id = $1`, [SHOP])).status, 'suspended');

    await tx.query(`select public.admin_reactivate_shop($1)`, [SHOP]);
    assert.deepEqual(await one(tx, `select status, suspended_reason from public.shops where id = $1`, [SHOP]), { status: 'active', suspended_reason: null });
    assert.match((await expectError(tx, `select public.admin_reactivate_shop($1)`, [SHOP])).message, /not_suspended/);
    // التجربة المنتهية تعود «منتهٍ»
    await tx.query(`select public.admin_suspend_shop($1, 'x')`, [EXPIRED]);
    await tx.query(`select public.admin_reactivate_shop($1)`, [EXPIRED]);
    assert.equal((await one(tx, `select status from public.shops where id = $1`, [EXPIRED])).status, 'expired');
  });
});

test('support: release one person\'s device (and login lock); owner password reset finish forces a change', async () => {
  await asServiceRole(db, async (tx) => {
    await tx.query(`update public.staff set active_device_id = 'dev-owner-00000000001', failed_login_count = 4, locked_until = now() + interval '10 minutes' where id = $1`, [U.owner]);
    await tx.query(`update public.staff set active_device_id = 'dev-emp-0000000000001' where id = $1`, [U.emp]);
    await tx.exec('reset role');
    await actAs(tx, ADMIN, null);
    await tx.exec('set local role authenticated');
    await tx.query(`select public.admin_release_device($1)`, [U.owner]);
    await tx.exec('reset role');
    const st = await rows(tx, `select id, active_device_id, failed_login_count, locked_until from public.staff where id = any ($1) order by display_name`, [[U.owner, U.emp]]);
    assert.deepEqual(st.find((x) => x.id === U.owner), { id: U.owner, active_device_id: null, failed_login_count: 0, locked_until: null });
    assert.equal(st.find((x) => x.id === U.emp).active_device_id, 'dev-emp-0000000000001', 'only that person');
    const log = await one(tx, `select shop_id, details from public.admin_audit_log where action = 'release_device'`);
    assert.equal(log.shop_id, SHOP);
    assert.equal(log.details.staff_name, 'أحمد');

    await tx.exec('set local role service_role');
    assert.match((await expectError(tx, `select public.admin_shop_owner($1, $2)`, [U.owner, SHOP])).message, /forbidden/);
    assert.equal((await one(tx, `select public.admin_shop_owner($1, $2) as o`, [ADMIN, SHOP])).o, U.owner);
    await tx.query(`update public.staff set active_device_id = 'dev-owner-00000000002' where id = $1`, [U.owner]);
    await tx.query(`select public.admin_finish_owner_reset($1, $2)`, [ADMIN, SHOP]);
    assert.deepEqual(await one(tx, `select must_change_password, active_device_id from public.staff where id = $1`, [U.owner]),
      { must_change_password: true, active_device_id: null });
  });
});

test('permanent deletion: only after the owner asked, with the Excel copy and the login code; payments and log stay', async () => {
  await asUser(db, U.owner, async (tx) => {
    // محل مليء بالبيانات: بيع بدين، وسداد، وإرجاع، ومصروف، ومطابقة، وجرد، وتعديل تكلفة، ودين افتتاحي، وسلفة
    const r = (await one(tx, `select public.create_sale($1, $2::jsonb, $3::jsonb, $4::jsonb, null, null, null) as r`,
      [id(), JSON.stringify([{ type: 'phone', phone_id: PHONE, unit_price: 10000 }, { type: 'accessory', accessory_id: CABLE, quantity: 2, unit_price: 300 }]),
        JSON.stringify([{ method_id: M.cash, amount: 5600 }, { method_id: M.debt, amount: 5000 }]), JSON.stringify({ name: 'سالم' })])).r;
    const customer = (await one(tx, `select customer_id from public.sales where id = $1`, [r.sale_id])).customer_id;
    await tx.query(`select public.record_debt_payment($1, $2, 1000, $3, null, null)`, [id(), customer, M.cash]);
    const item = (await one(tx, `select id from public.sale_items where sale_id = $1 and accessory_id is not null`, [r.sale_id])).id;
    await tx.query(`select public.process_return($1, $2, $3::jsonb, $4, null)`, [id(), r.sale_id, JSON.stringify([{ sale_item_id: item, quantity: 1 }]), M.cash]);
    await tx.query(`select public.record_expense($1, $2, $3::jsonb, null, null)`, [id(), C.rent, JSON.stringify([{ method_id: M.cash, amount: 700 }])]);
    await tx.query(`select public.reconcile($1, $2::jsonb, null)`, [id(), JSON.stringify([{ method_id: M.cash, actual: 1 }])]);
    const sheet = (await one(tx, `select public.stock_count_sheet() as s`)).s;
    await tx.query(`select public.stock_count($1, $2::text[], $3::uuid[], $4::jsonb, null)`,
      [id(), [], sheet.phones.map((p) => p.id), JSON.stringify(sheet.accessories.map((a) => ({ accessory_id: a.id, expected: a.expected, counted: 0 })))]);
    await tx.query(`select public.edit_cost($1, null, 8000)`, [PHONE]);
    await tx.query(`select public.add_opening_debt(null, 'قديم', null, 500, null, null)`);
    await tx.query(`select public.record_loan($1, 300, $2, null, $3, null, null)`, [id(), M.cash, U.emp]);

    await tx.exec('reset role');
    await actAs(tx, ADMIN, null);
    await tx.exec('set local role authenticated');
    await tx.query(`select public.admin_record_payment($1, 3000, 1, 'cash', null)`, [SHOP]);

    await tx.exec('reset role');
    await tx.exec('set local role service_role');
    const del = `select public.admin_delete_shop($1, $2, $3, $4) as u`;
    assert.match((await expectError(tx, del, [ADMIN, SHOP, 'nour', true])).message, /deletion_not_requested/);

    await tx.exec('reset role');
    await tx.exec('set local role authenticated');
    await tx.query(`select public.admin_set_deletion_request($1, true)`, [SHOP]);
    await tx.exec('reset role');
    await tx.exec('set local role service_role');

    assert.match((await expectError(tx, del, [ADMIN, SHOP, 'nour', false])).message, /export_required/);
    assert.match((await expectError(tx, del, [ADMIN, SHOP, 'amal', true])).message, /login_code_mismatch/);
    assert.match((await expectError(tx, del, [U.owner, SHOP, 'nour', true])).message, /forbidden/);
    const { u } = await one(tx, del, [ADMIN, SHOP, ' NOUR ', true]);
    assert.deepEqual([...u].sort(), [U.owner, U.emp].sort());

    await tx.exec('reset role');
    for (const table of ['shops', 'staff', 'phones', 'sales', 'sale_items', 'transactions', 'debts', 'customers', 'stock_movements',
      'stock_counts', 'stock_count_items', 'cost_edits', 'payment_methods', 'expense_categories', 'accessories', 'accessory_batches',
      'sale_returns', 'reconciliations']) {
      const col = table === 'shops' ? 'id' : 'shop_id';
      assert.equal((await one(tx, `select count(*)::int as n from public.${table} where ${col} = $1`, [SHOP])).n, 0, table);
    }
    assert.equal((await one(tx, `select count(*)::int as n from public.models where shop_id = $1`, [SHOP])).n, 0);
    assert.equal((await one(tx, `select count(*)::int as n from public.subscription_payments where shop_id = $1`, [SHOP])).n, 2, 'payments stay');
    const log = await one(tx, `select details from public.admin_audit_log where action = 'delete_shop'`);
    assert.equal(log.details.login_code, 'nour');
    // باقي المحلات لم تُمس
    assert.equal((await one(tx, `select count(*)::int as n from public.shops`)).n, 2);
  });
});

test('deletion request can be cancelled', async () => {
  await asAdmin(async (tx) => {
    await tx.query(`select public.admin_set_deletion_request($1, true)`, [TRIAL]);
    const first = (await one(tx, `select deletion_requested_at from public.shops where id = $1`, [TRIAL])).deletion_requested_at;
    assert.ok(first);
    await tx.query(`select public.admin_set_deletion_request($1, false)`, [TRIAL]);
    assert.equal((await one(tx, `select deletion_requested_at from public.shops where id = $1`, [TRIAL])).deletion_requested_at, null);
    assert.deepEqual((await rows(tx, `select action from public.admin_audit_log order by created_at`)).map((r) => r.action),
      ['deletion_requested', 'deletion_request_cancelled']);
  });
});

test('models: shop-added list with shop counts (no shop names); promote without merging; manage the global list', async () => {
  await asAdmin(async (tx) => {
    const { m } = await one(tx, `select public.admin_shop_models() as m`);
    assert.deepEqual(m.map((x) => [x.brand.toLowerCase(), x.name.toLowerCase(), x.storage, x.shops, x.in_global]),
      [['samsung', 'a15', '128GB', 2, false], ['tecno', 'spark 20', '256GB', 1, false]]);
    assert.ok(!JSON.stringify(m).includes('محل'), 'counts only');

    const promoted = (await one(tx, `select public.admin_promote_model('Samsung', 'A15', '128gb') as id`)).id;
    assert.equal((await one(tx, `select shop_id, storage from public.models where id = $1`, [promoted])).storage, '128GB');
    await tx.exec('reset role'); // اللوحة لا تقرأ موديلات المحلات مباشرة
    assert.equal((await one(tx, `select count(*)::int as n from public.models where shop_id is not null and lower(name) = 'a15'`)).n, 2, 'shop copies stay');
    await tx.exec('set local role authenticated');
    assert.match((await expectError(tx, `select public.admin_promote_model('samsung', 'a15', '128GB')`)).message, /model_exists/);
    assert.match((await expectError(tx, `select public.admin_promote_model('Nokia', '3310', '1GB')`)).message, /not_found/);
    assert.equal((await one(tx, `select public.admin_shop_models() as m`)).m[0].in_global, true);

    const added = (await one(tx, `select public.admin_save_model(null, ' Xiaomi ', 'Redmi 13', '128gb') as id`)).id;
    await tx.query(`select public.admin_save_model($1, 'Xiaomi', 'Redmi 13C', '128GB')`, [added]);
    assert.equal((await one(tx, `select name from public.models where id = $1`, [added])).name, 'Redmi 13C');
    assert.match((await expectError(tx, `select public.admin_save_model(null, 'apple', 'iphone 13', '128gb')`)).message, /model_exists/);
    assert.match((await expectError(tx, `select public.admin_save_model(null, '', 'x', '1GB')`)).message, /model_fields_required/);
    // موديل محل لا يُعدَّل من هنا
    await tx.exec('reset role');
    const shopModel = (await one(tx, `select id from public.models where shop_id = $1 limit 1`, [TRIAL])).id;
    await tx.exec('set local role authenticated');
    assert.match((await expectError(tx, `select public.admin_save_model($1, 'a', 'b', '1GB')`, [shopModel])).message, /not_found/);

    await tx.query(`select public.admin_set_model_active($1, false)`, [MODEL]);
    assert.equal((await one(tx, `select is_active from public.models where id = $1`, [MODEL])).is_active, false);
    assert.deepEqual((await rows(tx, `select action from public.admin_audit_log order by created_at`)).map((r) => r.action),
      ['promote_model', 'add_model', 'edit_model', 'hide_model']);
  });
});

test('settings: default price, trial days, support phone (shown on the locked screen); validated and logged', async () => {
  await asAdmin(async (tx) => {
    await tx.query(`select public.admin_update_settings(3000, 14, '22299999')`);
    assert.deepEqual(await one(tx, `select default_monthly_price, default_trial_days, support_phone from public.platform_settings`),
      { default_monthly_price: 3000, default_trial_days: 14, support_phone: '22299999' });
    assert.match((await expectError(tx, `select public.admin_update_settings(3000, 14, '1234')`)).message, /invalid_support_phone/);
    assert.match((await expectError(tx, `select public.admin_update_settings(-1, 14, null)`)).message, /invalid_monthly_price/);
    assert.match((await expectError(tx, `select public.admin_update_settings(1, -1, null)`)).message, /invalid_trial_days/);
  });
  await asUser(db, U.owner, async (tx) => {
    assert.equal((await one(tx, `select public.platform_support_phone() as p`)).p, null, 'rolled back');
  });
});

test('audit log: who, what, when, which shop; filter by shop; deleted shops keep their name', async () => {
  await asAdmin(async (tx) => {
    await tx.query(`select public.admin_suspend_shop($1, 'x')`, [TRIAL]);
    await tx.query(`select public.admin_update_settings(1000, 7, null)`);
    let { a } = await one(tx, `select public.admin_audit() as a`);
    assert.deepEqual(a.map((x) => x.action), ['update_settings', 'suspend_shop']);
    assert.equal(a[1].shop_name, 'محل الأمل');
    assert.equal(a[1].admin_email, 'admin@mauri-alpha.test');
    ({ a } = await one(tx, `select public.admin_audit($1) as a`, [TRIAL]));
    assert.deepEqual(a.map((x) => x.action), ['suspend_shop']);
  });
});

test('review fix: the panel cannot bypass the audit log with direct writes', async () => {
  await asAdmin(async (tx) => {
    assert.match((await expectError(tx, `update public.platform_settings set support_phone = '22200000'`)).message, /permission denied/);
    assert.match((await expectError(tx, `insert into public.models (shop_id, brand, name, storage) values (null, 'X', 'Y', '1GB')`)).message, /row-level security/);
    assert.equal((await rows(tx, `update public.models set name = 'x' where id = $1 returning id`, [MODEL])).length, 0);
    // والدوال المسجَّلة تعمل
    await tx.query(`select public.admin_update_settings(3000, 14, '22200000')`);
    await tx.query(`select public.admin_save_model(null, 'X', 'Y', '1GB')`);
    assert.equal((await one(tx, `select count(*)::int as n from public.admin_audit_log`)).n, 2);
  });
});
