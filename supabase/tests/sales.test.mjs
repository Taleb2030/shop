// اختبارات المرحلة 5: البيع وتقسيم الدفع والدين والمبادلة والضريبة والضمان والوصل، وشراء المستعمل.
// تغطي سيناريوهات القسم 9: 1، 4، 5، 10، 11.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createDb, asUser, expectError, rows } from './support/db.mjs';
import { isValidImei } from '../../packages/core/src/imei.ts';

const U = {
  owner: '00000000-0000-0000-0000-00000000a001',
  emp: '00000000-0000-0000-0000-00000000a002', // بلا can_buy_used
  empBuy: '00000000-0000-0000-0000-00000000a003', // can_buy_used
  ownerSetup: '00000000-0000-0000-0000-00000000b001',
  ownerOther: '00000000-0000-0000-0000-00000000c001',
};
const S = {
  A: '10000000-0000-0000-0000-00000000000a', // بدأ العمل
  SETUP: '10000000-0000-0000-0000-00000000000b',
  OTHER: '10000000-0000-0000-0000-00000000000c',
};
const MODEL = '20000000-0000-0000-0000-000000000001';
const P = {
  p1: '30000000-0000-0000-0000-000000000001', // تكلفة 9000
  p2: '30000000-0000-0000-0000-000000000002', // بلا تكلفة
  p3: '30000000-0000-0000-0000-000000000003', // تكلفة 9000 (للمبادلة)
  setup: '30000000-0000-0000-0000-000000000009',
};
const ACC = {
  cable: '40000000-0000-0000-0000-000000000001',
  charger: '40000000-0000-0000-0000-000000000002', // دفعة بلا تكلفة بعد دفعة بتكلفة
};

function imei(n) {
  const body = String(35000000000000 + n).padStart(14, '0');
  for (let d = 0; d <= 9; d++) if (isValidImei(body + d)) return body + d;
}

let db;
let M; // معرّفات طرق الدفع حسب الرمز

const SALE = `select public.create_sale($1, $2::jsonb, $3::jsonb, $4::jsonb, $5::jsonb, $6::jsonb, $7) as r`;
const sale = ({ client = crypto.randomUUID(), items, payments, customer = null, debt = null, tradeIn = null, note = null }) => [
  client, JSON.stringify(items), JSON.stringify(payments),
  customer && JSON.stringify(customer), debt && JSON.stringify(debt), tradeIn && JSON.stringify(tradeIn), note,
];
const phoneItem = (phone_id, unit_price, extra = {}) => ({ type: 'phone', phone_id, unit_price, ...extra });
const pay = (code, amount, extra = {}) => ({ method_id: M[code], amount, ...extra });

