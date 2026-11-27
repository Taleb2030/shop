// اختبارات المرحلة 7: المال. تغطي سيناريوهات القسم 9: 14، 15، 16.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createDb, asUser, actAs, expectError, rows, TEST_DEVICE } from './support/db.mjs';

const U = {
  owner: '00000000-0000-0000-0000-00000000a001',
  emp: '00000000-0000-0000-0000-00000000a002',
  emp2: '00000000-0000-0000-0000-00000000a003',
};
const SHOP = '10000000-0000-0000-0000-00000000000a';
const CUST = '50000000-0000-0000-0000-000000000001';

let db;
let M; // طرق الدفع حسب الرمز
let C; // تصنيفات المصروفات حسب الرمز

const id = () => crypto.randomUUID();
const balance = async (tx, code) =>
  (await rows(tx, `select expected from public.balances() where code = $1`, [code]))[0].expected;

const EXPENSE = `select public.record_expense($1, $2, $3::jsonb, $4, $5) as r`;
const SERVICE = `select public.record_service($1, $2, $3, null, $4, $5, $6) as r`;
const LOAN = `select public.record_loan($1, $2, $3, $4::jsonb, $5, null, null) as r`;
const MOVE = `select public.owner_money_move($1, $2, $3, $4, $5, null) as r`;
const RECONCILE = `select public.reconcile($1, $2::jsonb, $3) as r`;

before(async () => {
  db = await createDb();
  await db.exec(`
    insert into auth.users (id) values ('${U.owner}'), ('${U.emp}'), ('${U.emp2}');
    insert into public.shops (id, name, login_code, owner_name, owner_phone, trial_ends_at, monthly_price, started_at)
    values ('${SHOP}', 'محل', 'nour', 'أحمد', '22211111', now() + interval '30 days', 3000, null);
    insert into public.staff (id, shop_id, display_name, role, must_change_password) values
      ('${U.owner}', '${SHOP}', 'أحمد', 'owner',    false),
      ('${U.emp}',   '${SHOP}', 'علي',  'employee', false),
      ('${U.emp2}',  '${SHOP}', 'عمر',  'employee', false);
    insert into public.customers (id, shop_id, name) values ('${CUST}', '${SHOP}', 'صديق المالك');
    update public.payment_methods set opening_balance = 50000 where shop_id = '${SHOP}' and code = 'cash';
    update public.payment_methods set opening_balance = 10000 where shop_id = '${SHOP}' and code = 'bankily';
    -- أرصدة البداية تُكتب قبل «ابدأ العمل» ثم تُقفل (القسم 2.3)
    update public.shops set started_at = now() - interval '1 day' where id = '${SHOP}';
  `);
  M = Object.fromEntries((await rows(db, `select code, id from public.payment_methods where shop_id = $1`, [SHOP])).map((r) => [r.code, r.id]));
  C = Object.fromEntries((await rows(db, `select code, id from public.expense_categories where shop_id = $1`, [SHOP])).map((r) => [r.code, r.id]));
});

// ------------------------------------------------------------------
// السيناريو 14: سلفة البائع تُخصم من راتبه
// ------------------------------------------------------------------

test('scenario 14: seller advance 5,000, salary 20,000 → expense 20,000, cash −15,000 only, advance settled', async () => {
  await asUser(db, U.owner, async (tx) => {
    await tx.query(LOAN, [id(), 5000, M.cash, null, U.emp]);
    assert.equal(await balance(tx, 'cash'), 45000, 'the advance leaves the cash (not an expense)');

    const [{ r }] = await rows(tx, EXPENSE, [id(), C.salaries,
      JSON.stringify([{ method_id: M.cash, amount: 15000 }, { method_id: M.loan_offset, amount: 5000 }]), U.emp, 'راتب الشهر']);
    assert.deepEqual({ total: r.total, offset: r.loan_offset }, { total: 20000, offset: 5000 });

    assert.equal(await balance(tx, 'cash'), 30000, 'only 15,000 left the cash');
    const [d] = await rows(tx, `select remaining, status from public.debts where kind = 'loan'`);
    assert.deepEqual(d, { remaining: 0, status: 'paid' });
    const [{ total }] = await rows(tx, `select sum(amount)::int as total from public.transactions where type = 'expense' and voided_at is null`);
    assert.equal(total, 20000, 'the expense counts in full');
  });
});

