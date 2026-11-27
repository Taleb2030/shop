// اختبارات المرحلة 6: السداد ورصيد الزبون، والإرجاع، والإلغاء.
// تغطي سيناريوهات القسم 9: 2، 3، 4 (الإرجاع)، 7، 13، 17.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createDb, asUser, actAs, expectError, rows, TEST_DEVICE } from './support/db.mjs';
import { isValidImei } from '../../packages/core/src/imei.ts';

const U = {
  owner: '00000000-0000-0000-0000-00000000a001',
  emp: '00000000-0000-0000-0000-00000000a002', // can_buy_used
  emp2: '00000000-0000-0000-0000-00000000a003',
};
const SHOP = '10000000-0000-0000-0000-00000000000a';
const MODEL = '20000000-0000-0000-0000-000000000001';
const P = {
  p1: '30000000-0000-0000-0000-000000000001', // تكلفة 9000
  p2: '30000000-0000-0000-0000-000000000002', // تكلفة 9000
  p3: '30000000-0000-0000-0000-000000000003', // تكلفة 9000
};
const CABLE = '40000000-0000-0000-0000-000000000001';
const CUST = '50000000-0000-0000-0000-000000000001';

function imei(n) {
  const body = String(35000000000000 + n).padStart(14, '0');
  for (let d = 0; d <= 9; d++) if (isValidImei(body + d)) return body + d;
}

let db;
let M;

const SALE = `select public.create_sale($1, $2::jsonb, $3::jsonb, $4::jsonb, $5::jsonb, $6::jsonb, null) as r`;
async function sell(tx, { items, payments, customer = null, tradeIn = null }) {
  const [{ r }] = await rows(tx, SALE, [crypto.randomUUID(), JSON.stringify(items), JSON.stringify(payments),
    customer && JSON.stringify(customer), null, tradeIn && JSON.stringify(tradeIn)]);
  return r.sale_id;
}
const phone = (id, price, extra = {}) => ({ type: 'phone', phone_id: id, unit_price: price, ...extra });
const pay = (code, amount) => ({ method_id: M[code], amount });

const PAY = `select public.record_debt_payment($1, $2, $3, $4, null, null) as r`;
const RETURN = `select public.process_return($1, $2, $3::jsonb, $4, null) as r`;
async function itemsOf(tx, saleId) {
  return rows(tx, `select id, quantity, phone_id, accessory_id from public.sale_items where sale_id = $1 order by (phone_id is null), id`, [saleId]);
}
async function giveBack(tx, saleId, items, method = M.cash, client = crypto.randomUUID()) {
  const [{ r }] = await rows(tx, RETURN, [client, saleId, JSON.stringify(items), method]);
  return r;
}

/** تشغيل استعلامات كمالك قاعدة البيانات داخل نفس الـ transaction (لتعديل التواريخ في الاختبار). */
async function asSuper(tx, fn) {
  await tx.exec('reset role');
  await fn();
  await tx.exec('set local role authenticated');
}