before(async () => {
  db = await createDb();
  await db.exec(`
    insert into auth.users (id) values ('${U.owner}'), ('${U.emp}'), ('${U.empBuy}'), ('${U.ownerSetup}'), ('${U.ownerOther}');
    insert into public.shops (id, name, login_code, owner_name, owner_phone, city, trial_ends_at, monthly_price, started_at) values
      ('${S.A}', 'محل النور', 'nour', 'أحمد', '22211111', 'نواكشوط', now() + interval '30 days', 3000, now() - interval '1 day'),
      ('${S.SETUP}', 'محل الإعداد', 'setup', 'محمد', '22222222', null, now() + interval '30 days', 3000, null),
      ('${S.OTHER}', 'محل آخر', 'other', 'سيدي', '22233333', null, now() + interval '30 days', 3000, now() - interval '1 day');
    insert into public.staff (id, shop_id, display_name, role, can_buy_used, must_change_password, locale) values
      ('${U.owner}',      '${S.A}',     'أحمد', 'owner',    false, false, 'ar'),
      ('${U.emp}',        '${S.A}',     'علي',  'employee', false, false, 'fr'),
      ('${U.empBuy}',     '${S.A}',     'عمر',  'employee', true,  false, 'ar'),
      ('${U.ownerSetup}', '${S.SETUP}', 'محمد', 'owner',    false, false, 'ar'),
      ('${U.ownerOther}', '${S.OTHER}', 'سيدي', 'owner',    false, false, 'ar');
    insert into public.models (id, shop_id, brand, name, storage) values ('${MODEL}', null, 'Apple', 'iPhone 13', '128GB');
    insert into public.phones (id, shop_id, model_id, imei, source, cost, suggested_price, added_by) values
      ('${P.p1}', '${S.A}', '${MODEL}', '${imei(1)}', 'opening', 9000, 11000, '${U.owner}'),
      ('${P.p2}', '${S.A}', '${MODEL}', '${imei(2)}', 'opening', null, 11000, '${U.owner}'),
      ('${P.p3}', '${S.A}', '${MODEL}', '${imei(3)}', 'opening', 9000, 11000, '${U.owner}'),
      ('${P.setup}', '${S.SETUP}', '${MODEL}', '${imei(9)}', 'opening', 9000, 11000, '${U.ownerSetup}');
    insert into public.accessories (id, shop_id, name, category, suggested_price) values
      ('${ACC.cable}',   '${S.A}', 'كابل Type-C', 'كابلات', 250),
      ('${ACC.charger}', '${S.A}', 'شاحن',        'شواحن',  500);
    insert into public.accessory_batches (shop_id, accessory_id, quantity_initial, quantity_remaining, unit_cost, received_at, added_by) values
      ('${S.A}', '${ACC.cable}',   10, 10, 100,  '2026-01-01', '${U.owner}'),
      ('${S.A}', '${ACC.cable}',   20, 20, 150,  '2026-02-01', '${U.owner}'),
      ('${S.A}', '${ACC.charger}',  2,  2, 300,  '2026-01-01', '${U.owner}'),
      ('${S.A}', '${ACC.charger}',  5,  5, null, '2026-02-01', '${U.owner}');
  `);
  M = Object.fromEntries((await rows(db, `select code, id from public.payment_methods where shop_id = $1`, [S.A])).map((r) => [r.code, r.id]));
});

// ------------------------------------------------------------------
// السيناريو 1: تقسيم الدفع مع دين
// ------------------------------------------------------------------

test('scenario 1: phone 10,000 = 4,000 cash + 3,000 Bankily + 3,000 debt', async () => {
  await asUser(db, U.emp, async (tx) => {
    const [{ r }] = await rows(tx, SALE, sale({
      items: [phoneItem(P.p1, 10000)],
      payments: [pay('cash', 4000), pay('bankily', 3000, { reference_no: 'TX123' }), pay('debt', 3000)],
      customer: { name: 'سالم', phone: '22244444' },
      debt: { due_date: '2099-12-31', note: 'يسدد آخر الشهر' },
    }));
    assert.equal(r.receipt_no, 1);
    assert.equal(r.duplicate, false);

    const [s] = await rows(tx, `select total, status, staff_id from public.sales where id = $1`, [r.sale_id]);
    assert.deepEqual(s, { total: 10000, status: 'completed', staff_id: U.emp });
    assert.equal((await rows(tx, `select status from public.phones where id = $1`, [P.p1]))[0].status, 'sold');

    const pays = await rows(tx, `select pm.code, t.amount, t.type, t.direction, t.reference_no from public.transactions t
                                 join public.payment_methods pm on pm.id = t.payment_method_id where t.sale_id = $1 order by pm.sort_order`, [r.sale_id]);
    assert.deepEqual(pays.map((p) => [p.code, p.amount, p.type, p.direction]), [
      ['cash', 4000, 'sale_payment', 'in'], ['bankily', 3000, 'sale_payment', 'in'], ['debt', 3000, 'sale_payment', 'in'],
    ]);
    assert.equal(pays[1].reference_no, 'TX123');

    const [d] = await rows(tx, `select kind, amount, remaining, status, due_date::text, note from public.debts where sale_id = $1`, [r.sale_id]);
    assert.deepEqual(d, { kind: 'sale', amount: 3000, remaining: 3000, status: 'open', due_date: '2099-12-31', note: 'يسدد آخر الشهر' });

    const moves = await rows(tx, `select kind, quantity from public.stock_movements where sale_id = $1`, [r.sale_id]);
    assert.deepEqual(moves, [{ kind: 'sale', quantity: -1 }]);
  });
  // التكلفة نُسخت لحظة البيع (يراها المالك)
  await asUser(db, U.owner, async (tx) => {
    await tx.query(SALE, sale({ items: [phoneItem(P.p1, 10000)], payments: [pay('cash', 10000)] }));
    const [i] = await rows(tx, `select cost, unit_price from public.sale_items_v where phone_id = $1`, [P.p1]);
    assert.deepEqual(i, { cost: 9000, unit_price: 10000 });
  });
});