test('loan offset only for a seller with an open advance, never above it', async () => {
  await asUser(db, U.owner, async (tx) => {
    let e = await expectError(tx, EXPENSE, [id(), C.salaries, JSON.stringify([{ method_id: M.loan_offset, amount: 100 }]), null, null]);
    assert.match(e.message, /loan_offset_needs_staff/);
    e = await expectError(tx, EXPENSE, [id(), C.salaries, JSON.stringify([{ method_id: M.loan_offset, amount: 100 }]), U.emp, null]);
    assert.match(e.message, /loan_offset_exceeds/);
    await tx.query(LOAN, [id(), 3000, M.cash, null, U.emp]);
    e = await expectError(tx, EXPENSE, [id(), C.salaries, JSON.stringify([{ method_id: M.cash, amount: 1000 }, { method_id: M.loan_offset, amount: 4000 }]), U.emp, null]);
    assert.match(e.message, /loan_offset_exceeds/);
  });
});

test('expense: split payment across methods; category required; seller can record expenses', async () => {
  await asUser(db, U.emp, async (tx) => {
    const [{ r }] = await rows(tx, EXPENSE, [id(), C.rent,
      JSON.stringify([{ method_id: M.cash, amount: 3000 }, { method_id: M.bankily, amount: 2000, reference_no: 'B1' }]), null, 'إيجار']);
    assert.equal(r.total, 5000);
    assert.match((await expectError(tx, EXPENSE, [id(), null, JSON.stringify([{ method_id: M.cash, amount: 1 }]), null, null])).message, /invalid_category/);
    assert.match((await expectError(tx, EXPENSE, [id(), C.rent, JSON.stringify([{ method_id: M.debt, amount: 1 }]), null, null])).message, /invalid_payment_method/);
  });
});

// ------------------------------------------------------------------
// السيناريو 15: الخدمة
// ------------------------------------------------------------------

test('scenario 15: service 2,000 with cost 1,200 → profit 800, no extra expense', async () => {
  await asUser(db, U.emp, async (tx) => {
    const [{ r }] = await rows(tx, SERVICE, [id(), 2000, M.cash, 'شاشة', 1200, M.cash]);
    assert.equal(r.profit, 800);
    const types = await rows(tx, `select type, direction, amount, related_transaction_id is not null as linked from public.transactions order by type`);
    assert.deepEqual(types, [
      { type: 'service', direction: 'in', amount: 2000, linked: false },
      { type: 'service_cost', direction: 'out', amount: 1200, linked: true },
    ]);
    assert.equal((await rows(tx, `select 1 from public.transactions where type = 'expense'`)).length, 0);
  });
  await asUser(db, U.owner, async (tx) => {
    await tx.query(SERVICE, [id(), 2000, M.cash, null, 1200, M.bankily]);
    assert.equal(await balance(tx, 'cash'), 52000);
    assert.equal(await balance(tx, 'bankily'), 8800);
  });
});

// ------------------------------------------------------------------
// السيناريو 16: المطابقة
// ------------------------------------------------------------------

