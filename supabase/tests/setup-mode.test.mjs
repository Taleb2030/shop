// اختبارات المرحلة 4: وضع الإعداد (الهواتف، الإكسسوارات، الديون الافتتاحية، «ابدأ العمل»)،
// واستلام البضاعة بعد البدء.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createDb, asUser, expectError, rows } from './support/db.mjs';
import { isValidImei } from '../../packages/core/src/imei.ts';

const U = {
  ownerA: '00000000-0000-0000-0000-00000000a001',
  empA: '00000000-0000-0000-0000-00000000a002', // بلا صلاحيات خاصة
  empACost: '00000000-0000-0000-0000-00000000a003', // can_see_cost
  ownerB: '00000000-0000-0000-0000-00000000b001',
  empB: '00000000-0000-0000-0000-00000000b002',
  ownerL: '00000000-0000-0000-0000-00000000c001',
};
const S = {
  A: '10000000-0000-0000-0000-00000000000a', // وضع الإعداد
  B: '10000000-0000-0000-0000-00000000000b', // بدأ العمل
  L: '10000000-0000-0000-0000-00000000000c', // منتهي
};
const M = { global: '20000000-0000-0000-0000-000000000001', privateB: '20000000-0000-0000-0000-000000000002' };

// IMEI صحيح (Luhn) من 14 رقماً
function imei(n) {
  const body = String(35000000000000 + n).padStart(14, '0');
  for (let d = 0; d <= 9; d++) if (isValidImei(body + d)) return body + d;
  throw new Error('unreachable');
}
const BAD_IMEI = (() => { const v = imei(1); return v.slice(0, 14) + String((Number(v[14]) + 1) % 10); })();

const RECEIVE = `select public.receive_phones($1, $2, $3, $4, $5, $6, $7, $8::jsonb) as n`;
const receiveArgs = (o = {}) => [
  o.model ?? M.global, o.condition ?? 'new', o.note ?? null, 'cost' in o ? o.cost : 9000, o.price ?? null,
  o.source ?? null, o.at ?? null, JSON.stringify(o.phones ?? [{ imei: imei(1) }]),
];
const BATCH = `select public.receive_accessory_batch($1, $2, $3, $4, $5, $6, $7, $8, $9) as id`;
const batchArgs = (o = {}) => [
  o.accessory ?? null, o.name ?? 'كابل Type-C', o.category ?? 'كابلات', o.price ?? null,
  o.qty ?? 10, 'cost' in o ? o.cost : 100, o.source ?? null, o.at ?? null, o.note ?? null,
];
const DEBT = `select public.add_opening_debt($1, $2, $3, $4, $5, $6) as id`;
const debtArgs = (o = {}) => [o.customer ?? null, o.name ?? 'زبون قديم', o.phone ?? null, o.amount ?? 3000, o.date ?? null, o.note ?? null];

let db;

before(async () => {
  db = await createDb();
  await db.exec(`
    insert into auth.users (id) values
      ('${U.ownerA}'), ('${U.empA}'), ('${U.empACost}'), ('${U.ownerB}'), ('${U.empB}'), ('${U.ownerL}');
    insert into public.shops (id, name, login_code, owner_name, owner_phone, trial_ends_at, monthly_price, started_at) values
      ('${S.A}', 'محل النور', 'nour', 'أحمد', '22211111', now() + interval '30 days', 3000, null),
      ('${S.B}', 'محل الأمل', 'amal', 'محمد', '22222222', now() + interval '30 days', 3000, now() - interval '5 days'),
      ('${S.L}', 'محل منتهي', 'old',  'سيدي', '22233333', now() - interval '1 day',  3000, null);
    insert into public.staff (id, shop_id, display_name, role, can_see_cost, must_change_password) values
      ('${U.ownerA}',   '${S.A}', 'أحمد', 'owner',    false, false),
      ('${U.empA}',     '${S.A}', 'علي',  'employee', false, false),
      ('${U.empACost}', '${S.A}', 'عمر',  'employee', true,  false),
      ('${U.ownerB}',   '${S.B}', 'محمد', 'owner',    false, false),
      ('${U.empB}',     '${S.B}', 'يحيى', 'employee', true,  false),
      ('${U.ownerL}',   '${S.L}', 'سيدي', 'owner',    false, false);
    insert into public.models (id, shop_id, brand, name, storage) values
      ('${M.global}',   null,     'Apple',   'iPhone 13', '128GB'),
      ('${M.privateB}', '${S.B}', 'Samsung', 'A15',       '64GB');
  `);
});

