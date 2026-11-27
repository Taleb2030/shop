// ينسخ ملف قارئ الباركود (wasm) من المكتبة إلى public/zxing، فيُخدَم من التطبيق نفسه
// بدل CDN خارجي: يعمل داخل التطبيق الأصلي لاحقاً، ويطابق دائماً نسخة المكتبة.
import { createRequire } from 'node:module';
import { copyFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
// zxing-wasm تابعة لـ barcode-detector: نحلّها من مكان barcode-detector نفسه.
const fromDetector = createRequire(createRequire(import.meta.url).resolve('barcode-detector'));
const source = fromDetector.resolve('zxing-wasm/reader/zxing_reader.wasm');
const targetDir = join(here, '..', 'public', 'zxing');

await mkdir(targetDir, { recursive: true });
await copyFile(source, join(targetDir, 'zxing_reader.wasm'));
console.log('copied zxing_reader.wasm → public/zxing/');