test('scenario 16: a shortage of 1,500 corrects the balance to the actual and records the difference', async () => {
  await asUser(db, U.owner, async (tx) => {
    const [{ r }] = await rows(tx, RECONCILE, [id(), JSON.stringify([{ method_id: M.cash, actual: 48500 }, { method_id: M.bankily, actual: 10000 }]), 'عدّ نهاية اليوم']);
    assert.deepEqual(r.items.map((i) => [i.expected, i.actual, i.difference]), [[50000, 48500, -1500], [10000, 10000, 0]]);
    assert.equal(await balance(tx, 'cash'), 48500);
    const [t] = await rows(tx, `select type, direction, amount from public.transactions where type = 'reconciliation'`);
    assert.deepEqual(t, { type: 'reconciliation', direction: 'out', amount: 1500 });
    const recs = await rows(tx, `select difference, staff_id from public.reconciliations order by difference`);
    assert.deepEqual(recs.map((x) => x.difference), [-1500, 0]);
    assert.equal(recs[0].staff_id, U.owner);
    // زيادة
    await tx.query(RECONCILE, [id(), JSON.stringify([{ method_id: M.cash, actual: 49000 }]), null]);
    assert.equal(await balance(tx, 'cash'), 49000);
  });
});

test('reconciliation and balances are for the owner only', async () => {
  await asUser(db, U.emp, async (tx) => {
    assert.match((await expectError(tx, RECONCILE, [id(), JSON.stringify([{ method_id: M.cash, actual: 1 }]), null])).message, /forbidden/);
    assert.match((await expectError(tx, `select * from public.balances()`)).message, /forbidden/);
    assert.match((await expectError(tx, `select public.today_summary()`)).message, /forbidden/);
  });
});

// ------------------------------------------------------------------
// حركات المالك ودفع ثمن البضاعة
// ------------------------------------------------------------------

test('owner moves: transfer between methods, withdrawal, deposit; none touch profit; owner only', async () => {
  await asUser(db, U.owner, async (tx) => {
    await tx.query(MOVE, [id(), 'transfer', 7000, M.cash, M.bankily]);
    assert.deepEqual([await balance(tx, 'cash'), await balance(tx, 'bankily')], [43000, 17000]);
    await tx.query(MOVE, [id(), 'withdrawal', 3000, M.cash, null]);
    await tx.query(MOVE, [id(), 'deposit', 10000, null, M.cash]);
    assert.equal(await balance(tx, 'cash'), 50000);
    const legs = await rows(tx, `select direction from public.transactions where type = 'transfer' order by direction`);
    assert.deepEqual(legs.map((l) => l.direction), ['in', 'out']);
    assert.match((await expectError(tx, MOVE, [id(), 'transfer', 1, M.cash, M.cash])).message, /same_method/);
    await tx.query(`select public.record_stock_purchase($1, 20000, $2, null, 'دبي')`, [id(), M.bankily]);
    assert.equal(await balance(tx, 'bankily'), -3000, 'allowed even if the expected balance goes negative (11.10)');
  });
  await asUser(db, U.emp, async (tx) => {
    assert.match((await expectError(tx, MOVE, [id(), 'withdrawal', 1, M.cash, null])).message, /forbidden/);
    assert.match((await expectError(tx, `select public.record_stock_purchase($1, 1, $2, null, null)`, [id(), M.cash])).message, /forbidden/);
  });
});

// ------------------------------------------------------------------
// السلفة النقدية (القسم 2.10)
// ------------------------------------------------------------------

test('cash advance to a person: not an expense, shown as a «loan» debt, repaid like any debt', async () => {
  await asUser(db, U.owner, async (tx) => {
    await tx.query(LOAN, [id(), 4000, M.cash, JSON.stringify({ id: CUST }), null]);
    const [d] = await rows(tx, `select kind, remaining, customer_id from public.debts`);
    assert.deepEqual(d, { kind: 'loan', remaining: 4000, customer_id: CUST });
    assert.equal(await balance(tx, 'cash'), 46000);
    await tx.query(`select public.record_debt_payment($1, $2, 1000, $3, null, null)`, [id(), CUST, M.cash]);
    assert.equal((await rows(tx, `select remaining from public.debts`))[0].remaining, 3000);
    assert.match((await expectError(tx, LOAN, [id(), 100, M.cash, null, U.owner])).message, /invalid_loan_debtor/, 'the owner taking money is a withdrawal');
    assert.match((await expectError(tx, LOAN, [id(), 100, M.cash, JSON.stringify({ phone: '22200000' }), null])).message, /customer_name_required/);
  });
  await asUser(db, U.emp, async (tx) => {
    assert.match((await expectError(tx, LOAN, [id(), 100, M.cash, JSON.stringify({ id: CUST }), null])).message, /forbidden/);
  });
});

