// تشغيل الـ migrations على PGlite (PostgreSQL حقيقي داخل WASM) مع محاكاة Supabase.
import { PGlite } from '@electric-sql/pglite';
import { readFile, readdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const migrationsDir = join(here, '..', '..', 'migrations');

/**
 * keepSeedModels: القائمة العامة للموديلات (مثل هواتف آبل، القسم 11.8) تبقى.
 * افتراضياً تُفرَّغ، لأن كل اختبار يُدخل موديلاته بمعرّفات ثابتة.
 */
export async function createDb({ keepSeedModels = false } = {}) {
  const db = await PGlite.create();
  await db.exec(await readFile(join(here, 'supabase-stub.sql'), 'utf8'));
  const files = (await readdir(migrationsDir)).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) {
    try {
      await db.exec(await readFile(join(migrationsDir, f), 'utf8'));
    } catch (err) {
      err.message = `migration ${f} failed: ${err.message}`;
      throw err;
    }
  }
  if (!keepSeedModels) await db.exec(`delete from public.models where shop_id is null`);
  return db;
}

/** معرّف جهاز افتراضي للاختبارات (التطبيق يرسله في ترويسة x-device-id). */
export const TEST_DEVICE = 'test-device-0000000001';

/**
 * يجعل الطلبات التالية في tx كأنها من userId على الجهاز device.
 * (role لا يتغير هنا؛ استعمله بعد set local role authenticated.)
 */
export async function actAs(tx, userId, device = TEST_DEVICE) {
  await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: userId, role: 'authenticated' })]);
  await tx.query(`select set_config('request.headers', $1, true)`, [JSON.stringify(device ? { 'x-device-id': device } : {})]);
}

/**
 * يشغّل fn كمستخدم مسجّل (role = authenticated، auth.uid() = userId) من الجهاز TEST_DEVICE،
 * داخل transaction تُلغى في النهاية، فلا يؤثر الاختبار على غيره.
 * claimDevices: يجعل TEST_DEVICE الجهاز النشط لكل البائعين الذين لا جهاز لهم (المرحلة 3).
 */
export async function asUser(db, userId, fn, { device = TEST_DEVICE, claimDevices = true } = {}) {
  let result;
  await db.transaction(async (tx) => {
    if (claimDevices) {
      await tx.query(`update public.staff set active_device_id = $1 where active_device_id is null`, [TEST_DEVICE]);
    }
    await actAs(tx, userId, device);
    await tx.exec('set local role authenticated');
    result = await fn(tx);
    await tx.rollback();
  });
  return result;
}

/** مثل asUser لكن بمفتاح service role (كما تعمل Edge Functions). */
export async function asServiceRole(db, fn) {
  let result;
  await db.transaction(async (tx) => {
    await tx.exec('set local role service_role');
    result = await fn(tx);
    await tx.rollback();
  });
  return result;
}

/** مثل asUser لكن كزائر غير مسجّل. */
export async function asAnon(db, fn) {
  let result;
  await db.transaction(async (tx) => {
    await tx.exec('set local role anon');
    result = await fn(tx);
    await tx.rollback();
  });
  return result;
}

/**
 * يتوقع أن يفشل الاستعلام. يستعمل savepoint حتى تبقى الـ transaction صالحة بعده.
 * يعيد رسالة الخطأ ورمزه.
 */
export async function expectError(tx, sql, params = []) {
  await tx.exec('savepoint expect_error');
  try {
    await tx.query(sql, params);
  } catch (err) {
    await tx.exec('rollback to savepoint expect_error');
    return { message: err.message, code: err.code };
  }
  await tx.exec('release savepoint expect_error');
  throw new Error(`expected query to fail, but it succeeded: ${sql}`);
}

/** نتيجة استعلام كصفوف. */
export async function rows(tx, sql, params = []) {
  return (await tx.query(sql, params)).rows;
}
