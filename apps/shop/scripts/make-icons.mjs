// يولّد أيقونات التطبيق (PWA) من assets/icon.svg: `npm run icons -w shop`.
// الناتج في public/icons/ ويُرفع مع الكود (لا يُولَّد أثناء البناء).
import { Resvg } from '@resvg/resvg-js';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const svg = readFileSync(join(root, 'assets', 'icon.svg'), 'utf8');
const out = join(root, 'public', 'icons');
mkdirSync(out, { recursive: true });

const sizes = {
  'icon-192.png': 192,
  'icon-512.png': 512,
  'icon-maskable-512.png': 512, // الرسم داخل المنطقة الآمنة 80%
  'apple-touch-icon.png': 180,
  'favicon-48.png': 48,
};
for (const [file, size] of Object.entries(sizes)) {
  writeFileSync(join(out, file), new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render().asPng());
  console.log('wrote', file);
}