test('seller advances: the owner sees all, a seller sees only their own (11.10); direct repayment oldest first', async () => {
  await db.transaction(async (tx) => {
    await tx.query(`update public.staff set active_device_id = $1`, [TEST_DEVICE]);
    await tx.exec('set local role authenticated');
    await actAs(tx, U.owner);
    await tx.query(LOAN, [id(), 2000, M.cash, null, U.emp]);
    await tx.query(LOAN, [id(), 1000, M.cash, null, U.emp2]);
    assert.equal((await rows(tx, `select 1 from public.debts where kind = 'loan'`)).length, 2);
    assert.equal((await rows(tx, `select * from public.staff_loans()`)).length, 2);

    await actAs(tx, U.emp);
    const mine = await rows(tx, `select staff_debtor_id from public.debts where kind = 'loan'`);
    assert.deepEqual(mine.map((d) => d.staff_debtor_id), [U.emp]);
    assert.deepEqual((await rows(tx, `select staff_id, open_total from public.staff_loans()`)), [{ staff_id: U.emp, open_total: 2000 }]);
    assert.equal((await rows(tx, `select public.staff_loan_balance($1) as b`, [U.emp2]))[0].b, null);
    assert.match((await expectError(tx, `select public.record_staff_loan_payment($1, $2, 100, $3, null, null)`, [id(), U.emp2, M.cash])).message, /forbidden/);
    await tx.query(`select public.record_staff_loan_payment($1, $2, 500, $3, null, null)`, [id(), U.emp, M.cash]);
    assert.equal((await rows(tx, `select remaining from public.debts where staff_debtor_id = $1`, [U.emp]))[0].remaining, 1500);
    await tx.rollback();
  });
});

// ------------------------------------------------------------------
// الإلغاء
// ------------------------------------------------------------------

test('void: expense with loan offset restores the advance; service voids its cost; transfer voids both legs', async () => {
  await asUser(db, U.owner, async (tx) => {
    await tx.query(LOAN, [id(), 5000, M.cash, null, U.emp]);
    const [{ r: exp }] = await rows(tx, EXPENSE, [id(), C.salaries,
      JSON.stringify([{ method_id: M.cash, amount: 15000 }, { method_id: M.loan_offset, amount: 5000 }]), U.emp, null]);
    const [{ id: offsetLine }] = await rows(tx, `select id from public.transactions where related_transaction_id = $1`, [exp.transaction_id]);
    await tx.query(`select public.void_transaction($1, 'راتب خاطئ')`, [offsetLine]);
    assert.equal((await rows(tx, `select 1 from public.transactions where type = 'expense' and voided_at is null`)).length, 0, 'the whole expense is voided');
    assert.deepEqual((await rows(tx, `select remaining, status from public.debts where kind = 'loan'`))[0], { remaining: 5000, status: 'open' });

    const [{ r: svc }] = await rows(tx, SERVICE, [id(), 2000, M.cash, null, 1200, M.cash]);
    await tx.query(`select public.void_transaction($1, 'x')`, [svc.transaction_id]);
    assert.equal((await rows(tx, `select 1 from public.transactions where type in ('service', 'service_cost') and voided_at is null`)).length, 0);

    const [{ r: tr }] = await rows(tx, MOVE, [id(), 'transfer', 7000, M.cash, M.bankily]);
    await tx.query(`select public.void_transaction($1, 'x')`, [tr.transaction_id]);
    assert.equal((await rows(tx, `select 1 from public.transactions where type = 'transfer' and voided_at is null`)).length, 0);
    assert.equal(await balance(tx, 'bankily'), 10000);
  });
});