test('debt sale needs a customer name; phone-only customer is not enough (§2.8)', async () => {
  await asUser(db, U.owner, async (tx) => {
    for (const customer of [null, { phone: '22255555' }, { name: '  ' }]) {
      const e = await expectError(tx, SALE, sale({ items: [phoneItem(P.p1, 10000)], payments: [pay('cash', 7000), pay('debt', 3000)], customer }));
      assert.match(e.message, /customer_name_required/, JSON.stringify(customer));
    }
  });
});

test('payments must equal the sale total; nothing is saved otherwise', async () => {
  await asUser(db, U.owner, async (tx) => {
    let e = await expectError(tx, SALE, sale({ items: [phoneItem(P.p1, 10000)], payments: [pay('cash', 9000)] }));
    assert.match(e.message, /payments_mismatch/);
    e = await expectError(tx, SALE, sale({ items: [phoneItem(P.p1, 10000)], payments: [pay('cash', 5000), pay('cash', 5000)] }));
    assert.match(e.message, /duplicate_payment_method/);
    e = await expectError(tx, SALE, sale({ items: [phoneItem(P.p1, 10000)], payments: [pay('loan_offset', 10000)] }));
    assert.match(e.message, /invalid_payment_method/);
    e = await expectError(tx, SALE, sale({ items: [phoneItem(P.p1, 10000)], payments: [{ method_id: M.cash }] }));
    assert.match(e.message, /invalid_amount/);
    assert.equal((await rows(tx, `select 1 from public.sales`)).length, 0);
    assert.equal((await rows(tx, `select status from public.phones where id = $1`, [P.p1]))[0].status, 'in_stock');
    // العدّاد لم يتقدم
    const [{ r }] = await rows(tx, SALE, sale({ items: [phoneItem(P.p1, 10000)], payments: [pay('cash', 10000)] }));
    assert.equal(r.receipt_no, 1);
  });
});

test('disabled payment methods cannot be used', async () => {
  await db.transaction(async (tx) => {
    await tx.query(`update public.payment_methods set is_enabled = false where id = $1`, [M.sedad]);
    await tx.query(`update public.staff set active_device_id = 'test-device-0000000001'`);
    await tx.exec('set local role authenticated');
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: U.owner })]);
    await tx.query(`select set_config('request.headers', $1, true)`, [JSON.stringify({ 'x-device-id': 'test-device-0000000001' })]);
    const e = await expectError(tx, SALE, sale({ items: [phoneItem(P.p1, 10000)], payments: [pay('sedad', 10000)] }));
    assert.match(e.message, /invalid_payment_method/);
    await tx.rollback();
  });
});

// ------------------------------------------------------------------
// السيناريو 4: الإكسسوارات من أقدم دفعة
// ------------------------------------------------------------------

test('scenario 4: 10 cables at 100 then 20 at 150; selling 12 costs 1,300 (oldest batch first)', async () => {
  await asUser(db, U.owner, async (tx) => {
    const [{ r }] = await rows(tx, SALE, sale({
      items: [{ type: 'accessory', accessory_id: ACC.cable, quantity: 12, unit_price: 250 }],
      payments: [pay('cash', 3000)],
    }));
    const [i] = await rows(tx, `select id, quantity, unit_price, cost from public.sale_items_v where sale_id = $1`, [r.sale_id]);
    assert.deepEqual({ q: i.quantity, p: i.unit_price, c: i.cost }, { q: 12, p: 250, c: 1300 });
    const parts = await rows(tx, `select quantity, unit_cost from public.sale_item_batches_v where sale_item_id = $1 order by unit_cost`, [i.id]);
    assert.deepEqual(parts, [{ quantity: 10, unit_cost: 100 }, { quantity: 2, unit_cost: 150 }]);
    const left = await rows(tx, `select quantity_remaining from public.accessory_batches_v where accessory_id = $1 order by received_at`, [ACC.cable]);
    assert.deepEqual(left.map((b) => b.quantity_remaining), [0, 18]);
    const moves = await rows(tx, `select quantity from public.stock_movements where sale_id = $1 order by quantity`, [r.sale_id]);
    assert.deepEqual(moves.map((m) => m.quantity), [-10, -2]);
  });
});