// ------------------------------------------------------------------
// IMEI
// ------------------------------------------------------------------

test('IMEI check digit: SQL and TypeScript agree', async () => {
  const samples = [imei(1), imei(2), BAD_IMEI, '490154203237518', '12345', '35000000000001X'];
  for (const s of samples) {
    const [{ ok }] = await rows(db, `select app.imei_is_valid($1) as ok`, [s]);
    assert.equal(ok, isValidImei(s), s);
  }
});

// ------------------------------------------------------------------
// الهواتف (القسم 2.5)
// ------------------------------------------------------------------

test('receive_phones in setup mode: one model/cost/price for the batch, source «opening», a stock movement per phone', async () => {
  await asUser(db, U.ownerA, async (tx) => {
    // المالك: يستطيع إدخال التكلفة لأنه مالك، والسعر المقترح
    const [{ n }] = await rows(tx, RECEIVE, receiveArgs({
      cost: 9000, price: 11000,
      phones: [{ imei: imei(1), color: 'أسود' }, { imei: imei(2), imei2: imei(3) }, { imei: imei(4) }],
    }));
    assert.equal(n, 3);
    const phones = await rows(tx, `select imei, imei2, color, source, cost, suggested_price, status from public.phones_v order by imei`);
    assert.equal(phones.length, 3);
    assert.ok(phones.every((p) => p.source === 'opening' && p.cost === 9000 && p.suggested_price === 11000 && p.status === 'in_stock'));
    assert.equal(phones.find((p) => p.imei === imei(1)).color, 'أسود');
    assert.equal(phones.find((p) => p.imei === imei(2)).imei2, imei(3));
    const moves = await rows(tx, `select kind, quantity from public.stock_movements`);
    assert.equal(moves.length, 3);
    assert.ok(moves.every((m) => m.kind === 'opening' && m.quantity === 1));
  });
});

test('receive_phones: cost is required; only staff who see cost enter stock; price is set by the owner (§11.9)', async () => {
  // البائع بلا «رؤية التكلفة» لا يُدخل البضاعة
  await asUser(db, U.empA, async (tx) => {
    assert.match((await expectError(tx, RECEIVE, receiveArgs())).message, /forbidden/);
  });
  await asUser(db, U.empACost, async (tx) => {
    assert.match((await expectError(tx, RECEIVE, receiveArgs({ cost: null }))).message, /cost_required/);
    assert.equal((await rows(tx, RECEIVE, receiveArgs({ cost: 9000 })))[0].n, 1);
    const [p] = await rows(tx, `select cost from public.phones_v`);
    assert.equal(p.cost, 9000);
    assert.match((await expectError(tx, RECEIVE, receiveArgs({ phones: [{ imei: imei(9) }], price: 11000 }))).message, /forbidden/);
  });
  await asUser(db, U.ownerA, async (tx) => {
    assert.match((await expectError(tx, RECEIVE, receiveArgs({ cost: null }))).message, /cost_required/);
  });
});