test('void a loan: refused once repaid; allowed before', async () => {
  await asUser(db, U.owner, async (tx) => {
    const [{ r: l1 }] = await rows(tx, LOAN, [id(), 4000, M.cash, JSON.stringify({ id: CUST }), null]);
    await tx.query(`select public.record_debt_payment($1, $2, 1000, $3, null, null)`, [id(), CUST, M.cash]);
    assert.match((await expectError(tx, `select public.void_transaction($1, 'x')`, [l1.transaction_id])).message, /loan_has_payments/);
    const [{ r: l2 }] = await rows(tx, LOAN, [id(), 1000, M.cash, null, U.emp2]);
    await tx.query(`select public.void_transaction($1, 'x')`, [l2.transaction_id]);
    assert.equal((await rows(tx, `select status from public.debts where source_transaction_id = $1`, [l2.transaction_id]))[0].status, 'cancelled');
  });
});

test('void reconciliation restores the expected balance; seller voids own expense within 15 minutes only', async () => {
  await asUser(db, U.owner, async (tx) => {
    await tx.query(RECONCILE, [id(), JSON.stringify([{ method_id: M.cash, actual: 48500 }]), null]);
    const [{ id: rec }] = await rows(tx, `select id from public.transactions where type = 'reconciliation'`);
    await tx.query(`select public.void_transaction($1, 'عدّ خاطئ')`, [rec]);
    assert.equal(await balance(tx, 'cash'), 50000);
  });
  await asUser(db, U.emp, async (tx) => {
    const [{ r }] = await rows(tx, EXPENSE, [id(), C.lunch, JSON.stringify([{ method_id: M.cash, amount: 300 }]), null, null]);
    await tx.query(`select public.void_transaction($1, 'مكرر')`, [r.transaction_id]);
    const [{ r: old }] = await rows(tx, EXPENSE, [id(), C.lunch, JSON.stringify([{ method_id: M.cash, amount: 300 }]), null, null]);
    await tx.exec('reset role');
    await tx.query(`update public.transactions set created_at = now() - interval '20 minutes' where id = $1`, [old.transaction_id]);
    await tx.exec('set local role authenticated');
    assert.match((await expectError(tx, `select public.void_transaction($1, 'x')`, [old.transaction_id])).message, /forbidden/);
  });
});

// ------------------------------------------------------------------
// سجل المال وملخص اليوم
// ------------------------------------------------------------------

test('money log: owner sees everything, a seller only their own; today summary for the owner', async () => {
  await db.transaction(async (tx) => {
    await tx.query(`update public.staff set active_device_id = $1`, [TEST_DEVICE]);
    await tx.exec('set local role authenticated');
    await actAs(tx, U.emp);
    await tx.query(EXPENSE, [id(), C.lunch, JSON.stringify([{ method_id: M.cash, amount: 300 }]), null, null]);
    await tx.query(SERVICE, [id(), 2000, M.cash, null, 1200, M.cash]);
    await actAs(tx, U.owner);
    await tx.query(MOVE, [id(), 'withdrawal', 1000, M.cash, null]);

    const today = new Date().toISOString().slice(0, 10);
    const ownerLog = (await rows(tx, `select public.money_log($1, $1) as l`, [today]))[0].l;
    assert.equal(ownerLog.length, 4);
    assert.equal(ownerLog.find((x) => x.type === 'expense').category_code, 'lunch');
    const sum = (await rows(tx, `select public.today_summary() as s`))[0].s;
    assert.deepEqual({ e: sum.expenses_total, s: sum.services_total, c: sum.services_cost }, { e: 300, s: 2000, c: 1200 });

    await actAs(tx, U.emp);
    const empLog = (await rows(tx, `select public.money_log($1, $1) as l`, [today]))[0].l;
    assert.equal(empLog.length, 3);
    await tx.rollback();
  });
});
