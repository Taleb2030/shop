// يتأكد أن ملفات SQL Editor محدَّثة، وأنها تعمل بالترتيب على قاعدة فارغة.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { bundle } from '../../scripts/bundle-migrations.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const sqlEditorDir = join(here, '..', 'sql-editor');

// بنفس ترتيب سكربتات db:bundle في package.json.
const PHASES = [
  { file: 'phase-1-foundation.sql', from: '20261126000001', to: '20261126000011' },
  { file: 'phase-2-admin-create-shop.sql', from: '20261126000012', to: '20261126000012' },
  { file: 'phase-3-login.sql', from: '20261126000013', to: '20261126000013' },
  { file: 'phase-4-setup-mode.sql', from: '20261127000014', to: '20261127000014' },
  { file: 'phase-5-sales.sql', from: '20261127000015', to: '20261127000015' },
  { file: 'phase-6a-enums.sql', from: '20261127000016', to: '20261127000016' },
  { file: 'phase-6b-debts-returns-voids.sql', from: '20261127000017', to: '20261127000017' },
  { file: 'models-apple.sql', from: '20261127000018', to: '20261127000018' },
  { file: 'cost-a-enums.sql', from: '20261127000019', to: '20261127000019' },
  { file: 'cost-b-required-and-extra.sql', from: '20261127000020', to: '20261127000020' },
  { file: 'phase-7-money.sql', from: '20261127000021', to: '20261127000021' },
  { file: 'phase-8-counts-profits.sql', from: '20261201000022', to: '20261201000022' },
  { file: 'phase-9-settings.sql', from: '20261202000023', to: '20261202000023' },
  { file: 'phase-10-admin-panel.sql', from: '20261202000024', to: '20261202000024' },
  { file: 'phase-11-offline.sql', from: '20261202000025', to: '20261202000025' },
  { file: 'phase-12-review-fixes.sql', from: '20261202000026', to: '20261202000026' },
];

for (const p of PHASES) {
  test(`${p.file} is up to date (run: npm run db:bundle)`, async () => {
    const onDisk = await readFile(join(sqlEditorDir, p.file), 'utf8');
    assert.equal(onDisk, await bundle({ from: p.from, to: p.to }));
  });
}

test('SQL Editor files run in order on an empty database', async () => {
  const db = await PGlite.create();
  await db.exec(await readFile(join(here, 'support', 'supabase-stub.sql'), 'utf8'));
  for (const p of PHASES) {
    await db.exec(await readFile(join(sqlEditorDir, p.file), 'utf8'));
  }
  const [{ n }] = (await db.query(
    `select count(*)::int as n from pg_tables where schemaname = 'public' and rowsecurity`,
  )).rows;
  assert.equal(n, 27);
  const [{ f }] = (await db.query(`select to_regprocedure('public.admin_shops()') is not null as f`)).rows;
  assert.equal(f, true);
});

test('phase files cover every migration exactly once', async () => {
  const all = await bundle();
  for (const p of PHASES) {
    const part = await bundle({ from: p.from, to: p.to });
    for (const line of part.split('\n').filter((l) => /^-- \d{14}_/.test(l))) {
      assert.ok(all.includes(line), line);
    }
  }
  const covered = (await Promise.all(PHASES.map((p) => bundle({ from: p.from, to: p.to }))))
    .flatMap((s) => s.split('\n').filter((l) => /^-- \d{14}_/.test(l)));
  const every = all.split('\n').filter((l) => /^-- \d{14}_/.test(l));
  assert.deepEqual(covered, every, 'a migration is not in any phase file — add it to db:bundle');
});