before(async () => {
  db = await createDb();
  await db.exec(`
    insert into auth.users (id) values ('${U.owner}'), ('${U.emp}'), ('${U.emp2}');
    insert into public.shops (id, name, login_code, owner_name, owner_phone, trial_ends_at, monthly_price, started_at)
    values ('${SHOP}', 'محل النور', 'nour', 'أحمد', '22211111', now() + interval '60 days', 3000, now() - interval '40 days');
    insert into public.staff (id, shop_id, display_name, role, can_buy_used, must_change_password) values
      ('${U.owner}', '${SHOP}', 'أحمد', 'owner',    false, false),
      ('${U.emp}',   '${SHOP}', 'علي',  'employee', true,  false),
      ('${U.emp2}',  '${SHOP}', 'عمر',  'employee', false, false);
    insert into public.models (id, shop_id, brand, name, storage) values ('${MODEL}', null, 'Apple', 'iPhone 13', '128GB');
    insert into public.phones (id, shop_id, model_id, imei, source, cost, suggested_price, added_by) values
      ('${P.p1}', '${SHOP}', '${MODEL}', '${imei(1)}', 'opening', 9000, 10000, '${U.owner}'),
      ('${P.p2}', '${SHOP}', '${MODEL}', '${imei(2)}', 'opening', 9000, 11000, '${U.owner}'),
      ('${P.p3}', '${SHOP}', '${MODEL}', '${imei(3)}', 'opening', 9000, 11000, '${U.owner}');
    insert into public.accessories (id, shop_id, name, category) values ('${CABLE}', '${SHOP}', 'كابل Type-C', 'كابلات');
    insert into public.accessory_batches (shop_id, accessory_id, quantity_initial, quantity_remaining, unit_cost, received_at, added_by) values
      ('${SHOP}', '${CABLE}', 10, 10, 100, '2026-01-01', '${U.owner}'),
      ('${SHOP}', '${CABLE}', 20, 20, 150, '2026-02-01', '${U.owner}');
    insert into public.customers (id, shop_id, name, phone) values ('${CUST}', '${SHOP}', 'سالم', '22244444');
  `);
  M = Object.fromEntries((await rows(db, `select code, id from public.payment_methods where shop_id = $1`, [SHOP])).map((r) => [r.code, r.id]));
});

// ------------------------------------------------------------------
// السداد (القسم 2.10) — السيناريو 2
// ------------------------------------------------------------------

async function openingDebt(tx, amount, date) {
  await asSuper(tx, () => tx.query(
    `insert into public.debts (shop_id, kind, customer_id, amount, remaining, created_at, created_by) values ($1, 'opening', $2, $3, $3, $4, $5)`,
    [SHOP, CUST, amount, date, U.owner]));
}

test('scenario 2: debts of 3,000 then 1,000; paying 2,000 by Masrvi → oldest becomes 1,000, the second stays 1,000', async () => {
  await asUser(db, U.emp, async (tx) => {
    await openingDebt(tx, 3000, '2026-01-01');
    await openingDebt(tx, 1000, '2026-02-01');
    const [{ r }] = await rows(tx, PAY, [crypto.randomUUID(), CUST, 2000, M.masrvi]);
    assert.deepEqual({ paid: r.paid, deposit: r.deposit }, { paid: 2000, deposit: 0 });
    const debts = await rows(tx, `select amount, remaining, status from public.debts order by created_at`);
    assert.deepEqual(debts, [{ amount: 3000, remaining: 1000, status: 'open' }, { amount: 1000, remaining: 1000, status: 'open' }]);
    assert.equal(r.allocations.length, 1);
    const [t] = await rows(tx, `select type, direction, amount from public.transactions where id = $1`, [r.transaction_id]);
    assert.deepEqual(t, { type: 'debt_payment', direction: 'in', amount: 2000 });
  });
});

test('payment over the total debt: the extra is kept as the customer\'s deposit (§11.7)', async () => {
  await asUser(db, U.emp, async (tx) => {
    await openingDebt(tx, 3000, '2026-01-01');
    await openingDebt(tx, 1000, '2026-02-01');
    const [{ r }] = await rows(tx, PAY, [crypto.randomUUID(), CUST, 5000, M.cash]);
    assert.deepEqual({ paid: r.paid, deposit: r.deposit }, { paid: 4000, deposit: 1000 });
    assert.deepEqual((await rows(tx, `select status from public.debts`)).map((d) => d.status), ['paid', 'paid']);
    assert.equal((await rows(tx, `select public.customer_credit($1) as c`, [CUST]))[0].c, 1000);
    // بلا دين: كل المبلغ إيداع
    const [{ r: r2 }] = await rows(tx, PAY, [crypto.randomUUID(), CUST, 500, M.cash]);
    assert.deepEqual({ paid: r2.paid, deposit: r2.deposit }, { paid: 0, deposit: 500 });
    assert.equal((await rows(tx, `select public.customer_credit($1) as c`, [CUST]))[0].c, 1500);
  });
});