test('receive_phones: IMEI check digit, duplicates in the batch and phones already in stock are rejected', async () => {
  await asUser(db, U.ownerA, async (tx) => {
    let e = await expectError(tx, RECEIVE, receiveArgs({ phones: [{ imei: BAD_IMEI }] }));
    assert.match(e.message, new RegExp(`invalid_imei: ${BAD_IMEI}`));
    e = await expectError(tx, RECEIVE, receiveArgs({ phones: [{ imei: imei(1) }, { imei: imei(1) }] }));
    assert.match(e.message, /duplicate_imei/);
    e = await expectError(tx, RECEIVE, receiveArgs({ phones: [{ imei: imei(1), imei2: imei(1) }] }));
    assert.match(e.message, /duplicate_imei/);

    await tx.query(RECEIVE, receiveArgs({ phones: [{ imei: imei(1), imei2: imei(2) }] }));
    e = await expectError(tx, RECEIVE, receiveArgs({ phones: [{ imei: imei(1) }] }));
    assert.match(e.message, /imei_in_stock/);
    e = await expectError(tx, RECEIVE, receiveArgs({ phones: [{ imei: imei(2) }] }));
    assert.match(e.message, /imei_in_stock/, 'matches the second IMEI of a phone in stock');
    // لا شيء يُحفظ جزئياً عند الخطأ
    e = await expectError(tx, RECEIVE, receiveArgs({ phones: [{ imei: imei(5) }, { imei: BAD_IMEI }] }));
    assert.equal((await rows(tx, `select 1 from public.phones where imei = $1`, [imei(5)])).length, 0);
  });
});

test('receive_phones: model must be general or the shop\'s own; entry date optional but not in the future', async () => {
  await asUser(db, U.ownerA, async (tx) => {
    assert.match((await expectError(tx, RECEIVE, receiveArgs({ model: M.privateB }))).message, /model_not_available/);
    assert.match((await expectError(tx, RECEIVE, receiveArgs({ at: new Date(Date.now() + 86400000).toISOString() }))).message, /invalid_date/);
    await tx.query(RECEIVE, receiveArgs({ at: '2026-01-15T10:00:00Z' }));
    const [p] = await rows(tx, `select received_at from public.phones_v`);
    assert.equal(new Date(p.received_at).toISOString(), '2026-01-15T10:00:00.000Z');
  });
});

test('after start: receiving is from «supplier» by default, or «capital» (support); never «opening» (§11.5)', async () => {
  await asUser(db, U.empB, async (tx) => {
    await tx.query(RECEIVE, receiveArgs({ phones: [{ imei: imei(1) }] }));
    await tx.query(RECEIVE, receiveArgs({ phones: [{ imei: imei(2) }], source: 'capital', cost: 7000 }));
    assert.match((await expectError(tx, RECEIVE, receiveArgs({ phones: [{ imei: imei(3) }], source: 'opening' }))).message, /invalid_source/);
    const phones = await rows(tx, `select imei, source, cost from public.phones_v order by imei`);
    assert.deepEqual(phones.map((p) => p.source), ['supplier', 'capital']);
    assert.equal(phones[1].cost, 7000, 'support goods carry their real value as cost');
    const kinds = await rows(tx, `select distinct kind from public.stock_movements`);
    assert.deepEqual(kinds.map((k) => k.kind), ['receive']);
  });
});

test('set_phone_price: owner only, any time (§2.5)', async () => {
  await asUser(db, U.ownerA, async (tx) => {
    await tx.query(RECEIVE, receiveArgs({ price: 11000, phones: [{ imei: imei(1) }, { imei: imei(2) }] }));
    const [{ id }] = await rows(tx, `select id from public.phones where imei = $1`, [imei(2)]);
    await tx.query(`select public.set_phone_price($1, 11500)`, [id]);
    const prices = await rows(tx, `select imei, suggested_price from public.phones_v order by imei`);
    assert.deepEqual(prices.map((p) => p.suggested_price), [11000, 11500]);
  });
  await asUser(db, U.empACost, async (tx) => {
    await tx.query(RECEIVE, receiveArgs());
    const [{ id }] = await rows(tx, `select id from public.phones_v`);
    assert.match((await expectError(tx, `select public.set_phone_price($1, 1)`, [id])).message, /forbidden/);
  });
});

