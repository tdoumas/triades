/** Rebuild a named atlas. Usage: node scripts/build-art-expansion.mjs pack source.png
 * Packs: wizard, forest, platform, food, christmas, chinese, activity, draw-extra,
 * scenes (3x2 landscape atlas), games (5x2 cover atlas). Requires ImageMagick 7. */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
const [pack, source] = process.argv.slice(2);
const themes = ['wizard', 'forest', 'platform', 'food', 'christmas', 'chinese'];
const games = ['tiles', 'spot', 'draw', 'arrows', 'quiz', 'lingo', 'blocks', 'solitaire', 'necklace', 'detective'];
if (![...themes, 'activity', 'draw-extra', 'scenes', 'games'].includes(pack) || !source) throw new Error('Provide valid pack and source');
const dir = 'assets/triades-art';
mkdirSync(dir, { recursive: true });
const magick = (args, input) => execFileSync('magick', args, { input, maxBuffer: 32 * 1024 * 1024 });
const [w, h] = magick(['identify', '-format', '%w %h', source]).toString().split(' ').map(Number);
const cols = pack === 'scenes' ? 3 : pack === 'games' ? 5 : 6;
const rows = pack === 'scenes' || pack === 'games' ? 2 : 4;
const names = pack === 'scenes' ? themes.map(t => t + '-scene') : pack === 'games' ? games.map(g => 'cover-' + g) :
  Array.from({ length: 24 }, (_, i) => pack + '-' + String(i + 1).padStart(2, '0'));
// Some atlases include a faint translucent gray matte; remove this while
// preserving genuinely colored shapes and soft edges. Retain all substantial
// connected components (some artwork, e.g. fireworks, is multipart).
function clean(raw, width, height) {
  const size = width * height;
  const seen = new Uint8Array(size);
  const groups = [];
  const minAlpha = pack === 'draw-extra' ? 175 : pack === 'christmas' ? 95 : 20;
  for (let i = 0; i < size; i++) {
    if (seen[i] || raw[i * 4 + 3] < minAlpha) continue;
    const group = [], stack = [i];
    seen[i] = 1;
    while (stack.length) {
      const p = stack.pop(); group.push(p);
      const x = p % width, y = Math.floor(p / width);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
        const q = ny * width + nx;
        if (!seen[q] && raw[q * 4 + 3] >= minAlpha) { seen[q] = 1; stack.push(q); }
      }
    }
    groups.push(group);
  }
  const max = Math.max(0, ...groups.map(g => g.length));
  if (max < size * .05) throw new Error('Empty sprite');
  const keep = new Uint8Array(size);
  for (const group of groups) {
    const touchesEdge = group.some(p => p % width < 2 || p % width >= width - 2 || p < width * 2 || p >= size - width * 2);
    if (group.length === max || (!touchesEdge && group.length >= max * .012)) for (const p of group) keep[p] = 1;
  }
  for (let i = 0; i < size; i++) if (!keep[i]) raw[i * 4 + 3] = 0;
  return raw;
}
for (const [i, name] of names.entries()) {
  const row = Math.floor(i / cols);
  const rowBounds = pack === 'scenes' ? [0, Math.round(h * 0.468), h] : Array.from({ length: rows + 1 }, (_, r) => Math.round(r * h / rows));
  const x = Math.round(i % cols * w / cols), y = rowBounds[row];
  const width = Math.round((i % cols + 1) * w / cols) - x, height = rowBounds[row + 1] - y;
  const crop = [source, '-crop', `${width}x${height}+${x}+${y}`, '+repage'];
  let out;
  if (pack === 'scenes') out = magick([...crop, '-resize', '800x1200>', '-quality', '81', 'webp:-']);
  else {
    const raw = magick([...crop, '-alpha', 'on', '-depth', '8', 'rgba:-']);
    const dim = pack === 'games' ? 160 : 96;
    out = magick(['-size', `${width}x${height}`, '-depth', '8', 'rgba:-', '-trim', '+repage',
      '-resize', `${dim - 8}x${dim - 8}`, '-background', 'none', '-gravity', 'center',
      '-extent', `${dim}x${dim}`, '-quality', '78', 'webp:-'], clean(raw,width,height));
  }
  writeFileSync(`${dir}/${name}.webp.b64`, out.toString('base64') + '\n');
}