test('payment sent twice is recorded once (scenario 11)', async () => {
  await asUser(db, U.emp, async (tx) => {
    await openingDebt(tx, 3000, '2026-01-01');
    const client = crypto.randomUUID();
    await tx.query(PAY, [client, CUST, 1000, M.cash]);
    assert.equal((await rows(tx, PAY, [client, CUST, 1000, M.cash]))[0].r.duplicate, true);
    assert.equal((await rows(tx, `select remaining from public.debts`))[0].remaining, 2000);
  });
});

// ------------------------------------------------------------------
// رصيد الزبون (القسم 11.7)
// ------------------------------------------------------------------

test('customer credit: deposit, pay a sale with it, pay a debt with it, withdraw the rest', async () => {
  await asUser(db, U.emp, async (tx) => {
    await tx.query(`select public.customer_deposit($1, $2, 15000, $3, null, 'ادخار')`, [crypto.randomUUID(), CUST, M.cash]);
    const credit = async () => (await rows(tx, `select public.customer_credit($1) as c`, [CUST]))[0].c;
    assert.equal(await credit(), 15000);

    await sell(tx, { items: [phone(P.p1, 10000)], payments: [pay('customer_credit', 10000)], customer: { id: CUST } });
    assert.equal(await credit(), 5000);

    await openingDebt(tx, 2000, '2026-01-01');
    await tx.query(PAY, [crypto.randomUUID(), CUST, 2000, M.customer_credit]);
    assert.equal(await credit(), 3000);
    assert.equal((await rows(tx, `select status from public.debts where kind = 'opening'`))[0].status, 'paid');

    assert.match((await expectError(tx, `select public.customer_withdrawal($1, $2, 3500, $3, null, null)`, [crypto.randomUUID(), CUST, M.cash])).message, /insufficient_credit/);
    await tx.query(`select public.customer_withdrawal($1, $2, 3000, $3, null, null)`, [crypto.randomUUID(), CUST, M.cash]);
    assert.equal(await credit(), 0);
  });
});

test('customer credit cannot go negative or be used without a customer', async () => {
  await asUser(db, U.emp, async (tx) => {
    await tx.query(`select public.customer_deposit($1, $2, 1000, $3, null, null)`, [crypto.randomUUID(), CUST, M.cash]);
    let e = await expectError(tx, SALE, [crypto.randomUUID(), JSON.stringify([phone(P.p1, 10000)]), JSON.stringify([pay('customer_credit', 10000)]), JSON.stringify({ id: CUST }), null, null]);
    assert.match(e.message, /insufficient_credit/);
    e = await expectError(tx, SALE, [crypto.randomUUID(), JSON.stringify([phone(P.p1, 500)]), JSON.stringify([pay('customer_credit', 500)]), null, null, null]);
    assert.match(e.message, /customer_required_for_credit/);
    await openingDebt(tx, 300, '2026-01-01');
    e = await expectError(tx, PAY, [crypto.randomUUID(), CUST, 800, M.customer_credit]);
    assert.match(e.message, /amount_exceeds_debt/);
  });
});

// ------------------------------------------------------------------
// الإرجاع (القسم 2.11) — السيناريوهات 3، 4، 17
// ------------------------------------------------------------------