test('update_phone / delete_phone: owner only, setup mode only (§2.3, §11.2)', async () => {
  await asUser(db, U.ownerA, async (tx) => {
    await tx.query(RECEIVE, receiveArgs({ cost: 9000 }));
    const [{ id }] = await rows(tx, `select id from public.phones_v`);
    await tx.query(`select public.update_phone($1, $2, $3, null, 'أزرق', 'used', 'البطارية 85%', 8500, 10000, null)`, [id, M.global, imei(7)]);
    const [p] = await rows(tx, `select imei, color, condition, condition_note, cost, suggested_price from public.phones_v`);
    assert.deepEqual(p, { imei: imei(7), color: 'أزرق', condition: 'used', condition_note: 'البطارية 85%', cost: 8500, suggested_price: 10000 });
    await tx.query(`select public.delete_phone($1)`, [id]);
    assert.equal((await rows(tx, `select 1 from public.phones_v`)).length, 0);
    assert.equal((await rows(tx, `select 1 from public.stock_movements`)).length, 0);
  });
  await asUser(db, U.empACost, async (tx) => {
    await tx.query(RECEIVE, receiveArgs());
    const [{ id }] = await rows(tx, `select id from public.phones_v`);
    assert.match((await expectError(tx, `select public.delete_phone($1)`, [id])).message, /forbidden/);
  });
  await asUser(db, U.ownerB, async (tx) => {
    await tx.query(RECEIVE, receiveArgs());
    const [{ id }] = await rows(tx, `select id from public.phones_v`);
    assert.match((await expectError(tx, `select public.delete_phone($1)`, [id])).message, /shop_already_started/);
  });
});

test('locked shop: receiving stock is rejected (§2.16)', async () => {
  await asUser(db, U.ownerL, async (tx) => {
    assert.match((await expectError(tx, RECEIVE, receiveArgs())).message, /shop_locked/);
  });
});

// ------------------------------------------------------------------
// الإكسسوارات (القسم 2.6)
// ------------------------------------------------------------------

test('accessories: each purchase is a separate batch; dates set FIFO order; quantity = sum of batches', async () => {
  await asUser(db, U.ownerA, async (tx) => {
    const [{ id: b1 }] = await rows(tx, BATCH, batchArgs({ qty: 20, cost: 150, at: '2026-03-01T00:00:00Z', price: 250 }));
    const [{ accessory_id }] = await rows(tx, `select accessory_id from public.accessory_batches_v where id = $1`, [b1]);
    await tx.query(BATCH, batchArgs({ accessory: accessory_id, qty: 10, cost: 100, at: '2026-01-01T00:00:00Z' }));

    const batches = await rows(tx, `select quantity_remaining, unit_cost, source from public.accessory_batches_v
                                    where accessory_id = $1 order by received_at`, [accessory_id]);
    assert.deepEqual(batches, [
      { quantity_remaining: 10, unit_cost: 100, source: 'opening' },
      { quantity_remaining: 20, unit_cost: 150, source: 'opening' },
    ]);
    const [acc] = await rows(tx, `select name, category, suggested_price from public.accessories`);
    assert.deepEqual(acc, { name: 'كابل Type-C', category: 'كابلات', suggested_price: 250 });
    const moves = await rows(tx, `select kind, sum(quantity)::int as q from public.stock_movements group by kind`);
    assert.deepEqual(moves, [{ kind: 'opening', q: 30 }]);
  });
});

test('accessories: unit cost is required; only staff who see cost add batches; new accessory needs name and category', async () => {
  await asUser(db, U.empA, async (tx) => {
    assert.match((await expectError(tx, BATCH, batchArgs())).message, /forbidden/);
  });
  await asUser(db, U.empACost, async (tx) => {
    await tx.query(BATCH, batchArgs());
    assert.match((await expectError(tx, BATCH, batchArgs({ cost: null }))).message, /cost_required/);
    assert.match((await expectError(tx, BATCH, batchArgs({ price: 100 }))).message, /forbidden/);
    assert.match((await expectError(tx, BATCH, batchArgs({ category: ' ' }))).message, /invalid_accessory_category/);
    assert.match((await expectError(tx, BATCH, batchArgs({ qty: 0 }))).message, /invalid_quantity/);
  });
});