test('accessory line partly from a batch without cost is entirely «without cost» (§11.6)', async () => {
  await asUser(db, U.owner, async (tx) => {
    const [{ r }] = await rows(tx, SALE, sale({
      items: [{ type: 'accessory', accessory_id: ACC.charger, quantity: 3, unit_price: 500 }],
      payments: [pay('cash', 1500)],
    }));
    const [i] = await rows(tx, `select cost from public.sale_items_v where sale_id = $1`, [r.sale_id]);
    assert.equal(i.cost, null);
    // 2 من الدفعة الأولى (بتكلفة)، فيبقى 1 بلا تكلفة يكفي لبيعة بتكلفة معروفة؟ لا: الدفعة الأولى نفدت
    const left = await rows(tx, `select quantity_remaining from public.accessory_batches_v where accessory_id = $1 order by received_at`, [ACC.charger]);
    assert.deepEqual(left.map((b) => b.quantity_remaining), [0, 4]);
  });
  // بيعة من دفعة بتكلفة فقط: التكلفة معروفة
  await asUser(db, U.owner, async (tx) => {
    const [{ r }] = await rows(tx, SALE, sale({
      items: [{ type: 'accessory', accessory_id: ACC.charger, quantity: 2, unit_price: 500 }],
      payments: [pay('cash', 1000)],
    }));
    assert.equal((await rows(tx, `select cost from public.sale_items_v where sale_id = $1`, [r.sale_id]))[0].cost, 600);
  });
});

test('not enough accessories in stock is rejected', async () => {
  await asUser(db, U.owner, async (tx) => {
    const e = await expectError(tx, SALE, sale({
      items: [{ type: 'accessory', accessory_id: ACC.cable, quantity: 31, unit_price: 250 }],
      payments: [pay('cash', 7750)],
    }));
    assert.match(e.message, /insufficient_stock: كابل Type-C/);
  });
});

// ------------------------------------------------------------------
// السيناريو 5: المبادلة
// ------------------------------------------------------------------

const TRADE = { model_id: MODEL, imei: imei(50), color: 'أسود', condition_note: 'البطارية 80%' };

test('scenario 5: old phone worth 5,000 + 6,000 cash for a phone at 11,000 costing 9,000', async () => {
  await asUser(db, U.empBuy, async (tx) => {
    const [{ r }] = await rows(tx, SALE, sale({
      items: [phoneItem(P.p3, 11000)],
      payments: [pay('trade_in', 5000), pay('cash', 6000)],
      tradeIn: TRADE,
    }));
    const [s] = await rows(tx, `select total from public.sales where id = $1`, [r.sale_id]);
    assert.equal(s.total, 11000, 'the new phone at its full price');
    const [old] = await rows(tx, `select source, condition, condition_note, color, status from public.phones_v where imei = $1`, [imei(50)]);
    assert.deepEqual(old, { source: 'trade_in', condition: 'used', condition_note: 'البطارية 80%', color: 'أسود', status: 'in_stock' });
    const moves = await rows(tx, `select kind, quantity from public.stock_movements where sale_id = $1 order by kind`, [r.sale_id]);
    assert.deepEqual(moves, [{ kind: 'sale', quantity: -1 }, { kind: 'trade_in', quantity: 1 }]);
  });
  await asUser(db, U.owner, async (tx) => {
    await tx.query(SALE, sale({ items: [phoneItem(P.p3, 11000)], payments: [pay('trade_in', 5000), pay('cash', 6000)], tradeIn: TRADE }));
    const [old] = await rows(tx, `select cost from public.phones_v where imei = $1`, [imei(50)]);
    assert.equal(old.cost, 5000, 'the old phone enters stock at its value as cost');
    const [i] = await rows(tx, `select unit_price - cost as profit from public.sale_items_v where phone_id = $1`, [P.p3]);
    assert.equal(i.profit, 2000);
  });
});