test('scenario 3: returning the phone of scenario 1 two days later', async () => {
  await asUser(db, U.emp, async (tx) => {
    const saleId = await sell(tx, {
      items: [phone(P.p1, 10000)],
      payments: [pay('cash', 4000), pay('bankily', 3000), pay('debt', 3000)],
      customer: { id: CUST },
    });
    await asSuper(tx, () => tx.query(`update public.sales set sold_at = now() - interval '2 days' where id = $1`, [saleId]));
    const [item] = await itemsOf(tx, saleId);
    const r = await giveBack(tx, saleId, [{ sale_item_id: item.id, quantity: 1 }], M.cash);
    assert.deepEqual({ v: r.return_value, d: r.debt_cancelled, f: r.refund_amount }, { v: 10000, d: 3000, f: 7000 });

    assert.equal((await rows(tx, `select status from public.phones where id = $1`, [P.p1]))[0].status, 'in_stock');
    const [d] = await rows(tx, `select remaining, status from public.debts where sale_id = $1`, [saleId]);
    assert.deepEqual(d, { remaining: 0, status: 'cancelled' });
    const [t] = await rows(tx, `select type, direction, amount, payment_method_id from public.transactions where sale_id = $1 and type = 'refund'`, [saleId]);
    assert.deepEqual(t, { type: 'refund', direction: 'out', amount: 7000, payment_method_id: M.cash });
    assert.equal((await rows(tx, `select status from public.sales where id = $1`, [saleId]))[0].status, 'returned');
    const [ret] = await rows(tx, `select staff_id from public.sale_returns where id = $1`, [r.return_id]);
    assert.equal(ret.staff_id, U.emp, 'recorded with the seller\'s name');
  });
});

test('scenario 4 (return): 2 of the 12 cables go back to the 150 batch', async () => {
  await asUser(db, U.owner, async (tx) => {
    const saleId = await sell(tx, { items: [{ type: 'accessory', accessory_id: CABLE, quantity: 12, unit_price: 250 }], payments: [pay('cash', 3000)] });
    const [item] = await itemsOf(tx, saleId);
    const r = await giveBack(tx, saleId, [{ sale_item_id: item.id, quantity: 2 }]);
    const left = await rows(tx, `select unit_cost, quantity_remaining from public.accessory_batches_v order by received_at`);
    assert.deepEqual(left, [{ unit_cost: 100, quantity_remaining: 0 }, { unit_cost: 150, quantity_remaining: 20 }]);
    const [ri] = await rows(tx, `select quantity, amount, cost from public.sale_return_items_v where return_id = $1`, [r.return_id]);
    assert.deepEqual(ri, { quantity: 2, amount: 500, cost: 300 });
    assert.equal((await rows(tx, `select status from public.sales where id = $1`, [saleId]))[0].status, 'partially_returned');
    assert.match((await expectError(tx, RETURN, [crypto.randomUUID(), saleId, JSON.stringify([{ sale_item_id: item.id, quantity: 11 }]), M.cash])).message, /return_exceeds_sold/);
  });
});

test('scenario 17: a return a week later leaves the sale day untouched; its effect is dated the return day', async () => {
  await asUser(db, U.owner, async (tx) => {
    const saleId = await sell(tx, { items: [phone(P.p1, 10000)], payments: [pay('cash', 10000)] });
    await asSuper(tx, () => tx.query(`update public.sales set sold_at = now() - interval '7 days' where id = $1`, [saleId]));
    const [item] = await itemsOf(tx, saleId);
    const r = await giveBack(tx, saleId, [{ sale_item_id: item.id, quantity: 1 }]);
    const [si] = await rows(tx, `select unit_price, cost from public.sale_items_v where id = $1`, [item.id]);
    assert.deepEqual(si, { unit_price: 10000, cost: 9000 }, 'the sale line keeps its price and cost');
    const [ret] = await rows(tx, `select created_at::date = current_date as today from public.sale_returns where id = $1`, [r.return_id]);
    assert.equal(ret.today, true);
    const [ri] = await rows(tx, `select amount, cost from public.sale_return_items_v where return_id = $1`, [r.return_id]);
    assert.deepEqual(ri, { amount: 10000, cost: 9000 });
  });
});

test('returned phone: tax paid by the shop is added to its cost (§11.7)', async () => {
  await asUser(db, U.owner, async (tx) => {
    const saleId = await sell(tx, { items: [phone(P.p1, 10000, { tax: 500, tax_method_id: M.cash })], payments: [pay('cash', 10000)] });
    const [item] = await itemsOf(tx, saleId);
    await giveBack(tx, saleId, [{ sale_item_id: item.id, quantity: 1 }]);
    assert.equal((await rows(tx, `select cost from public.phones_v where id = $1`, [P.p1]))[0].cost, 9500);
  });
});