test('accessory batches: owner edits/deletes in setup mode; deleting the last batch removes the accessory', async () => {
  await asUser(db, U.ownerA, async (tx) => {
    const [{ id }] = await rows(tx, BATCH, batchArgs({ qty: 10, cost: 100 }));
    await tx.query(`select public.update_accessory_batch($1, 12, 110, null, 'ملاحظة')`, [id]);
    const [b] = await rows(tx, `select quantity_initial, quantity_remaining, unit_cost, note from public.accessory_batches_v`);
    assert.deepEqual(b, { quantity_initial: 12, quantity_remaining: 12, unit_cost: 110, note: 'ملاحظة' });
    assert.equal((await rows(tx, `select quantity from public.stock_movements`))[0].quantity, 12);
    await tx.query(`select public.delete_accessory_batch($1)`, [id]);
    assert.equal((await rows(tx, `select 1 from public.accessories`)).length, 0);
  });
  await asUser(db, U.ownerB, async (tx) => {
    const [{ id }] = await rows(tx, BATCH, batchArgs({ source: 'capital' }));
    assert.equal((await rows(tx, `select source from public.accessory_batches_v`))[0].source, 'capital');
    assert.match((await expectError(tx, `select public.delete_accessory_batch($1)`, [id])).message, /shop_already_started/);
  });
});

// ------------------------------------------------------------------
// الديون الافتتاحية (القسم 2.3)
// ------------------------------------------------------------------

test('opening debt: name required; no profit, no stock, no balances', async () => {
  await asUser(db, U.empA, async (tx) => {
    const [{ id }] = await rows(tx, DEBT, debtArgs({ name: 'سالم', phone: '22244444', amount: 3000, note: 'من الدفتر' }));
    const [d] = await rows(tx, `select kind, amount, remaining, status, note, opening_date_pending from public.debts where id = $1`, [id]);
    assert.deepEqual(d, { kind: 'opening', amount: 3000, remaining: 3000, status: 'open', note: 'من الدفتر', opening_date_pending: true });
    const [c] = await rows(tx, `select name, phone from public.customers`);
    assert.deepEqual(c, { name: 'سالم', phone: '22244444' });
    assert.equal((await rows(tx, `select 1 from public.transactions`)).length, 0);
    assert.equal((await rows(tx, `select 1 from public.stock_movements`)).length, 0);

    assert.match((await expectError(tx, DEBT, debtArgs({ name: '  ' }))).message, /customer_name_required/);
    assert.match((await expectError(tx, DEBT, debtArgs({ amount: 0 }))).message, /invalid_amount/);
  });
});

test('opening debt: existing customer is reused; a customer saved with phone only cannot take a debt', async () => {
  await asUser(db, U.ownerA, async (tx) => {
    const [{ id: cust }] = await rows(tx, `insert into public.customers (shop_id, name) values ($1, 'سالم') returning id`, [S.A]);
    await tx.query(DEBT, debtArgs({ customer: cust, amount: 1000 }));
    await tx.query(DEBT, debtArgs({ customer: cust, amount: 500, date: '2026-02-10' }));
    const debts = await rows(tx, `select amount, opening_date_pending from public.debts where customer_id = $1 order by amount`, [cust]);
    assert.deepEqual(debts, [{ amount: 500, opening_date_pending: false }, { amount: 1000, opening_date_pending: true }]);

    const [{ id: phoneOnly }] = await rows(tx, `insert into public.customers (shop_id, phone) values ($1, '22255555') returning id`, [S.A]);
    assert.match((await expectError(tx, DEBT, debtArgs({ customer: phoneOnly }))).message, /customer_name_required/);
    assert.match((await expectError(tx, DEBT, debtArgs({ date: '2099-01-01' }))).message, /invalid_date/);
  });
});

test('opening debt after start: owner only, dated the day it is added; seller refused (§2.3)', async () => {
  await asUser(db, U.ownerB, async (tx) => {
    const [{ id }] = await rows(tx, DEBT, debtArgs());
    const [d] = await rows(tx, `select opening_date_pending, created_at > now() - interval '1 minute' as today, created_by from public.debts where id = $1`, [id]);
    assert.deepEqual(d, { opening_date_pending: false, today: true, created_by: U.ownerB });
    assert.match((await expectError(tx, DEBT, debtArgs({ date: '2026-01-01' }))).message, /original_date_setup_only/);
  });
  await asUser(db, U.empB, async (tx) => {
    assert.match((await expectError(tx, DEBT, debtArgs())).message, /forbidden/);
  });
});

