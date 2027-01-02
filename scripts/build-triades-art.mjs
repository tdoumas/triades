/**
 * Rebuild the text-only illustrated classic asset pack from original art.
 * Requires ImageMagick 7. Usage:
 * node scripts/build-triades-art.mjs atlas.png garden.png
 * Atlas must have 6 columns x 4 rows (one object per equal cell).
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [atlas, garden] = process.argv.slice(2);
if (!atlas || !garden) throw new Error('Provide atlas and garden source paths');
const dir = 'assets/triades-art';
mkdirSync(dir, { recursive: true });
const names = [
  'apple', 'banana', 'watermelon', 'lemon', 'grapes', 'strawberry',
  'kiwi', 'pineapple', 'avocado', 'carrot', 'cake', 'cookie',
  'donut', 'ice-cream', 'turtle', 'octopus', 'rabbit', 'fox',
  'panda', 'butterfly', 'sunflower', 'rainbow', 'fish', 'owl',
];
const magick = (args, input) =>
  execFileSync('magick', args, { input, maxBuffer: 32 * 1024 * 1024 });
const [width, height] = magick(['identify', '-format', '%w %h', atlas]).toString().split(' ').map(Number);
if (width % 6 || height % 4) throw new Error('Atlas must divide into 6 × 4 equal cells');
const cellW = width / 6;
const cellH = height / 4;

function encode(name, data) {
  writeFileSync(join(dir, name + '.webp.b64'), data.toString('base64') + '\n');
}
// Remove isolated stray pixels from the transparent atlas: retain the
// largest connected alpha component and leave its original RGBA intact.
function cleanCell(rgba) {
  const size = cellW * cellH;
  const seen = new Uint8Array(size);
  const stack = [];
  let largest = [];
  for (let i = 0; i < size; i++) {
    if (seen[i] || rgba[4 * i + 3] < 12) continue;
    const component = [];
    stack.push(i);
    seen[i] = 1;
    while (stack.length) {
      const p = stack.pop();
      component.push(p);
      const x = p % cellW;
      const y = Math.floor(p / cellW);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || nx >= cellW || ny < 0 || ny >= cellH) continue;
          const q = ny * cellW + nx;
          if (!seen[q] && rgba[4 * q + 3] >= 12) {
            seen[q] = 1;
            stack.push(q);
          }
        }
      }
    }
    if (component.length > largest.length) largest = component;
  }
  if (largest.length < size / 10) throw new Error('No usable sprite in cell');
  const keep = new Uint8Array(size);
  for (const p of largest) keep[p] = 1;
  for (let i = 0; i < size; i++) if (!keep[i]) rgba[4 * i + 3] = 0;
  return rgba;
}
for (const [i, name] of names.entries()) {
  const geometry = `${cellW}x${cellH}+${i % 6 * cellW}+${Math.floor(i / 6) * cellH}`;
  const raw = magick([atlas, '-crop', geometry, '+repage', '-alpha', 'on', '-depth', '8', 'rgba:-']);
  const data = magick([
    '-size', `${cellW}x${cellH}`, '-depth', '8', 'rgba:-',
    '-trim', '+repage', '-resize', '116x116', '-background', 'none',
    '-gravity', 'center', '-extent', '128x128', '-quality', '85', 'webp:-',
  ], cleanCell(raw));
  encode(name, data);
}
encode('garden', magick([garden, '-resize', '800x1200>', '-quality', '82', 'webp:-']));