test('refund to the customer\'s credit instead of money', async () => {
  await asUser(db, U.emp, async (tx) => {
    const saleId = await sell(tx, { items: [phone(P.p1, 10000)], payments: [pay('cash', 10000)], customer: { id: CUST } });
    const [item] = await itemsOf(tx, saleId);
    await giveBack(tx, saleId, [{ sale_item_id: item.id, quantity: 1 }], M.customer_credit);
    assert.equal((await rows(tx, `select public.customer_credit($1) as c`, [CUST]))[0].c, 10000);
    const ov = await rows(tx, `select customer_id, credit from public.debts_overview()`);
    assert.deepEqual(ov, [{ customer_id: CUST, credit: 10000 }]);
  });
});

// ------------------------------------------------------------------
// المبادلة ثم الإرجاع — السيناريو 13
// ------------------------------------------------------------------

const TRADE = { model_id: MODEL, imei: imei(50) };

test('scenario 13a: trade-in then return, old phone still in stock → old phone back + 6,000', async () => {
  await asUser(db, U.emp, async (tx) => {
    const saleId = await sell(tx, { items: [phone(P.p2, 11000)], payments: [pay('trade_in', 5000), pay('cash', 6000)], tradeIn: TRADE });
    const [item] = await itemsOf(tx, saleId);
    const r = await giveBack(tx, saleId, [{ sale_item_id: item.id, quantity: 1 }]);
    assert.deepEqual({ back: r.trade_in_returned, refund: r.refund_amount }, { back: true, refund: 6000 });
    assert.equal((await rows(tx, `select status from public.phones where imei = $1`, [imei(50)]))[0].status, 'returned_to_customer');
    assert.equal((await rows(tx, `select status from public.phones where id = $1`, [P.p2]))[0].status, 'in_stock');
  });
});

test('scenario 13b: old phone already sold → 11,000 in money; the old phone\'s sale stays', async () => {
  await asUser(db, U.emp, async (tx) => {
    const saleId = await sell(tx, { items: [phone(P.p2, 11000)], payments: [pay('trade_in', 5000), pay('cash', 6000)], tradeIn: TRADE });
    const [{ id: oldId }] = await rows(tx, `select id from public.phones where imei = $1`, [imei(50)]);
    const oldSale = await sell(tx, { items: [phone(oldId, 7000)], payments: [pay('cash', 7000)] });
    const [item] = await itemsOf(tx, saleId);
    const r = await giveBack(tx, saleId, [{ sale_item_id: item.id, quantity: 1 }]);
    assert.deepEqual({ back: r.trade_in_returned, refund: r.refund_amount }, { back: false, refund: 11000 });
    assert.equal((await rows(tx, `select status from public.sales where id = $1`, [oldSale]))[0].status, 'completed');
    assert.equal((await rows(tx, `select status from public.phones where id = $1`, [oldId]))[0].status, 'sold');
  });
});

test('a sale with a trade-in is returned whole only (§11.7)', async () => {
  await asUser(db, U.emp, async (tx) => {
    const saleId = await sell(tx, {
      items: [phone(P.p2, 11000), { type: 'accessory', accessory_id: CABLE, quantity: 2, unit_price: 250 }],
      payments: [pay('trade_in', 5000), pay('cash', 6500)],
      tradeIn: TRADE,
    });
    const items = await itemsOf(tx, saleId);
    const e = await expectError(tx, RETURN, [crypto.randomUUID(), saleId, JSON.stringify([{ sale_item_id: items[0].id, quantity: 1 }]), M.cash]);
    assert.match(e.message, /trade_in_sale_full_return_only/);
    const r = await giveBack(tx, saleId, items.map((i) => ({ sale_item_id: i.id, quantity: i.quantity })));
    assert.equal(r.refund_amount, 6500);
  });
});