test('opening debts: owner edits/deletes in setup mode only; seller cannot (§11.5)', async () => {
  await asUser(db, U.ownerA, async (tx) => {
    const [{ id }] = await rows(tx, DEBT, debtArgs({ amount: 3000 }));
    await tx.query(`select public.update_opening_debt($1, 3500, '2026-03-01', 'معدّل')`, [id]);
    const [d] = await rows(tx, `select amount, remaining, note, opening_date_pending from public.debts where id = $1`, [id]);
    assert.deepEqual(d, { amount: 3500, remaining: 3500, note: 'معدّل', opening_date_pending: false });
    await tx.query(`select public.delete_opening_debt($1)`, [id]);
    assert.equal((await rows(tx, `select 1 from public.debts`)).length, 0);
  });
  await asUser(db, U.empA, async (tx) => {
    const [{ id }] = await rows(tx, DEBT, debtArgs());
    assert.match((await expectError(tx, `select public.delete_opening_debt($1)`, [id])).message, /forbidden/);
  });
});

// ------------------------------------------------------------------
// «ابدأ العمل» (القسم 2.3)
// ------------------------------------------------------------------

async function moneyMethods(tx) {
  return rows(tx, `select id, code from public.payment_methods where kind in ('cash', 'app') and is_enabled order by sort_order`);
}

test('start_shop: needs a balance for every enabled money method; then balances lock and the shop leaves setup mode', async () => {
  await asUser(db, U.ownerA, async (tx) => {
    await tx.query(DEBT, debtArgs({ amount: 2000 })); // بلا تاريخ أصلي ← يأخذ تاريخ البدء
    await tx.query(DEBT, debtArgs({ amount: 1000, date: '2026-01-05' }));

    const methods = await moneyMethods(tx);
    assert.equal(methods.length, 4);
    const balances = Object.fromEntries(methods.map((m, i) => [m.id, [50000, 12000, 0, 3000][i]]));

    const partial = { ...balances };
    delete partial[methods[1].id];
    assert.match((await expectError(tx, `select public.start_shop($1::jsonb)`, [JSON.stringify(partial)])).message, /missing_balance/);
    assert.match((await expectError(tx, `select public.start_shop($1::jsonb)`, [JSON.stringify({ ...balances, [methods[0].id]: -5 })])).message, /invalid_amount/);
    assert.match((await expectError(tx, `select public.start_shop($1::jsonb)`, [JSON.stringify({ ...balances, [methods[0].id]: 10.5 })])).message, /invalid_amount/);
    const debtId = (await rows(tx, `select id from public.payment_methods where code = 'debt'`))[0].id;
    assert.match((await expectError(tx, `select public.start_shop($1::jsonb)`, [JSON.stringify({ ...balances, [debtId]: 0 })])).message, /invalid_balances/);

    const [{ started }] = await rows(tx, `select public.start_shop($1::jsonb) as started`, [JSON.stringify(balances)]);
    assert.ok(started);

    const ob = await rows(tx, `select payment_method_id, opening_balance from public.opening_balances()`);
    for (const m of methods) assert.equal(ob.find((r) => r.payment_method_id === m.id).opening_balance, balances[m.id]);

    const debts = await rows(tx, `select amount, opening_date_pending, created_at = (select started_at from public.shops) as at_start
                                  from public.debts order by amount`);
    assert.deepEqual(debts, [
      { amount: 1000, opening_date_pending: false, at_start: false },
      { amount: 2000, opening_date_pending: false, at_start: true },
    ]);

    // مرة واحدة فقط، ولا حذف للمنتجات بعدها
    assert.match((await expectError(tx, `select public.start_shop($1::jsonb)`, [JSON.stringify(balances)])).message, /shop_already_started/);
  });
});

test('start_shop and opening balances are for the owner only', async () => {
  await asUser(db, U.empACost, async (tx) => {
    assert.match((await expectError(tx, `select public.start_shop('{}'::jsonb)`)).message, /forbidden/);
    assert.match((await expectError(tx, `select * from public.opening_balances()`)).message, /forbidden/);
  });
});