test('trade-in needs can_buy_used, the old phone details, and a valid IMEI not in stock', async () => {
  await asUser(db, U.emp, async (tx) => {
    const e = await expectError(tx, SALE, sale({ items: [phoneItem(P.p3, 11000)], payments: [pay('trade_in', 5000), pay('cash', 6000)], tradeIn: TRADE }));
    assert.match(e.message, /forbidden/);
  });
  await asUser(db, U.owner, async (tx) => {
    let e = await expectError(tx, SALE, sale({ items: [phoneItem(P.p3, 11000)], payments: [pay('trade_in', 5000), pay('cash', 6000)] }));
    assert.match(e.message, /trade_in_required/);
    e = await expectError(tx, SALE, sale({ items: [phoneItem(P.p3, 11000)], payments: [pay('trade_in', 5000), pay('cash', 6000)], tradeIn: { ...TRADE, imei: imei(1) } }));
    assert.match(e.message, /imei_in_stock/);
    e = await expectError(tx, SALE, sale({ items: [phoneItem(P.p3, 11000)], payments: [pay('cash', 11000)], tradeIn: TRADE }));
    assert.match(e.message, /trade_in_payment_required/);
  });
});

// ------------------------------------------------------------------
// الضريبة والضمان
// ------------------------------------------------------------------

test('phone tax paid by the shop goes out of the chosen method (§2.8)', async () => {
  await asUser(db, U.owner, async (tx) => {
    const [{ r }] = await rows(tx, SALE, sale({
      items: [phoneItem(P.p1, 10000, { tax: 500, tax_method_id: M.cash, warranty_until: '2099-06-30' })],
      payments: [pay('cash', 10000)],
    }));
    const [t] = await rows(tx, `select type, direction, amount, payment_method_id from public.transactions where sale_id = $1 and type = 'phone_tax'`, [r.sale_id]);
    assert.deepEqual(t, { type: 'phone_tax', direction: 'out', amount: 500, payment_method_id: M.cash });
    const [i] = await rows(tx, `select tax, warranty_until::text, unit_price - cost - tax as profit from public.sale_items_v where sale_id = $1`, [r.sale_id]);
    assert.deepEqual(i, { tax: 500, warranty_until: '2099-06-30', profit: 500 });

    let e = await expectError(tx, SALE, sale({ items: [phoneItem(P.p2, 10000, { tax: 500 })], payments: [pay('cash', 10000)] }));
    assert.match(e.message, /tax_method_required/);
    e = await expectError(tx, SALE, sale({ items: [phoneItem(P.p2, 10000, { tax: 500, tax_method_id: M.debt })], payments: [pay('cash', 10000)] }));
    assert.match(e.message, /tax_method_required/, 'tax is real money, not debt');
    e = await expectError(tx, SALE, sale({ items: [phoneItem(P.p2, 10000, { warranty_until: '2020-01-01' })], payments: [pay('cash', 10000)] }));
    assert.match(e.message, /invalid_warranty/);
  });
});

// ------------------------------------------------------------------
// السيناريو 10 و11
// ------------------------------------------------------------------

test('scenario 10: a phone cannot be sold twice', async () => {
  await asUser(db, U.owner, async (tx) => {
    await tx.query(SALE, sale({ items: [phoneItem(P.p1, 10000)], payments: [pay('cash', 10000)] }));
    const e = await expectError(tx, SALE, sale({ items: [phoneItem(P.p1, 10000)], payments: [pay('cash', 10000)] }));
    assert.match(e.message, new RegExp(`phone_not_in_stock: ${imei(1)}`));
    const e2 = await expectError(tx, SALE, sale({ items: [phoneItem(P.p2, 1), phoneItem(P.p2, 1)], payments: [pay('cash', 2)] }));
    assert.match(e2.message, /duplicate_phone/);
  });
});