// ------------------------------------------------------------------
// الإلغاء (القسم 2.12) — السيناريو 7
// ------------------------------------------------------------------

test('scenario 7: a seller voids their own sale after 10 minutes ✓, after 20 minutes ✗', async () => {
  await asUser(db, U.emp, async (tx) => {
    const s10 = await sell(tx, { items: [phone(P.p1, 10000)], payments: [pay('cash', 10000)] });
    const s20 = await sell(tx, { items: [phone(P.p2, 10000)], payments: [pay('cash', 10000)] });
    await asSuper(tx, async () => {
      await tx.query(`update public.sales set sold_at = now() - interval '10 minutes' where id = $1`, [s10]);
      await tx.query(`update public.sales set sold_at = now() - interval '20 minutes' where id = $1`, [s20]);
    });
    await tx.query(`select public.void_sale($1, 'مبلغ خاطئ')`, [s10]);
    assert.match((await expectError(tx, `select public.void_sale($1, 'مبلغ خاطئ')`, [s20])).message, /forbidden/);
  });
});

test('a seller cannot void another person\'s sale; the owner can void any sale any time', async () => {
  await asUser(db, U.emp, async (tx) => {
    const saleId = await sell(tx, { items: [phone(P.p1, 10000)], payments: [pay('cash', 10000)] });
    await actAs(tx, U.emp2, TEST_DEVICE);
    assert.match((await expectError(tx, `select public.void_sale($1, 'x')`, [saleId])).message, /forbidden/);
    await asSuper(tx, () => tx.query(`update public.sales set sold_at = now() - interval '30 days' where id = $1`, [saleId]));
    await actAs(tx, U.owner, TEST_DEVICE);
    await tx.query(`select public.void_sale($1, 'عملية مكررة')`, [saleId]);
  });
});

test('void_sale reverses everything: stock, debt, payments, tax, trade-in phone; reason required', async () => {
  await asUser(db, U.owner, async (tx) => {
    const saleId = await sell(tx, {
      items: [phone(P.p2, 11000, { tax: 500, tax_method_id: M.cash }), { type: 'accessory', accessory_id: CABLE, quantity: 12, unit_price: 250 }],
      payments: [pay('trade_in', 5000), pay('cash', 7000), pay('debt', 2000)],
      customer: { id: CUST },
      tradeIn: TRADE,
    });
    assert.match((await expectError(tx, `select public.void_sale($1, '  ')`, [saleId])).message, /void_reason_required/);
    await tx.query(`select public.void_sale($1, 'خطأ في الإدخال')`, [saleId]);

    const [s] = await rows(tx, `select status, void_reason, voided_by from public.sales where id = $1`, [saleId]);
    assert.deepEqual(s, { status: 'voided', void_reason: 'خطأ في الإدخال', voided_by: U.owner });
    assert.equal((await rows(tx, `select status from public.phones where id = $1`, [P.p2]))[0].status, 'in_stock');
    assert.equal((await rows(tx, `select status from public.phones where imei = $1`, [imei(50)]))[0].status, 'voided');
    assert.deepEqual((await rows(tx, `select quantity_remaining from public.accessory_batches order by received_at`)).map((b) => b.quantity_remaining), [10, 20]);
    assert.equal((await rows(tx, `select status from public.debts where sale_id = $1`, [saleId]))[0].status, 'cancelled');
    assert.equal((await rows(tx, `select 1 from public.transactions where sale_id = $1 and voided_at is null`, [saleId])).length, 0);
    assert.equal((await rows(tx, `select 1 from public.sales`)).length, 1, 'never deleted');
  });
});

