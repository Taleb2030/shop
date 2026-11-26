// يجمع ملفات migrations في ملف SQL واحد يُلصق في SQL Editor على منصة Supabase.
//
//   node scripts/bundle-migrations.mjs <out-file> [--from <prefix>] [--to <prefix>]
//
// --from / --to: أول وآخر ملف (بداية الاسم)، لإخراج ملفات مرحلة واحدة فقط.
// الملف الناتج كله داخل transaction واحدة: إن فشل أي جزء لا يُطبَّق شيء.
import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const migrationsDir = join(root, 'supabase', 'migrations');

export async function bundle({ from, to } = {}) {
  const files = (await readdir(migrationsDir))
    .filter((f) => f.endsWith('.sql'))
    .sort()
    .filter((f) => (!from || f >= from) && (!to || f.slice(0, to.length) <= to));
  if (files.length === 0) throw new Error('no migrations matched');

  const parts = [
    '-- ملف مُولَّد تلقائياً بـ scripts/bundle-migrations.mjs — لا تعدّله يدوياً.',
    `-- الملفات: ${files[0]} … ${files.at(-1)} (${files.length})`,
    '-- طريقة الاستعمال: انسخ الملف كاملاً والصقه في Supabase ← SQL Editor ← Run.',
    '-- كله في transaction واحدة: إن ظهر خطأ لا يُطبَّق أي شيء.',
    '',
    'begin;',
    '',
  ];
  for (const f of files) {
    const sql = (await readFile(join(migrationsDir, f), 'utf8')).trimEnd();
    parts.push(`-- ============================================================`);
    parts.push(`-- ${f}`);
    parts.push(`-- ============================================================`);
    parts.push(sql, '');
  }
  parts.push('commit;', '');
  return parts.join('\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const out = args[0];
  if (!out) {
    console.error('usage: node scripts/bundle-migrations.mjs <out-file> [--from <prefix>] [--to <prefix>]');
    process.exit(1);
  }
  const opt = (name) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const sql = await bundle({ from: opt('--from'), to: opt('--to') });
  const outPath = resolve(root, out);
  await mkdir(dirname(outPath), { recursive: true });
  await writeFile(outPath, sql, 'utf8');
  console.log(`wrote ${out}`);
}