test('scenario 11: the same sale sent twice is recorded once', async () => {
  await asUser(db, U.owner, async (tx) => {
    const client = crypto.randomUUID();
    const args = sale({ client, items: [phoneItem(P.p1, 10000)], payments: [pay('cash', 10000)] });
    const [{ r: first }] = await rows(tx, SALE, args);
    const [{ r: second }] = await rows(tx, SALE, args);
    assert.equal(second.duplicate, true);
    assert.equal(second.sale_id, first.sale_id);
    assert.equal((await rows(tx, `select 1 from public.sales`)).length, 1);
    assert.equal((await rows(tx, `select 1 from public.transactions`)).length, 1);
  });
});

test('receipt numbers are sequential per shop; no selling in setup mode', async () => {
  await asUser(db, U.owner, async (tx) => {
    const nos = [];
    for (const id of [P.p1, P.p2]) nos.push((await rows(tx, SALE, sale({ items: [phoneItem(id, 100)], payments: [pay('cash', 100)] })))[0].r.receipt_no);
    nos.push((await rows(tx, SALE, sale({ items: [{ type: 'accessory', accessory_id: ACC.cable, quantity: 1, unit_price: 250 }], payments: [pay('cash', 250)] })))[0].r.receipt_no);
    assert.deepEqual(nos, [1, 2, 3]);
  });
  await asUser(db, U.ownerSetup, async (tx) => {
    const methods = Object.fromEntries((await rows(tx, `select code, id from public.payment_methods`)).map((r) => [r.code, r.id]));
    const e = await expectError(tx, SALE, sale({ items: [phoneItem(P.setup, 100)], payments: [{ method_id: methods.cash, amount: 100 }] }));
    assert.match(e.message, /shop_not_started/);
  });
});

// ------------------------------------------------------------------
// الوصل
// ------------------------------------------------------------------

test('get_receipt: everything the receipt needs, in the seller\'s language, without cost', async () => {
  await asUser(db, U.emp, async (tx) => {
    const [{ r }] = await rows(tx, SALE, sale({
      items: [phoneItem(P.p1, 10000, { warranty_until: '2099-03-01' }), { type: 'accessory', accessory_id: ACC.cable, quantity: 2, unit_price: 250 }],
      payments: [pay('cash', 7500), pay('debt', 3000)],
      customer: { name: 'سالم' },
    }));
    const [{ rc }] = await rows(tx, `select public.get_receipt($1) as rc`, [r.sale_id]);
    assert.equal(rc.sale.receipt_no, 1);
    assert.equal(rc.sale.total, 10500);
    assert.deepEqual(rc.shop, { name: 'محل النور', phone: '22211111', city: 'نواكشوط' });
    assert.deepEqual(rc.staff, { display_name: 'علي', locale: 'fr' });
    assert.equal(rc.customer.name, 'سالم');
    assert.deepEqual(rc.items.map((i) => [i.kind, i.label, i.quantity, i.line_total, i.warranty_until]), [
      ['phone', 'Apple iPhone 13 128GB', 1, 10000, '2099-03-01'],
      ['accessory', 'كابل Type-C', 2, 500, null],
    ]);
    assert.equal(rc.items[0].imei, imei(1));
    assert.deepEqual(rc.payments.map((p) => [p.code, p.amount]), [['cash', 7500], ['debt', 3000]]);
    assert.equal(rc.debt_remaining, 3000);
    assert.equal(JSON.stringify(rc).includes('cost'), false);
  });
});