test('void limits: returns, debt payments or a sold trade-in phone must be undone first (§11.7)', async () => {
  await asUser(db, U.owner, async (tx) => {
    const withDebt = await sell(tx, { items: [phone(P.p1, 10000)], payments: [pay('cash', 7000), pay('debt', 3000)], customer: { id: CUST } });
    const [{ r: payment }] = await rows(tx, PAY, [crypto.randomUUID(), CUST, 1000, M.cash]);
    assert.match((await expectError(tx, `select public.void_sale($1, 'x')`, [withDebt])).message, /void_debt_payments_first/);
    await tx.query(`select public.void_transaction($1, 'دفعة خاطئة')`, [payment.transaction_id]);
    assert.equal((await rows(tx, `select remaining from public.debts where sale_id = $1`, [withDebt]))[0].remaining, 3000, 'payment void restores the debt');
    await tx.query(`select public.void_sale($1, 'x')`, [withDebt]);

    const withReturn = await sell(tx, { items: [{ type: 'accessory', accessory_id: CABLE, quantity: 3, unit_price: 250 }], payments: [pay('cash', 750)] });
    const [item] = await itemsOf(tx, withReturn);
    const ret = await giveBack(tx, withReturn, [{ sale_item_id: item.id, quantity: 1 }]);
    assert.match((await expectError(tx, `select public.void_sale($1, 'x')`, [withReturn])).message, /void_returns_first/);
    await tx.query(`select public.void_return($1, 'إرجاع خاطئ')`, [ret.return_id]);
    await tx.query(`select public.void_sale($1, 'x')`, [withReturn]);

    const withTrade = await sell(tx, { items: [phone(P.p3, 11000)], payments: [pay('trade_in', 5000), pay('cash', 6000)], tradeIn: TRADE });
    const [{ id: oldId }] = await rows(tx, `select id from public.phones where imei = $1`, [imei(50)]);
    await sell(tx, { items: [phone(oldId, 7000)], payments: [pay('cash', 7000)] });
    assert.match((await expectError(tx, `select public.void_sale($1, 'x')`, [withTrade])).message, /trade_in_phone_sold/);
  });
});

test('void_return: items go back to sold, the cancelled debt returns, the refund is voided', async () => {
  await asUser(db, U.owner, async (tx) => {
    const saleId = await sell(tx, {
      items: [phone(P.p1, 10000, { tax: 500, tax_method_id: M.cash }), { type: 'accessory', accessory_id: CABLE, quantity: 12, unit_price: 250 }],
      payments: [pay('cash', 10000), pay('debt', 3000)],
      customer: { id: CUST },
    });
    const items = await itemsOf(tx, saleId);
    const ret = await giveBack(tx, saleId, [{ sale_item_id: items[0].id, quantity: 1 }, { sale_item_id: items[1].id, quantity: 2 }]);
    assert.equal(ret.debt_cancelled, 3000);
    await tx.query(`select public.void_return($1, 'خطأ')`, [ret.return_id]);

    const [p] = await rows(tx, `select status, cost from public.phones_v where id = $1`, [P.p1]);
    assert.deepEqual(p, { status: 'sold', cost: 9000 }, 'tax taken back out of the cost');
    assert.deepEqual((await rows(tx, `select quantity_remaining from public.accessory_batches order by received_at`)).map((b) => b.quantity_remaining), [0, 18]);
    assert.deepEqual((await rows(tx, `select remaining, status from public.debts where sale_id = $1`, [saleId]))[0], { remaining: 3000, status: 'open' });
    assert.equal((await rows(tx, `select 1 from public.transactions where sale_id = $1 and type = 'refund' and voided_at is null`, [saleId])).length, 0);
    assert.equal((await rows(tx, `select status from public.sales where id = $1`, [saleId]))[0].status, 'completed');
  });
});

test('void_return refused once the returned phone is sold again', async () => {
  await asUser(db, U.owner, async (tx) => {
    const saleId = await sell(tx, { items: [phone(P.p1, 10000)], payments: [pay('cash', 10000)] });
    const [item] = await itemsOf(tx, saleId);
    const ret = await giveBack(tx, saleId, [{ sale_item_id: item.id, quantity: 1 }]);
    await sell(tx, { items: [phone(P.p1, 10500)], payments: [pay('cash', 10500)] });
    assert.match((await expectError(tx, `select public.void_return($1, 'x')`, [ret.return_id])).message, /returned_item_sold/);
  });
});

test('void a used-phone purchase (phone leaves stock) and a deposit already used (refused)', async () => {
  await asUser(db, U.emp, async (tx) => {
    const [{ r: buy }] = await rows(tx, `select public.buy_used_phone($1, $2, $3, null, null, null, 4000, $4, null, null, null) as r`,
      [crypto.randomUUID(), MODEL, imei(70), M.cash]);
    const [{ id: txId }] = await rows(tx, `select id from public.transactions where phone_id = $1`, [buy.phone_id]);
    await tx.query(`select public.void_transaction($1, 'شراء مكرر')`, [txId]);
    assert.equal((await rows(tx, `select status from public.phones where id = $1`, [buy.phone_id]))[0].status, 'voided');

    const [{ r: dep }] = await rows(tx, `select public.customer_deposit($1, $2, 2000, $3, null, null) as r`, [crypto.randomUUID(), CUST, M.cash]);
    await sell(tx, { items: [phone(P.p1, 1500)], payments: [pay('customer_credit', 1500)], customer: { id: CUST } });
    assert.match((await expectError(tx, `select public.void_transaction($1, 'x')`, [dep.transaction_id])).message, /credit_already_used/);
  });
});

// ------------------------------------------------------------------
// شاشة الديون
// ------------------------------------------------------------------

test('debts overview: total per customer; overdue after the due date, or after debt_overdue_days', async () => {
  await asUser(db, U.emp, async (tx) => {
    const [{ id: c2 }] = await rows(tx, `insert into public.customers (shop_id, name) values ($1, 'محمد') returning id`, [SHOP]);
    const [{ id: c3 }] = await rows(tx, `insert into public.customers (shop_id, name) values ($1, 'زينب') returning id`, [SHOP]);
    await asSuper(tx, () => tx.query(`
      insert into public.debts (shop_id, kind, customer_id, amount, remaining, due_date, created_at, created_by) values
        ($1, 'opening', $2, 3000, 3000, null, now() - interval '40 days', $5),   -- بلا موعد، أقدم من 30 يوماً ← متأخر
        ($1, 'opening', $3, 1000, 1000, current_date - 1, now(), $5),           -- موعده مضى ← متأخر
        ($1, 'opening', $4, 2000, 2000, current_date + 5, now() - interval '60 days', $5)  -- موعده لم يأتِ`,
      [SHOP, CUST, c2, c3, U.owner]));
    const ov = Object.fromEntries((await rows(tx, `select name, open_total, overdue from public.debts_overview()`)).map((r) => [r.name, r]));
    assert.deepEqual(ov['سالم'], { name: 'سالم', open_total: 3000, overdue: true });
    assert.deepEqual(ov['محمد'], { name: 'محمد', open_total: 1000, overdue: true });
    assert.deepEqual(ov['زينب'], { name: 'زينب', open_total: 2000, overdue: false });
  });
});

test('customer account: the owner sees all payments; a seller sees only their own', async () => {
  await asUser(db, U.emp, async (tx) => {
    await openingDebt(tx, 5000, '2026-01-01');
    await tx.query(PAY, [crypto.randomUUID(), CUST, 1000, M.cash]);
    await actAs(tx, U.owner, TEST_DEVICE);
    await tx.query(PAY, [crypto.randomUUID(), CUST, 500, M.cash]);
    const owner = (await rows(tx, `select public.customer_account($1) as a`, [CUST]))[0].a;
    assert.equal(owner.transactions.length, 2);
    assert.equal(owner.debts[0].remaining, 3500);
    await actAs(tx, U.emp, TEST_DEVICE);
    const seller = (await rows(tx, `select public.customer_account($1) as a`, [CUST]))[0].a;
    assert.equal(seller.transactions.length, 1);
    assert.equal(seller.debts[0].remaining, 3500, 'debts are visible to sellers');
  });
});