test('get_receipt: another shop cannot read it; any seller of the shop can (payments included)', async () => {
  let saleId;
  await db.transaction(async (tx) => {
    await tx.query(`update public.staff set active_device_id = 'test-device-0000000001'`);
    await tx.exec('set local role authenticated');
    await tx.query(`select set_config('request.headers', $1, true)`, [JSON.stringify({ 'x-device-id': 'test-device-0000000001' })]);
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: U.owner })]);
    saleId = (await rows(tx, SALE, sale({ items: [phoneItem(P.p1, 10000)], payments: [pay('cash', 10000)] })))[0].r.sale_id;

    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: U.emp })]);
    const [{ rc }] = await rows(tx, `select public.get_receipt($1) as rc`, [saleId]);
    assert.equal(rc.payments.length, 1, 'payments shown even though the seller cannot read the owner\'s transactions');

    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: U.ownerOther })]);
    assert.match((await expectError(tx, `select public.get_receipt($1)`, [saleId])).message, /not_found/);
    await tx.rollback();
  });
});

test('attach_customer: «save customer» after the receipt; a phone number is enough (§2.8)', async () => {
  await asUser(db, U.emp, async (tx) => {
    const [{ r }] = await rows(tx, SALE, sale({ items: [phoneItem(P.p1, 10000)], payments: [pay('cash', 10000)] }));
    await tx.query(`select public.attach_customer($1, null, null, '22266666')`, [r.sale_id]);
    const [{ rc }] = await rows(tx, `select public.get_receipt($1) as rc`, [r.sale_id]);
    assert.deepEqual(rc.customer, { name: null, phone: '22266666' });
    assert.match((await expectError(tx, `select public.attach_customer($1, null, 'x', null)`, [r.sale_id])).message, /customer_already_set/);
  });
});

test('recent_sales: newest first, no cost', async () => {
  await asUser(db, U.owner, async (tx) => {
    await tx.query(SALE, sale({ items: [phoneItem(P.p1, 100)], payments: [pay('cash', 100)] }));
    await tx.query(SALE, sale({ items: [phoneItem(P.p2, 200)], payments: [pay('cash', 200)] }));
    const list = await rows(tx, `select receipt_no, total, staff_name, items_count from public.recent_sales()`);
    assert.deepEqual(list.map((s) => s.receipt_no), [2, 1]);
    assert.equal(list[0].staff_name, 'أحمد');
  });
});

// ------------------------------------------------------------------
// شراء هاتف مستعمل (القسم 2.9)
// ------------------------------------------------------------------

const BUY = `select public.buy_used_phone($1, $2, $3, null, 'أبيض', 'خدش بسيط', $4, $5, null, $6::jsonb, null) as r`;

test('buy_used_phone: enters stock at what was paid; money leaves the chosen method; no profit', async () => {
  await asUser(db, U.empBuy, async (tx) => {
    const client = crypto.randomUUID();
    const [{ r }] = await rows(tx, BUY, [client, MODEL, imei(60), 6000, M.cash, JSON.stringify({ name: 'بائع الهاتف' })]);
    const [p] = await rows(tx, `select source, condition, status, color from public.phones_v where id = $1`, [r.phone_id]);
    assert.deepEqual(p, { source: 'customer_purchase', condition: 'used', status: 'in_stock', color: 'أبيض' });
    const [t] = await rows(tx, `select type, direction, amount from public.transactions where client_id = $1`, [client]);
    assert.deepEqual(t, { type: 'used_phone_purchase', direction: 'out', amount: 6000 });
    assert.equal((await rows(tx, BUY, [client, MODEL, imei(60), 6000, M.cash, null]))[0].r.duplicate, true);
    assert.equal((await rows(tx, `select 1 from public.phones where imei = $1`, [imei(60)])).length, 1);
  });
  await asUser(db, U.owner, async (tx) => {
    const [{ r }] = await rows(tx, BUY, [crypto.randomUUID(), MODEL, imei(61), 6000, M.cash, null]);
    assert.equal((await rows(tx, `select cost from public.phones_v where id = $1`, [r.phone_id]))[0].cost, 6000);
    assert.match((await expectError(tx, BUY, [crypto.randomUUID(), MODEL, imei(62), 6000, M.debt, null])).message, /invalid_payment_method/);
  });
  await asUser(db, U.emp, async (tx) => {
    assert.match((await expectError(tx, BUY, [crypto.randomUUID(), MODEL, imei(63), 6000, M.cash, null])).message, /forbidden/);
  });
});
