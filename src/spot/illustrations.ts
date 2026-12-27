/**
 * Hand-drawn SVG illustrations for «Βρες τη Διαφορά».
 *
 * Each scene is an original cartoon picture (viewBox 400×300) built from
 * shapes and paths — no emoji props. Every scene defines a list of
 * difference SLOTS: a slot has an exact tap centre (viewBox units) and two
 * variants. Panel A renders with no slot active; panel B renders with the
 * seeded selection of slots active, so the two pictures differ ONLY at the
 * selected slots, pixel for pixel everywhere else.
 *
 * Variant kinds (mapped to SpotDifferenceType in scene.ts):
 * - 'changed': colour / pattern / accessory / expression swap
 * - 'missing': element present in A, gone in B
 * - 'extra':   element absent in A, present in B
 * - 'size':    element clearly bigger or smaller in B
 * - 'moved':   element at a different spot in B (slot carries xB/yB)
 */

export type SpotSlotType = 'missing' | 'changed' | 'size' | 'moved' | 'extra';

export interface SpotSlotDef {
  id: string;
  type: SpotSlotType;
  /** Tap centre in panel A, viewBox units (400×300). */
  x: number;
  y: number;
  /** Tap centre in panel B (defaults to x/y; differs for 'moved'). */
  xB?: number | undefined;
  yB?: number | undefined;
}

export interface SpotIllustration {
  id: string;
  label: string;
  icon: string;
  slots: readonly SpotSlotDef[];
  /**
   * Full inline SVG for one panel. `active(slotId)` tells whether that
   * slot's B variant applies. `uid` namespaces gradient ids per panel.
   */
  render: (active: (slotId: string) => boolean, uid: string) => string;
}

const slot = (
  id: string,
  type: SpotSlotType,
  x: number,
  y: number,
  xB?: number,
  yB?: number,
): SpotSlotDef => ({ id, type, x, y, xB, yB });

// ---------------------------------------------------------------- helpers

function cloud(x: number, y: number, s = 1, fill = '#ffffff'): string {
  return `<g transform="translate(${x} ${y}) scale(${s})" fill="${fill}">
    <ellipse cx="0" cy="0" rx="30" ry="13"/><ellipse cx="-18" cy="4" rx="20" ry="10"/>
    <ellipse cx="19" cy="4" rx="21" ry="10"/><ellipse cx="2" cy="-8" rx="20" ry="12"/></g>`;
}

function sun(x: number, y: number, r = 24, face = true): string {
  const rays = Array.from({ length: 8 }, (_, i) => {
    const a = (i * Math.PI) / 4;
    const x1 = x + Math.cos(a) * (r + 5);
    const y1 = y + Math.sin(a) * (r + 5);
    const x2 = x + Math.cos(a) * (r + 14);
    const y2 = y + Math.sin(a) * (r + 14);
    return `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="#ffb703" stroke-width="5" stroke-linecap="round"/>`;
  }).join('');
  const faceSvg = face
    ? `<circle cx="${x - r * 0.34}" cy="${y - r * 0.1}" r="${r * 0.11}" fill="#7a4a00"/>
       <circle cx="${x + r * 0.34}" cy="${y - r * 0.1}" r="${r * 0.11}" fill="#7a4a00"/>
       <path d="M${x - r * 0.36} ${y + r * 0.28} Q${x} ${y + r * 0.62} ${x + r * 0.36} ${y + r * 0.28}" fill="none" stroke="#7a4a00" stroke-width="3" stroke-linecap="round"/>
       <circle cx="${x - r * 0.58}" cy="${y + r * 0.3}" r="${r * 0.17}" fill="#ffb59e"/>
       <circle cx="${x + r * 0.58}" cy="${y + r * 0.3}" r="${r * 0.17}" fill="#ffb59e"/>`
    : '';
  return `${rays}<circle cx="${x}" cy="${y}" r="${r}" fill="#ffd93b" stroke="#ffb703" stroke-width="3"/>${faceSvg}`;
}

function gull(x: number, y: number, s = 1, color = '#43617a'): string {
  return `<path d="M${x - 13 * s} ${y} Q${x - 5 * s} ${y - 8 * s} ${x} ${y} Q${x + 5 * s} ${y - 8 * s} ${x + 13 * s} ${y}" fill="none" stroke="${color}" stroke-width="${2.6 * s}" stroke-linecap="round"/>`;
}

function songbird(x: number, y: number, body: string, belly = '#fff3d6'): string {
  return `<g transform="translate(${x} ${y})">
    <path d="M-14 2 L-26 -4 L-22 8 Z" fill="${body}"/>
    <ellipse cx="0" cy="0" rx="15" ry="11" fill="${body}"/>
    <ellipse cx="3" cy="4" rx="9" ry="6.5" fill="${belly}"/>
    <circle cx="11" cy="-7" r="8" fill="${body}"/>
    <path d="M18 -8 L27 -5 L18 -2 Z" fill="#ff9f1c"/>
    <circle cx="13" cy="-8" r="1.9" fill="#22303c"/>
    <path d="M-4 -3 Q4 -9 8 -2 Q2 3 -4 -3Z" fill="#00000033"/>
    <path d="M-2 11 v5 M5 11 v5" stroke="#8a5a33" stroke-width="2" stroke-linecap="round"/></g>`;
}

function butterfly(x: number, y: number, c1: string, c2: string, s = 1): string {
  return `<g transform="translate(${x} ${y}) scale(${s})">
    <ellipse cx="-11" cy="-7" rx="11" ry="8" fill="${c1}" transform="rotate(-28 -11 -7)"/>
    <ellipse cx="11" cy="-7" rx="11" ry="8" fill="${c1}" transform="rotate(28 11 -7)"/>
    <ellipse cx="-9" cy="7" rx="9" ry="7" fill="${c2}" transform="rotate(24 -9 7)"/>
    <ellipse cx="9" cy="7" rx="9" ry="7" fill="${c2}" transform="rotate(-24 9 7)"/>
    <circle cx="-11" cy="-8" r="3" fill="#ffffff88"/><circle cx="11" cy="-8" r="3" fill="#ffffff88"/>
    <ellipse cx="0" cy="0" rx="3.4" ry="11" fill="#3a2e4f"/>
    <path d="M-2 -10 Q-8 -18 -13 -19 M2 -10 Q8 -18 13 -19" fill="none" stroke="#3a2e4f" stroke-width="2" stroke-linecap="round"/></g>`;
}

function flower(x: number, y: number, petal: string, s = 1): string {
  const petals = Array.from({ length: 6 }, (_, i) => {
    const a = (i * Math.PI) / 3;
    return `<circle cx="${(Math.cos(a) * 7).toFixed(1)}" cy="${(Math.sin(a) * 7 - 16).toFixed(1)}" r="6" fill="${petal}"/>`;
  }).join('');
  return `<g transform="translate(${x} ${y}) scale(${s})">
    <path d="M0 0 V-12" stroke="#2f9e44" stroke-width="3.4" stroke-linecap="round"/>
    <path d="M0 -5 Q-10 -9 -12 -2 Q-5 1 0 -5Z" fill="#37b24d"/>
    ${petals}<circle cx="0" cy="-16" r="5" fill="#ffd93b"/></g>`;
}

function tulip(x: number, y: number, color: string, s = 1): string {
  return `<g transform="translate(${x} ${y}) scale(${s})">
    <path d="M0 0 V-14" stroke="#2f9e44" stroke-width="3.4" stroke-linecap="round"/>
    <path d="M0 -4 Q12 -12 13 -2 Q6 3 0 -4Z" fill="#37b24d"/>
    <path d="M-8 -26 Q-8 -12 0 -12 Q8 -12 8 -26 L4 -21 L0 -27 L-4 -21Z" fill="${color}"/></g>`;
}

function roundTree(
  x: number,
  y: number,
  s: number,
  leaf: string,
  leafDark: string,
  fruit?: string,
  fruitCount = 6,
): string {
  const fruits = fruit
    ? Array.from({ length: fruitCount }, (_, i) => {
        const pts: Array<[number, number]> = [
          [-26, -78], [4, -96], [28, -72], [-12, -58], [18, -50], [-34, -52],
          [36, -92], [0, -70],
        ];
        const [fx, fy] = pts[i % pts.length] as [number, number];
        return `<circle cx="${fx}" cy="${fy}" r="6.5" fill="${fruit}"/><path d="M${fx} ${fy - 6} q3 -5 7 -5" stroke="#5b3a1e" stroke-width="2" fill="none"/>`;
      }).join('')
    : '';
  return `<g transform="translate(${x} ${y}) scale(${s})">
    <path d="M-7 0 L-4 -44 Q0 -50 4 -44 L7 0Z" fill="#8a5a33"/>
    <path d="M-3 -34 Q-22 -48 -30 -62 M3 -38 Q20 -52 28 -64" stroke="#8a5a33" stroke-width="7" fill="none" stroke-linecap="round"/>
    <circle cx="-30" cy="-72" r="27" fill="${leaf}"/>
    <circle cx="30" cy="-74" r="28" fill="${leaf}"/>
    <circle cx="0" cy="-96" r="32" fill="${leaf}"/>
    <circle cx="-14" cy="-82" r="24" fill="${leafDark}" opacity="0.55"/>
    <circle cx="20" cy="-96" r="18" fill="#ffffff" opacity="0.18"/>
    ${fruits}</g>`;
}

function pine(x: number, y: number, s: number, color = '#2e7d5b', snow = false): string {
  const snowCap = snow
    ? `<path d="M0 -104 L14 -76 L4 -80 L0 -88 L-5 -79 L-14 -76Z" fill="#ffffff"/>
       <path d="M-24 -52 Q0 -64 24 -52 L18 -44 Q0 -54 -18 -44Z" fill="#ffffff" opacity="0.85"/>`
    : '';
  return `<g transform="translate(${x} ${y}) scale(${s})">
    <rect x="-5" y="-14" width="10" height="14" rx="2" fill="#7a4a21"/>
    <path d="M0 -108 L26 -62 H-26Z" fill="${color}"/>
    <path d="M0 -88 L34 -36 H-34Z" fill="${color}"/>
    <path d="M0 -64 L42 -8 H-42Z" fill="${color}"/>
    ${snowCap}</g>`;
}

function fence(x: number, y: number, w: number, color = '#c98d54'): string {
  const posts = Array.from({ length: Math.floor(w / 26) + 1 }, (_, i) => {
    const px = i * 26;
    return `<path d="M${px} 0 V-30 L${px + 6} -37 L${px + 12} -30 V0Z" fill="${color}"/>`;
  }).join('');
  return `<g transform="translate(${x} ${y})">
    <rect x="-4" y="-26" width="${w + 14}" height="6" rx="3" fill="${color}"/>
    <rect x="-4" y="-12" width="${w + 14}" height="6" rx="3" fill="${color}"/>
    ${posts}</g>`;
}

interface KidOpts {
  shirt: string;
  pants: string;
  skin?: string;
  hair?: string;
  hat?: string;
  dress?: boolean;
  armUp?: boolean;
}

/** Cute kid figure, ~78 units tall, feet at (x, y). */
function kid(x: number, y: number, s: number, o: KidOpts): string {
  const skin = o.skin ?? '#ffcf9e';
  const hair = o.hair ?? '#5b3a1e';
  const hat = o.hat
    ? `<path d="M-15 -64 A15 13 0 0 1 15 -64Z" fill="${o.hat}"/><rect x="-19" y="-66" width="38" height="6" rx="3" fill="${o.hat}"/>`
    : `<path d="M-14 -62 A14.5 14 0 0 1 14 -62 L14 -68 A14.5 12 0 0 0 -14 -68Z" fill="${hair}"/>
       <circle cx="-13" cy="-58" r="5" fill="${hair}"/><circle cx="13" cy="-58" r="5" fill="${hair}"/>`;
  const body = o.dress
    ? `<path d="M-11 -46 L11 -46 L19 -12 L-19 -12Z" fill="${o.shirt}"/>
       <circle cx="0" cy="-30" r="4" fill="#ffffffaa"/>`
    : `<rect x="-12" y="-47" width="24" height="26" rx="8" fill="${o.shirt}"/>
       <rect x="-11" y="-23" width="9" height="17" rx="4" fill="${o.pants}"/>
       <rect x="2" y="-23" width="9" height="17" rx="4" fill="${o.pants}"/>`;
  const legs = o.dress
    ? `<rect x="-9" y="-13" width="7" height="11" rx="3" fill="${skin}"/>
       <rect x="2" y="-13" width="7" height="11" rx="3" fill="${skin}"/>`
    : '';
  const armR = o.armUp
    ? `<path d="M11 -42 Q24 -52 26 -66" stroke="${skin}" stroke-width="7" fill="none" stroke-linecap="round"/>`
    : `<path d="M11 -42 Q20 -32 19 -20" stroke="${skin}" stroke-width="7" fill="none" stroke-linecap="round"/>`;
  return `<g transform="translate(${x} ${y}) scale(${s})">
    ${legs}
    <ellipse cx="-7" cy="-1" rx="7" ry="3.6" fill="#37474f"/>
    <ellipse cx="8" cy="-1" rx="7" ry="3.6" fill="#37474f"/>
    ${body}
    <path d="M-11 -42 Q-20 -32 -19 -20" stroke="${skin}" stroke-width="7" fill="none" stroke-linecap="round"/>
    ${armR}
    <circle cx="0" cy="-60" r="15" fill="${skin}"/>
    ${hat}
    <circle cx="-5.5" cy="-59" r="1.9" fill="#263238"/>
    <circle cx="5.5" cy="-59" r="1.9" fill="#263238"/>
    <path d="M-4.5 -52 Q0 -48 4.5 -52" fill="none" stroke="#263238" stroke-width="2.2" stroke-linecap="round"/>
    <circle cx="-10" cy="-53" r="3.4" fill="#ffb59e"/><circle cx="10" cy="-53" r="3.4" fill="#ffb59e"/>
  </g>`;
}

function cat(x: number, y: number, s: number, fur: string, bow?: string): string {
  const bowSvg = bow
    ? `<g transform="translate(11 -34)"><path d="M0 0 L-9 -6 V6Z M0 0 L9 -6 V6Z" fill="${bow}"/><circle r="3.4" fill="${bow}"/></g>`
    : '';
  return `<g transform="translate(${x} ${y}) scale(${s})">
    <path d="M14 -6 Q34 -10 32 -30" fill="none" stroke="${fur}" stroke-width="7" stroke-linecap="round"/>
    <ellipse cx="0" cy="-13" rx="17" ry="14" fill="${fur}"/>
    <ellipse cx="0" cy="-8" rx="9" ry="8" fill="#ffffff" opacity="0.75"/>
    <path d="M-15 -40 L-11 -54 L-3 -43Z M15 -40 L11 -54 L3 -43Z" fill="${fur}"/>
    <path d="M-12.5 -43 L-10.5 -50 L-6 -44Z M12.5 -43 L10.5 -50 L6 -44Z" fill="#ffb7c9"/>
    <circle cx="0" cy="-34" r="15" fill="${fur}"/>
    <circle cx="-5.5" cy="-35" r="2.1" fill="#263238"/>
    <circle cx="5.5" cy="-35" r="2.1" fill="#263238"/>
    <path d="M-2 -29 Q0 -27 2 -29 M0 -29 V-26" stroke="#263238" stroke-width="1.8" fill="none" stroke-linecap="round"/>
    <path d="M-16 -30 H-9 M16 -30 H9" stroke="#26323888" stroke-width="1.6" stroke-linecap="round"/>
    <ellipse cx="-9" cy="-1" rx="7" ry="3.4" fill="${fur}"/>
    <ellipse cx="9" cy="-1" rx="7" ry="3.4" fill="${fur}"/>
    ${bowSvg}</g>`;
}

function balloon(x: number, y: number, color: string, s = 1): string {
  return `<g transform="translate(${x} ${y}) scale(${s})">
    <path d="M0 22 Q-6 40 2 56" fill="none" stroke="#78909c" stroke-width="2"/>
    <ellipse cx="0" cy="0" rx="19" ry="23" fill="${color}"/>
    <ellipse cx="-7" cy="-9" rx="6" ry="10" fill="#ffffff" opacity="0.45" transform="rotate(-18 -7 -9)"/>
    <path d="M-4 22 L4 22 L0 28Z" fill="${color}"/></g>`;
}

function kite(x: number, y: number, c1: string, c2: string): string {
  return `<g transform="translate(${x} ${y})">
    <path d="M0 30 Q-14 62 4 92" fill="none" stroke="#78909c" stroke-width="2"/>
    <path d="M-10 52 l10 6 l-12 4Z M-4 74 l11 5 l-12 5Z" fill="${c2}"/>
    <path d="M0 -30 L24 0 L0 32 L-24 0Z" fill="${c1}"/>
    <path d="M0 -30 L24 0 L0 0Z" fill="${c2}"/>
    <path d="M0 32 L-24 0 L0 0Z" fill="${c2}" opacity="0.65"/>
    <path d="M0 -30 V32 M-24 0 H24" stroke="#ffffff88" stroke-width="2"/></g>`;
}

function mushroom(x: number, y: number, cap: string, s = 1): string {
  return `<g transform="translate(${x} ${y}) scale(${s})">
    <path d="M-7 0 L-5 -16 H5 L7 0Z" fill="#fff3d6"/>
    <path d="M-19 -14 A19 15 0 0 1 19 -14Z" fill="${cap}"/>
    <circle cx="-9" cy="-21" r="3.6" fill="#ffffff"/><circle cx="6" cy="-26" r="4.4" fill="#ffffff"/>
    <circle cx="12" cy="-17" r="2.8" fill="#ffffff"/></g>`;
}

function bush(x: number, y: number, s: number, color: string, berries?: string): string {
  const berrySvg = berries
    ? [[-18, -16], [2, -24], [18, -14], [-6, -8], [12, -26]]
        .map(([bx, by]) => `<circle cx="${bx}" cy="${by}" r="4" fill="${berries}"/>`)
        .join('')
    : '';
  return `<g transform="translate(${x} ${y}) scale(${s})">
    <circle cx="-20" cy="-12" r="17" fill="${color}"/>
    <circle cx="20" cy="-12" r="17" fill="${color}"/>
    <circle cx="0" cy="-24" r="20" fill="${color}"/>
    <circle cx="-8" cy="-30" r="9" fill="#ffffff" opacity="0.2"/>
    ${berrySvg}</g>`;
}

function grassTufts(points: Array<[number, number]>, color = '#2f9e44'): string {
  return points
    .map(
      ([x, y]) =>
        `<path d="M${x} ${y} q-3 -12 -8 -15 M${x} ${y} q0 -13 2 -17 M${x} ${y} q4 -11 9 -14" stroke="${color}" stroke-width="3" fill="none" stroke-linecap="round"/>`,
    )
    .join('');
}

function svgWrap(uid: string, sky: [string, string], body: string): string {
  return `<svg class="spot-illustration" viewBox="0 0 400 300" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
    <defs><linearGradient id="${uid}-sky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${sky[0]}"/><stop offset="1" stop-color="${sky[1]}"/>
    </linearGradient></defs>
    <rect width="400" height="300" fill="url(#${uid}-sky)"/>
    ${body}</svg>`;
}

// ------------------------------------------------------------------ garden

const garden: SpotIllustration = {
  id: 'garden',
  label: 'Κήπος',
  icon: '🌻',
  slots: [
    slot('sun-glasses', 'extra', 52, 50),
    slot('kite', 'missing', 322, 62),
    slot('bird-cloud', 'extra', 196, 44),
    slot('roof-color', 'changed', 128, 108),
    slot('chimney-smoke', 'extra', 196, 84),
    slot('curtain-color', 'changed', 92, 162),
    slot('door-color', 'changed', 150, 196),
    slot('mailbox-flag', 'changed', 238, 214),
    slot('tree-fruit', 'changed', 338, 138),
    slot('cat-bow', 'extra', 283, 226),
    slot('girl-dress', 'changed', 196, 262),
    slot('butterfly-color', 'changed', 292, 104),
    slot('balloon', 'moved', 356, 188, 40, 124),
    slot('mushroom-size', 'size', 44, 252),
    slot('flower-color', 'changed', 104, 272),
    slot('watering-can', 'missing', 244, 272),
    slot('bush-berries', 'changed', 36, 196),
  ],
  render: (v, uid) => {
    const roof = v('roof-color') ? '#7c4dff' : '#e4572e';
    const curtain = v('curtain-color') ? '#ffb703' : '#ff6b9d';
    const door = v('door-color') ? '#2a9d8f' : '#8a5a33';
    const dress = v('girl-dress') ? '#4361ee' : '#ef476f';
    return svgWrap(uid, ['#7fd4ff', '#e8fbff'], `
      ${sun(52, 50, 25)}
      ${v('sun-glasses') ? `<g><rect x="30" y="40" width="19" height="13" rx="6" fill="#263238"/><rect x="55" y="40" width="19" height="13" rx="6" fill="#263238"/><path d="M49 45 h6" stroke="#263238" stroke-width="4"/></g>` : ''}
      ${cloud(150, 42, 0.9)}
      ${cloud(262, 30, 0.7)}
      ${v('bird-cloud') ? songbird(196, 40, '#ff8a5c') : ''}
      ${v('kite') ? '' : kite(322, 58, '#ef476f', '#ffd93b')}
      ${gull(238, 78, 0.8)}${gull(272, 92, 0.65)}
      <path d="M0 196 Q110 168 220 190 T400 184 V300 H0Z" fill="#8fe388"/>
      <path d="M0 238 Q140 212 400 234 V300 H0Z" fill="#57b95e"/>
      <!-- cottage -->
      <g>
        <rect x="188" y="96" width="18" height="34" fill="#b08968"/>
        ${v('chimney-smoke') ? `<g fill="#ffffff" opacity="0.92"><circle cx="197" cy="86" r="8"/><circle cx="206" cy="72" r="11"/><circle cx="218" cy="56" r="14"/></g>` : ''}
        <rect x="66" y="140" width="128" height="92" rx="6" fill="#fff3d6"/>
        <rect x="66" y="140" width="128" height="92" rx="6" fill="none" stroke="#e3cfa3" stroke-width="3"/>
        <path d="M52 146 L130 92 L208 146Z" fill="${roof}"/>
        <path d="M52 146 L130 92 L208 146 L196 146 L130 102 L64 146Z" fill="#00000022"/>
        <circle cx="130" cy="128" r="13" fill="#bfe9ff" stroke="#8a5a33" stroke-width="4"/>
        <path d="M130 115 V141 M117 128 H143" stroke="#8a5a33" stroke-width="3"/>
        <rect x="78" y="156" width="30" height="34" rx="4" fill="#bfe9ff" stroke="#8a5a33" stroke-width="4"/>
        <path d="M78 156 h13 v34 h-13Z M95 156 h13 v34 h-13Z" fill="${curtain}"/>
        <rect x="156" y="156" width="30" height="34" rx="4" fill="#bfe9ff" stroke="#8a5a33" stroke-width="4"/>
        <path d="M156 156 h13 v34 h-13Z M173 156 h13 v34 h-13Z" fill="#ff6b9d"/>
        <path d="M128 232 V186 a12 12 0 0 1 24 0 V232Z" fill="${door}"/>
        <circle cx="146" cy="210" r="3.4" fill="#ffd93b"/>
        <rect x="120" y="232" width="40" height="7" rx="3" fill="#c9b18c"/>
        <g>${flower(84, 240, '#ff6b9d', 0.8)}${flower(104, 242, '#ffd93b', 0.8)}${flower(172, 240, '#c77dff', 0.8)}</g>
      </g>
      ${fence(216, 238, 104)}
      ${roundTree(340, 238, 0.92, '#3fae4a', '#2f8f3e', v('tree-fruit') ? '#ffd93b' : '#ef476f', 7)}
      ${bush(36, 222, 0.9, '#3fae4a', v('bush-berries') ? '#4361ee' : '#ef476f')}
      <path d="M140 300 L150 240 H168 L196 300Z" fill="#e8d5ae"/>
      <ellipse cx="160" cy="262" rx="12" ry="5" fill="#d9c08f"/>
      <ellipse cx="168" cy="284" rx="14" ry="6" fill="#d9c08f"/>
      <!-- mailbox -->
      <g transform="translate(238 214)">
        <rect x="-3" y="6" width="6" height="26" fill="#8a5a33"/>
        <path d="M-16 8 V-6 a16 12 0 0 1 32 0 V8Z" fill="#4361ee"/>
        <rect x="-16" y="4" width="32" height="5" fill="#3550c4"/>
        ${v('mailbox-flag')
          ? '<path d="M14 -4 V-24" stroke="#8a5a33" stroke-width="4"/><path d="M14 -24 h17 l-5 6 5 6 H14Z" fill="#ef476f"/>'
          : '<path d="M14 2 h18" stroke="#8a5a33" stroke-width="4" stroke-linecap="round"/><rect x="28" y="-4" width="6" height="12" rx="2" fill="#ef476f"/>'}
      </g>
      ${cat(272, 252, 0.85, '#f4a259', v('cat-bow') ? '#ef476f' : undefined)}
      ${kid(196, 292, 0.92, { shirt: dress, pants: dress, dress: true, hair: '#3a2e2e', armUp: true })}
      ${v('watering-can') ? '' : `<g transform="translate(244 272)">
        <path d="M-13 12 L-10 -8 H12 L15 12Z" fill="#2a9d8f"/>
        <path d="M12 -4 L28 -14 L32 -8 L15 4Z" fill="#21867a"/>
        <circle cx="31" cy="-12" r="5" fill="#21867a"/>
        <path d="M-10 -6 Q-24 -2 -20 10" fill="none" stroke="#21867a" stroke-width="4.5"/></g>`}
      ${butterfly(292, 104, v('butterfly-color') ? '#ff9f1c' : '#7c4dff', v('butterfly-color') ? '#ef476f' : '#4cc9f0', 0.9)}
      ${v('balloon') ? balloon(40, 122, '#ef476f', 0.95) : balloon(356, 186, '#ef476f', 0.95)}
      ${mushroom(44, 268, '#e63946', v('mushroom-size') ? 1.75 : 1)}
      ${flower(104, 286, v('flower-color') ? '#4361ee' : '#ff6b9d', 1.15)}
      ${tulip(70, 288, '#ffd93b', 1.1)}${tulip(320, 290, '#ff8a5c', 1.1)}
      ${flower(362, 284, '#c77dff', 1)}
      ${grassTufts([[24, 292], [128, 296], [286, 294], [384, 268]])}
    `);
  },
};

// ------------------------------------------------------------------- beach

const beach: SpotIllustration = {
  id: 'beach',
  label: 'Παραλία',
  icon: '🏖️',
  slots: [
    slot('sun-hat', 'extra', 54, 48),
    slot('gull-extra', 'extra', 176, 52),
    slot('boat-sail', 'changed', 252, 118),
    slot('boat-flag', 'missing', 252, 74),
    slot('fish-jump', 'extra', 182, 176),
    slot('palm-coconuts', 'changed', 356, 128),
    slot('umbrella-color', 'changed', 96, 188),
    slot('boy-shirt', 'changed', 196, 240),
    slot('crab', 'missing', 300, 262),
    slot('starfish-color', 'changed', 52, 268),
    slot('ball-pattern', 'changed', 248, 276),
    slot('castle-flag', 'changed', 340, 222),
    slot('bucket-color', 'changed', 150, 276),
    slot('towel-stripes', 'changed', 96, 264),
    slot('shell-moved', 'moved', 158, 234, 214, 250),
    slot('kite-beach', 'missing', 196, 96),
    slot('ice-cream', 'extra', 238, 220),
  ],
  render: (v, uid) => {
    const sail = v('boat-sail') ? '#ffd93b' : '#ffffff';
    const umbrella = v('umbrella-color') ? '#4361ee' : '#ef476f';
    return svgWrap(uid, ['#63c7ff', '#dff7ff'], `
      ${sun(54, 48, 24)}
      ${v('sun-hat') ? `<g transform="translate(54 34)"><path d="M-20 4 A20 15 0 0 1 20 4Z" fill="#ff9f1c"/><ellipse cx="0" cy="5" rx="30" ry="6" fill="#ffb703"/></g>` : ''}
      ${cloud(150, 40, 0.85)}${cloud(330, 34, 0.7)}
      ${gull(120, 84, 0.9)}${gull(226, 66, 0.75)}
      ${v('gull-extra') ? gull(176, 52, 1.05, '#22303c') : ''}
      ${v('kite-beach') ? '' : kite(196, 88, '#2a9d8f', '#ffd93b')}
      <!-- sea -->
      <path d="M0 148 Q60 136 120 146 T240 144 T400 142 V226 H0Z" fill="#1e9bd8"/>
      <path d="M0 176 Q70 164 140 174 T280 172 T400 170 V226 H0Z" fill="#38b6e8" opacity="0.8"/>
      <g fill="none" stroke="#ffffff" stroke-width="4" stroke-linecap="round" opacity="0.85">
        <path d="M18 196 q14 -9 28 0"/><path d="M96 210 q14 -9 28 0"/>
        <path d="M196 192 q14 -9 28 0"/><path d="M330 206 q14 -9 28 0"/>
      </g>
      <!-- sailboat -->
      <g transform="translate(252 150)">
        <path d="M0 -78 V-6" stroke="#8a5a33" stroke-width="5" stroke-linecap="round"/>
        ${v('boat-flag') ? '' : '<path d="M0 -78 h26 l-7 8 7 8 H0Z" fill="#ef476f"/>'}
        <path d="M4 -70 L4 -12 L44 -12Z" fill="${sail}"/>
        <path d="M-4 -62 L-4 -12 L-34 -12Z" fill="#ffd93b"/>
        <path d="M-46 -6 H50 L36 16 H-32Z" fill="#b5651d"/>
        <rect x="-46" y="-10" width="96" height="7" rx="3" fill="#8a4b12"/>
        <circle cx="-18" cy="4" r="4.5" fill="#fff3d6"/><circle cx="2" cy="4" r="4.5" fill="#fff3d6"/><circle cx="22" cy="4" r="4.5" fill="#fff3d6"/>
      </g>
      ${v('fish-jump') ? `<g transform="translate(182 176) rotate(-24)">
        <path d="M-24 0 Q0 -16 24 0 Q0 16 -24 0Z" fill="#ff9f1c"/>
        <path d="M-24 0 L-38 -12 V12Z" fill="#f77f00"/>
        <circle cx="13" cy="-3" r="3" fill="#22303c"/>
        <path d="M2 -10 Q8 0 2 10" fill="none" stroke="#f77f00" stroke-width="3"/></g>
        <path d="M160 196 q8 -8 16 0 M190 198 q8 -8 16 0" stroke="#ffffff" stroke-width="3.4" fill="none" stroke-linecap="round"/>` : ''}
      <!-- sand -->
      <path d="M0 224 Q120 206 240 220 T400 216 V300 H0Z" fill="#ffe3a3"/>
      <path d="M0 224 Q120 206 240 220 T400 216 L400 230 Q240 234 120 222 Q40 216 0 234Z" fill="#ffffff" opacity="0.75"/>
      <!-- palm -->
      <g transform="translate(362 252)">
        <path d="M0 0 Q-6 -58 -22 -104" fill="none" stroke="#a9744f" stroke-width="11" stroke-linecap="round"/>
        <g stroke="#2f9e44" stroke-width="8" fill="none" stroke-linecap="round">
          <path d="M-22 -104 Q-58 -124 -84 -106"/><path d="M-22 -104 Q-48 -136 -74 -134"/>
          <path d="M-22 -104 Q-16 -140 8 -148"/><path d="M-22 -104 Q10 -128 34 -116"/>
          <path d="M-22 -104 Q14 -104 30 -84"/>
        </g>
        ${v('palm-coconuts')
          ? '<circle cx="-30" cy="-96" r="8" fill="#7a4a21"/><circle cx="-14" cy="-94" r="8" fill="#7a4a21"/><circle cx="-22" cy="-84" r="8" fill="#7a4a21"/>'
          : '<circle cx="-30" cy="-96" r="8" fill="#7a4a21"/>'}
      </g>
      <!-- umbrella + towel -->
      <g transform="translate(96 252)">
        <path d="M0 0 L6 -58" stroke="#8a5a33" stroke-width="5" stroke-linecap="round"/>
        <path d="M-58 -52 A62 40 0 0 1 66 -52 Q52 -40 38 -52 Q24 -40 10 -52 Q-4 -40 -18 -52 Q-32 -40 -44 -52 Q-52 -44 -58 -52Z" fill="${umbrella}"/>
        <path d="M-20 -80 A62 40 0 0 1 22 -82 L10 -52 Q-4 -40 -18 -52Z" fill="#ffffff" opacity="0.85"/>
        <circle cx="4" cy="-88" r="5" fill="#ffd93b"/>
      </g>
      <g transform="translate(96 262)">
        <rect x="-42" y="-8" width="84" height="26" rx="6" fill="${v('towel-stripes') ? '#2a9d8f' : '#ef476f'}"/>
        <rect x="-42" y="-1" width="84" height="6" fill="#ffffff"/>
        <rect x="-42" y="9" width="84" height="6" fill="#ffffff"/>
      </g>
      ${kid(196, 292, 0.95, { shirt: v('boy-shirt') ? '#ffd93b' : '#4361ee', pants: '#ef476f', hair: '#263238', armUp: true })}
      ${v('ice-cream') ? `<g transform="translate(238 218)">
        <path d="M-9 6 L0 30 L9 6Z" fill="#e0a458"/>
        <circle cx="0" cy="-2" r="12" fill="#ff8fab"/>
        <circle cx="-7" cy="4" r="8" fill="#ff8fab"/><circle cx="7" cy="4" r="8" fill="#ff8fab"/>
        <circle cx="0" cy="-15" r="4.5" fill="#d90429"/></g>` : ''}
      <!-- bucket + spade -->
      <g transform="translate(150 276)">
        <path d="M-15 -14 H15 L11 16 H-11Z" fill="${v('bucket-color') ? '#7c4dff' : '#e63946'}"/>
        <path d="M-15 -14 Q0 -30 15 -14" fill="none" stroke="#78909c" stroke-width="3.4"/>
        <rect x="-15" y="-17" width="30" height="6" rx="3" fill="#ffd93b"/>
        <path d="M20 14 L34 -6" stroke="#2a9d8f" stroke-width="5" stroke-linecap="round"/>
        <path d="M34 -6 l8 -8 6 6 -8 8Z" fill="#2a9d8f"/>
      </g>
      <!-- beach ball -->
      <g transform="translate(248 276)">
        <circle r="19" fill="#ffffff"/>
        <path d="M0 -19 A19 19 0 0 1 16 10 L0 0Z" fill="${v('ball-pattern') ? '#2a9d8f' : '#ef476f'}"/>
        <path d="M0 -19 A19 19 0 0 0 -16 10 L0 0Z" fill="#ffd93b"/>
        <path d="M-16 10 A19 19 0 0 0 16 10 L0 0Z" fill="#4361ee"/>
        <circle r="19" fill="none" stroke="#00000018" stroke-width="2"/>
      </g>
      <!-- sandcastle -->
      <g transform="translate(340 252)">
        <rect x="-30" y="-26" width="60" height="30" rx="4" fill="#f2c879"/>
        <rect x="-38" y="-44" width="20" height="48" rx="4" fill="#f2c879"/>
        <rect x="18" y="-44" width="20" height="48" rx="4" fill="#f2c879"/>
        <path d="M-38 -44 h7 v-7 h6 v7 h7Z M18 -44 h7 v-7 h6 v7 h7Z" fill="#e8b45f"/>
        <path d="M-8 4 V-12 a8 8 0 0 1 16 0 V4Z" fill="#c98d54"/>
        <path d="M0 -26 V-58" stroke="#8a5a33" stroke-width="3.4"/>
        <path d="M0 -58 h22 l-6 7 6 7 H0Z" fill="${v('castle-flag') ? '#4361ee' : '#ef476f'}"/>
      </g>
      ${v('crab') ? '' : `<g transform="translate(300 268)">
        <ellipse cx="0" cy="0" rx="17" ry="12" fill="#e63946"/>
        <circle cx="-7" cy="-13" r="3.4" fill="#ffffff"/><circle cx="7" cy="-13" r="3.4" fill="#ffffff"/>
        <circle cx="-7" cy="-13" r="1.8" fill="#22303c"/><circle cx="7" cy="-13" r="1.8" fill="#22303c"/>
        <path d="M-5 2 Q0 6 5 2" stroke="#7f1d1d" stroke-width="2.4" fill="none" stroke-linecap="round"/>
        <circle cx="-24" cy="-12" r="9" fill="#e63946"/><circle cx="24" cy="-12" r="9" fill="#e63946"/>
        <path d="M-24 -20 l6 7 M24 -20 l-6 7" stroke="#fff3d6" stroke-width="3.4"/>
        <path d="M-16 6 l-12 7 M16 6 l12 7 M-15 11 l-9 9 M15 11 l9 9" stroke="#c92a2a" stroke-width="4" stroke-linecap="round"/></g>`}
      <g transform="translate(52 272)">
        <path d="M0 -20 L6 -7 L20 -6 L9 3 L13 17 L0 9 L-13 17 L-9 3 L-20 -6 L-6 -7Z" fill="${v('starfish-color') ? '#7c4dff' : '#ff9f1c'}"/>
        <circle cx="0" cy="-2" r="2.6" fill="#ffffff88"/>
        <circle cx="-8" cy="6" r="2" fill="#ffffff88"/><circle cx="8" cy="6" r="2" fill="#ffffff88"/>
      </g>
      ${(() => { const sx = v('shell-moved') ? 214 : 158; const sy = v('shell-moved') ? 250 : 234;
        return `<g transform="translate(${sx} ${sy})">
        <path d="M-16 10 A17 15 0 0 1 16 10Z" fill="#ffb7c9"/>
        <path d="M0 -5 V10 M-9 -1 L-5 10 M9 -1 L5 10" stroke="#ff8fab" stroke-width="2.6"/></g>`; })()}
      <ellipse cx="30" cy="292" rx="16" ry="5" fill="#f2c879"/>
      <ellipse cx="376" cy="288" rx="18" ry="5" fill="#f2c879"/>
    `);
  },
};

// -------------------------------------------------------------------- farm

const farm: SpotIllustration = {
  id: 'farm',
  label: 'Φάρμα',
  icon: '🚜',
  slots: [
    slot('sun-face', 'changed', 52, 48),
    slot('windmill', 'missing', 338, 92),
    slot('barn-door', 'changed', 108, 196),
    slot('barn-window', 'extra', 108, 140),
    slot('cow-bell', 'extra', 212, 216),
    slot('cow-spots', 'changed', 196, 196),
    slot('pig-bow', 'extra', 316, 248),
    slot('chicks', 'changed', 258, 278),
    slot('tractor-color', 'changed', 66, 262),
    slot('hay-bale', 'missing', 356, 196),
    slot('apple-tree', 'changed', 282, 150),
    slot('scarecrow-hat', 'changed', 238, 148),
    slot('duck-moved', 'moved', 120, 274, 162, 280),
    slot('carrots', 'changed', 206, 282),
    slot('rooster', 'missing', 250, 196),
    slot('cloud-rain', 'extra', 196, 44),
    slot('fence-cat', 'extra', 36, 196),
  ],
  render: (v, uid) => svgWrap(uid, ['#8fdcff', '#fff6d8'], `
      ${sun(52, 48, 24, !v('sun-face'))}
      ${v('sun-face') ? `<g><circle cx="44" cy="44" r="3" fill="#7a4a00"/><circle cx="60" cy="44" r="3" fill="#7a4a00"/><path d="M44 58 Q52 52 60 58" fill="none" stroke="#7a4a00" stroke-width="3" stroke-linecap="round"/></g>` : ''}
      ${cloud(150, 40, 0.85)}
      ${v('cloud-rain')
        ? `${cloud(196, 40, 0.95, '#b8c7d9')}<g stroke="#4361ee" stroke-width="3.4" stroke-linecap="round"><path d="M172 62 l-5 12 M196 64 l-5 12 M220 62 l-5 12"/></g>`
        : cloud(250, 34, 0.7)}
      ${gull(300, 60, 0.7, '#5b7a94')}
      <path d="M0 188 Q120 160 240 182 T400 176 V300 H0Z" fill="#a5dd7a"/>
      <path d="M0 240 Q160 216 400 236 V300 H0Z" fill="#7cc24f"/>
      <!-- barn -->
      <g>
        <rect x="52" y="140" width="112" height="92" rx="5" fill="#c0392b"/>
        <path d="M40 144 L108 96 L176 144Z" fill="#8e2f24"/>
        <path d="M40 144 L108 96 L176 144 L162 144 L108 108 L54 144Z" fill="#00000026"/>
        ${v('barn-window')
          ? '<circle cx="108" cy="132" r="14" fill="#ffe066" stroke="#ffffff" stroke-width="4"/><path d="M108 118 V146 M94 132 H122" stroke="#ffffff" stroke-width="3"/>'
          : '<rect x="94" y="118" width="28" height="26" rx="3" fill="#7a241b"/><path d="M94 118 l28 26 M122 118 l-28 26" stroke="#ffffff" stroke-width="3.4"/>'}
        <rect x="82" y="176" width="52" height="56" fill="${v('barn-door') ? '#2a9d8f' : '#96281b'}"/>
        <path d="M82 176 l52 56 M134 176 l-52 56 M108 176 V232" stroke="#ffffff" stroke-width="4"/>
        <rect x="82" y="176" width="52" height="56" fill="none" stroke="#ffffff" stroke-width="4"/>
        <rect x="140" y="160" width="20" height="20" rx="3" fill="#bfe9ff" stroke="#ffffff" stroke-width="3.4"/>
      </g>
      <!-- silo -->
      <g>
        <rect x="168" y="128" width="34" height="104" fill="#cfd8dc"/>
        <path d="M168 132 a17 16 0 0 1 34 0Z" fill="#90a4ae"/>
        <path d="M168 160 H202 M168 192 H202" stroke="#90a4ae" stroke-width="3"/>
      </g>
      ${v('windmill') ? '' : `<g transform="translate(338 150)">
        <path d="M-16 82 L-5 -34 H5 L16 82Z" fill="#b08968"/>
        <path d="M-12 40 H12 M-9 4 H9" stroke="#8a5a33" stroke-width="4"/>
        <g transform="translate(0 -44)">
          <path d="M0 0 L10 -38 L22 -34 L8 2Z" fill="#eceff1"/>
          <path d="M0 0 L38 10 L34 22 L-2 8Z" fill="#eceff1"/>
          <path d="M0 0 L-10 38 L-22 34 L-8 -2Z" fill="#eceff1"/>
          <path d="M0 0 L-38 -10 L-34 -22 L2 -8Z" fill="#eceff1"/>
          <circle r="7" fill="#e63946"/>
        </g></g>`}
      ${roundTree(282, 224, 0.78, '#3fae4a', '#2f8f3e', v('apple-tree') ? '#ffd93b' : '#ef476f', 6)}
      ${fence(8, 240, 78, '#a9744f')}
      ${v('fence-cat') ? cat(36, 216, 0.62, '#90a4ae') : ''}
      <!-- scarecrow -->
      <g transform="translate(238 198)">
        <path d="M0 36 V-30" stroke="#8a5a33" stroke-width="6" stroke-linecap="round"/>
        <path d="M-30 -16 H30" stroke="#8a5a33" stroke-width="6" stroke-linecap="round"/>
        <rect x="-17" y="-28" width="34" height="42" rx="8" fill="#4361ee"/>
        <rect x="-17" y="-28" width="34" height="12" fill="#ef476f"/>
        <circle cx="0" cy="-44" r="15" fill="#ffe0b2"/>
        <circle cx="-5" cy="-46" r="2" fill="#263238"/><circle cx="5" cy="-46" r="2" fill="#263238"/>
        <path d="M-5 -38 Q0 -34 5 -38" stroke="#263238" stroke-width="2.2" fill="none" stroke-linecap="round"/>
        ${v('scarecrow-hat')
          ? '<path d="M-15 -52 A15 13 0 0 1 15 -52Z" fill="#7c4dff"/><rect x="-21" y="-54" width="42" height="6" rx="3" fill="#7c4dff"/>'
          : '<path d="M-15 -52 A15 13 0 0 1 15 -52Z" fill="#ffd93b"/><rect x="-21" y="-54" width="42" height="6" rx="3" fill="#ffb703"/>'}
        <path d="M-30 -16 l-8 10 M30 -16 l8 10" stroke="#ffd93b" stroke-width="5" stroke-linecap="round"/>
      </g>
      <!-- cow -->
      <g transform="translate(212 238)">
        <rect x="-34" y="-8" width="11" height="26" rx="5" fill="#ffffff"/>
        <rect x="22" y="-8" width="11" height="26" rx="5" fill="#ffffff"/>
        <rect x="-34" y="12" width="11" height="7" rx="3" fill="#5d4037"/>
        <rect x="22" y="12" width="11" height="7" rx="3" fill="#5d4037"/>
        <ellipse cx="0" cy="-24" rx="44" ry="27" fill="#ffffff"/>
        ${v('cow-spots')
          ? '<ellipse cx="-18" cy="-32" rx="15" ry="11" fill="#8d5a2b"/><ellipse cx="18" cy="-16" rx="13" ry="10" fill="#8d5a2b"/><ellipse cx="2" cy="-42" rx="11" ry="8" fill="#8d5a2b"/>'
          : '<ellipse cx="-18" cy="-32" rx="15" ry="11" fill="#37474f"/><ellipse cx="18" cy="-16" rx="13" ry="10" fill="#37474f"/><ellipse cx="2" cy="-42" rx="11" ry="8" fill="#37474f"/>'}
        <path d="M42 -36 Q56 -28 52 -6" fill="none" stroke="#ffffff" stroke-width="6" stroke-linecap="round"/>
        <circle cx="52" cy="-4" r="6" fill="#37474f"/>
        <g transform="translate(-48 -40)">
          <ellipse cx="-14" cy="-6" rx="10" ry="6" fill="#ffb7c9" transform="rotate(-30 -14 -6)"/>
          <ellipse cx="14" cy="-6" rx="10" ry="6" fill="#ffb7c9" transform="rotate(30 14 -6)"/>
          <path d="M-10 -14 Q-14 -24 -20 -26 M10 -14 Q14 -24 20 -26" stroke="#e8d5ae" stroke-width="5" fill="none" stroke-linecap="round"/>
          <ellipse cx="0" cy="0" rx="19" ry="17" fill="#ffffff"/>
          <ellipse cx="0" cy="9" rx="13" ry="9" fill="#ffb7c9"/>
          <circle cx="-5" cy="9" r="2.4" fill="#c2185b"/><circle cx="5" cy="9" r="2.4" fill="#c2185b"/>
          <circle cx="-7" cy="-5" r="2.6" fill="#263238"/><circle cx="7" cy="-5" r="2.6" fill="#263238"/>
        </g>
        ${v('cow-bell') ? '<g transform="translate(-48 -16)"><rect x="-13" y="-6" width="26" height="7" rx="3" fill="#e63946"/><circle cx="0" cy="8" r="8" fill="#ffd93b"/><circle cx="0" cy="11" r="2.6" fill="#b8860b"/></g>' : ''}
      </g>
      <!-- pig -->
      <g transform="translate(316 262)">
        <rect x="-24" y="-4" width="9" height="18" rx="4" fill="#ff8fab"/>
        <rect x="14" y="-4" width="9" height="18" rx="4" fill="#ff8fab"/>
        <ellipse cx="0" cy="-16" rx="32" ry="21" fill="#ffb7c9"/>
        <path d="M30 -24 q12 -4 8 -14" fill="none" stroke="#ff8fab" stroke-width="4" stroke-linecap="round"/>
        <circle cx="-30" cy="-24" r="16" fill="#ffb7c9"/>
        <path d="M-42 -36 l-3 -11 11 5Z M-20 -38 l3 -11 8 8Z" fill="#ff8fab"/>
        <ellipse cx="-38" cy="-20" rx="8" ry="6.5" fill="#ff8fab"/>
        <circle cx="-40" cy="-20" r="1.8" fill="#c2185b"/><circle cx="-35" cy="-20" r="1.8" fill="#c2185b"/>
        <circle cx="-28" cy="-29" r="2.4" fill="#263238"/>
        ${v('pig-bow') ? '<g transform="translate(-24 -42)"><path d="M0 0 L-11 -7 V7Z M0 0 L11 -7 V7Z" fill="#ef476f"/><circle r="4" fill="#d90429"/></g>' : ''}
      </g>
      <!-- tractor -->
      <g transform="translate(66 276)">
        <rect x="-34" y="-34" width="40" height="24" rx="6" fill="${v('tractor-color') ? '#4361ee' : '#2f9e44'}"/>
        <rect x="-30" y="-56" width="30" height="26" rx="5" fill="${v('tractor-color') ? '#3550c4' : '#27853a'}"/>
        <rect x="-26" y="-52" width="22" height="17" rx="3" fill="#bfe9ff"/>
        <rect x="8" y="-44" width="7" height="22" rx="3" fill="#37474f"/>
        <circle cx="-22" cy="0" r="17" fill="#263238"/><circle cx="-22" cy="0" r="8" fill="#ffd93b"/>
        <circle cx="24" cy="4" r="11" fill="#263238"/><circle cx="24" cy="4" r="5" fill="#ffd93b"/>
      </g>
      ${v('hay-bale') ? '' : `<g transform="translate(356 214)">
        <circle r="21" fill="#f2c94c"/>
        <circle r="14" fill="none" stroke="#d9a62e" stroke-width="4"/>
        <circle r="7" fill="none" stroke="#d9a62e" stroke-width="3.4"/>
      </g>`}
      <!-- chicken + chicks -->
      <g transform="translate(262 258)">
        <ellipse cx="0" cy="-12" rx="17" ry="14" fill="#ffffff"/>
        <path d="M14 -18 l14 -10 -3 16Z" fill="#eceff1"/>
        <circle cx="-15" cy="-26" r="9" fill="#ffffff"/>
        <circle cx="-19" cy="-35" r="4.4" fill="#e63946"/><circle cx="-13" cy="-37" r="4.4" fill="#e63946"/>
        <path d="M-24 -26 l-9 3 9 4Z" fill="#ff9f1c"/>
        <circle cx="-17" cy="-27" r="1.9" fill="#263238"/>
        <path d="M-3 1 v7 M6 1 v7" stroke="#ff9f1c" stroke-width="2.6" stroke-linecap="round"/>
      </g>
      ${Array.from({ length: v('chicks') ? 4 : 2 }, (_, i) => {
        const cx = 238 + i * 17;
        return `<g transform="translate(${cx} 284)">
          <ellipse cx="0" cy="-6" rx="8" ry="6.5" fill="#ffd93b"/>
          <circle cx="-7" cy="-11" r="5" fill="#ffd93b"/>
          <path d="M-12 -11 l-6 2 6 2.6Z" fill="#ff9f1c"/>
          <circle cx="-8" cy="-12" r="1.3" fill="#263238"/></g>`;
      }).join('')}
      ${v('rooster') ? '' : `<g transform="translate(250 212)">
        <path d="M12 -14 Q30 -30 26 -44 Q36 -26 24 -8Z" fill="#2a9d8f"/>
        <path d="M10 -10 Q28 -16 30 -30 Q36 -12 18 -2Z" fill="#4361ee"/>
        <ellipse cx="0" cy="-10" rx="16" ry="13" fill="#f4a259"/>
        <circle cx="-15" cy="-24" r="8.5" fill="#f4a259"/>
        <circle cx="-19" cy="-33" r="4.6" fill="#e63946"/><circle cx="-13" cy="-35" r="4.6" fill="#e63946"/>
        <path d="M-23 -24 l-10 3 10 4Z" fill="#ff9f1c"/>
        <circle cx="-17" cy="-25" r="1.9" fill="#263238"/>
        <path d="M-3 2 v8 M6 2 v8" stroke="#ff9f1c" stroke-width="2.6" stroke-linecap="round"/>
      </g>`}
      <!-- pond + duck -->
      <ellipse cx="120" cy="284" rx="42" ry="13" fill="#7fd4ff"/>
      <ellipse cx="120" cy="282" rx="32" ry="9" fill="#a8e4ff"/>
      ${`<g transform="translate(${v('duck-moved') ? 162 : 120} ${v('duck-moved') ? 278 : 276})">
        <ellipse cx="0" cy="0" rx="16" ry="10" fill="#ffd93b"/>
        <path d="M13 -3 l11 -7 -2 11Z" fill="#f2c94c"/>
        <circle cx="-13" cy="-10" r="8" fill="#ffd93b"/>
        <path d="M-20 -10 h-11 l4 6 h8Z" fill="#ff9f1c"/>
        <circle cx="-15" cy="-12" r="1.8" fill="#263238"/></g>`}
      <!-- carrots -->
      ${[188, 206, 224].map((cx) => `<g transform="translate(${cx} 292)">
        <path d="M0 -12 q-6 -12 -12 -14 M0 -12 q0 -14 3 -18 M0 -12 q7 -11 13 -12" stroke="#2f9e44" stroke-width="3.6" fill="none" stroke-linecap="round"/>
        <path d="M-7 -12 H7 L0 ${v('carrots') ? 12 : 2}Z" fill="#ff8a3d"/></g>`).join('')}
      ${flower(372, 286, '#ff6b9d', 0.95)}${flower(30, 288, '#c77dff', 0.9)}
      ${grassTufts([[96, 258], [300, 292], [384, 258]])}
    `),
};

// ------------------------------------------------------------------- space

const space: SpotIllustration = {
  id: 'space',
  label: 'Διάστημα',
  icon: '🚀',
  slots: [
    slot('moon-craters', 'changed', 54, 54),
    slot('ring-planet', 'changed', 336, 70),
    slot('rocket-fin', 'changed', 112, 198),
    slot('rocket-window', 'extra', 156, 172),
    slot('flame-size', 'size', 166, 216),
    slot('ufo-lights', 'changed', 262, 118),
    slot('alien-antenna', 'extra', 262, 84),
    slot('comet', 'missing', 84, 140),
    slot('big-star', 'extra', 210, 44),
    slot('satellite', 'missing', 352, 160),
    slot('astronaut-flag', 'changed', 148, 246),
    slot('robot-eyes', 'changed', 306, 214),
    slot('small-planet', 'changed', 216, 188),
    slot('crater-rock', 'missing', 356, 262),
    slot('earth', 'extra', 44, 196),
    slot('alien-cat', 'moved', 176, 264, 222, 264),
    slot('star-color', 'changed', 118, 44),
  ],
  render: (v, uid) => {
    const stars: Array<[number, number, number]> = [
      [26, 110, 2.6], [96, 84, 2.2], [190, 96, 2.6], [238, 36, 2.2],
      [300, 150, 2.4], [374, 118, 2.6], [60, 238, 2], [330, 210, 2.2],
      [206, 140, 2], [140, 196, 2], [24, 160, 2.2], [386, 36, 2.4],
    ];
    const starSvg = stars
      .map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="#ffffff"/>`)
      .join('');
    const sparkle = (x: number, y: number, s: number, color: string) =>
      `<path d="M${x} ${y - 12 * s} L${x + 3.4 * s} ${y - 3.4 * s} L${x + 12 * s} ${y} L${x + 3.4 * s} ${y + 3.4 * s} L${x} ${y + 12 * s} L${x - 3.4 * s} ${y + 3.4 * s} L${x - 12 * s} ${y} L${x - 3.4 * s} ${y - 3.4 * s}Z" fill="${color}"/>`;
    return svgWrap(uid, ['#141a45', '#3b3f7d'], `
      ${starSvg}
      ${sparkle(118, 44, 1, v('star-color') ? '#ff8fab' : '#ffe066')}
      ${sparkle(288, 176, 0.7, '#a8e4ff')}
      ${v('big-star') ? sparkle(210, 44, 1.7, '#ffd93b') : sparkle(210, 44, 0.55, '#ffffff')}
      <!-- moon -->
      <g>
        <circle cx="54" cy="54" r="30" fill="#f4f1de"/>
        ${v('moon-craters')
          ? '<circle cx="42" cy="44" r="7" fill="#ddd8c4"/><circle cx="66" cy="62" r="5.4" fill="#ddd8c4"/><circle cx="50" cy="70" r="4.4" fill="#ddd8c4"/><circle cx="70" cy="38" r="4" fill="#ddd8c4"/>'
          : '<circle cx="42" cy="44" r="7" fill="#ddd8c4"/>'}
        <circle cx="46" cy="52" r="2.6" fill="#8a8570"/><circle cx="62" cy="52" r="2.6" fill="#8a8570"/>
        <path d="M47 62 Q54 67 61 62" fill="none" stroke="#8a8570" stroke-width="2.4" stroke-linecap="round"/>
      </g>
      <!-- ringed planet -->
      <g transform="translate(336 70)">
        <ellipse cx="0" cy="6" rx="52" ry="13" fill="none" stroke="${v('ring-planet') ? '#ff8fab' : '#ffd93b'}" stroke-width="7" transform="rotate(-14)"/>
        <circle r="29" fill="#c77dff"/>
        <path d="M-29 -8 Q0 4 29 -8 L29 4 Q0 16 -29 4Z" fill="#a55eea"/>
        <path d="M-24 14 Q0 24 24 14 L18 24 Q0 31 -18 24Z" fill="#e0aaff"/>
        <ellipse cx="0" cy="6" rx="52" ry="13" fill="none" stroke="${v('ring-planet') ? '#ff8fab' : '#ffd93b'}" stroke-width="7" stroke-dasharray="90 240" stroke-dashoffset="-24" transform="rotate(-14)"/>
      </g>
      ${v('comet') ? '' : `<g transform="translate(84 140) rotate(24)">
        <path d="M0 0 L-58 -13 L-46 0 L-58 13Z" fill="#7fd4ff" opacity="0.75"/>
        <path d="M0 0 L-40 -7 L-34 0 L-40 7Z" fill="#dff7ff"/>
        <circle r="12" fill="#a8e4ff"/><circle cx="-3" cy="-3" r="4" fill="#ffffff"/></g>`}
      ${v('earth') ? `<g transform="translate(44 196)">
        <circle r="24" fill="#4361ee"/>
        <path d="M-18 -10 q12 -10 22 -2 q-4 10 -14 10 q-10 0 -8 -8Z" fill="#37b24d"/>
        <path d="M2 8 q14 -4 18 6 q-8 10 -18 6 q-6 -6 0 -12Z" fill="#37b24d"/>
        <path d="M-22 8 q8 -4 12 2 q-4 8 -12 4Z" fill="#ffffff" opacity="0.85"/></g>` : ''}
      <!-- rocket -->
      <g transform="translate(150 150) rotate(14)">
        <path d="M-16 34 Q-44 52 -42 78 L-14 58Z" fill="${v('rocket-fin') ? '#2a9d8f' : '#e63946'}"/>
        <path d="M16 34 Q44 52 42 78 L14 58Z" fill="${v('rocket-fin') ? '#2a9d8f' : '#e63946'}"/>
        <path d="M0 -78 Q26 -44 24 10 L20 52 H-20 L-24 10 Q-26 -44 0 -78Z" fill="#f1f5f9"/>
        <path d="M0 -78 Q14 -58 19 -34 H-19 Q-14 -58 0 -78Z" fill="#e63946"/>
        <circle cx="0" cy="-8" r="15" fill="#7fd4ff" stroke="#90a4ae" stroke-width="5"/>
        <circle cx="-5" cy="-13" r="4.4" fill="#ffffff" opacity="0.85"/>
        ${v('rocket-window')
          ? '<circle cx="0" cy="26" r="10" fill="#7fd4ff" stroke="#90a4ae" stroke-width="4"/><circle cx="-3" cy="22" r="3" fill="#ffffff" opacity="0.85"/>'
          : '<rect x="-14" y="20" width="28" height="10" rx="5" fill="#ffd93b"/>'}
        <rect x="-20" y="46" width="40" height="10" rx="4" fill="#90a4ae"/>
        ${v('flame-size')
          ? '<path d="M-13 56 Q0 118 13 56 Q6 70 0 66 Q-6 70 -13 56Z" fill="#ff9f1c"/><path d="M-7 56 Q0 92 7 56Z" fill="#ffd93b"/>'
          : '<path d="M-11 56 Q0 88 11 56 Q5 66 0 63 Q-5 66 -11 56Z" fill="#ff9f1c"/><path d="M-5 56 Q0 76 5 56Z" fill="#ffd93b"/>'}
      </g>
      <!-- UFO + alien -->
      <g transform="translate(262 118)">
        <path d="M-30 -12 A32 26 0 0 1 30 -12Z" fill="#a8e4ff" opacity="0.9"/>
        <circle cx="0" cy="-26" r="13" fill="#8ce99a"/>
        <ellipse cx="-5" cy="-27" rx="3" ry="4.6" fill="#22303c" transform="rotate(-16 -5 -27)"/>
        <ellipse cx="5" cy="-27" rx="3" ry="4.6" fill="#22303c" transform="rotate(16 5 -27)"/>
        <path d="M-4 -18 Q0 -15 4 -18" stroke="#22303c" stroke-width="2" fill="none" stroke-linecap="round"/>
        ${v('alien-antenna')
          ? '<path d="M0 -38 Q2 -50 10 -54" stroke="#8ce99a" stroke-width="3.4" fill="none" stroke-linecap="round"/><circle cx="11" cy="-55" r="5" fill="#ffd93b"/>'
          : ''}
        <ellipse cx="0" cy="2" rx="56" ry="17" fill="#90a4ae"/>
        <ellipse cx="0" cy="-3" rx="56" ry="15" fill="#cfd8dc"/>
        ${[-36, -18, 0, 18, 36]
          .map(
            (lx, i) =>
              `<circle cx="${lx}" cy="4" r="5.4" fill="${v('ufo-lights') ? ['#ffd93b', '#ff8fab', '#7fd4ff', '#8ce99a', '#ffd93b'][i] : '#ffe066'}"/>`,
          )
          .join('')}
        <path d="M-26 16 L-40 52 H40 L26 16Z" fill="#ffe066" opacity="0.28"/>
      </g>
      ${v('satellite') ? '' : `<g transform="translate(352 160) rotate(20)">
        <rect x="-13" y="-11" width="26" height="22" rx="5" fill="#cfd8dc"/>
        <circle r="5" fill="#e63946"/>
        <rect x="-52" y="-9" width="34" height="18" rx="3" fill="#4361ee"/>
        <rect x="18" y="-9" width="34" height="18" rx="3" fill="#4361ee"/>
        <path d="M-41 -9 V9 M-29 -9 V9 M29 -9 V9 M41 -9 V9" stroke="#7fd4ff" stroke-width="2.4"/>
        <path d="M0 11 v12" stroke="#90a4ae" stroke-width="3.4"/><circle cx="0" cy="27" r="4" fill="#ffd93b"/></g>`}
      <!-- small planet -->
      <g transform="translate(216 188)">
        <circle r="21" fill="${v('small-planet') ? '#ff9f1c' : '#2a9d8f'}"/>
        <path d="M-21 -4 Q0 5 21 -4 L21 5 Q0 14 -21 5Z" fill="#ffffff55"/>
        <circle cx="-8" cy="-11" r="4.4" fill="#ffffff66"/>
      </g>
      <!-- moon ground -->
      <path d="M0 252 Q110 232 220 248 T400 244 V300 H0Z" fill="#8d99ae"/>
      <path d="M0 274 Q160 258 400 270 V300 H0Z" fill="#74839a"/>
      <ellipse cx="66" cy="282" rx="26" ry="7" fill="#5f6d82"/>
      <ellipse cx="238" cy="288" rx="32" ry="8" fill="#5f6d82"/>
      ${v('crater-rock') ? '' : `<g transform="translate(356 262)">
        <path d="M-24 16 L-16 -10 L6 -20 L24 -4 L20 16Z" fill="#a8b4c4"/>
        <path d="M-16 -10 L6 -20 L2 0 L-12 6Z" fill="#c3cedd"/>
        <circle cx="10" cy="4" r="4.4" fill="#74839a"/></g>`}
      <!-- astronaut + flag -->
      <g transform="translate(92 292)">
        <rect x="-13" y="-34" width="10" height="30" rx="5" fill="#e8edf2"/>
        <rect x="4" y="-34" width="10" height="30" rx="5" fill="#e8edf2"/>
        <ellipse cx="-9" cy="-2" rx="8" ry="4" fill="#e63946"/>
        <ellipse cx="10" cy="-2" rx="8" ry="4" fill="#e63946"/>
        <rect x="-17" y="-66" width="34" height="38" rx="12" fill="#f1f5f9"/>
        <rect x="-9" y="-58" width="18" height="14" rx="4" fill="#4361ee"/>
        <circle cx="-4" cy="-51" r="2.6" fill="#ffd93b"/><circle cx="4" cy="-51" r="2.6" fill="#ff8fab"/>
        <path d="M-16 -60 Q-28 -48 -26 -34" stroke="#e8edf2" stroke-width="10" fill="none" stroke-linecap="round"/>
        <path d="M16 -60 Q28 -70 30 -84" stroke="#e8edf2" stroke-width="10" fill="none" stroke-linecap="round"/>
        <circle cx="0" cy="-82" r="19" fill="#f1f5f9"/>
        <ellipse cx="0" cy="-81" rx="14" ry="12.5" fill="#274b73"/>
        <circle cx="-5" cy="-84" r="2.4" fill="#ffffff"/>
        <circle cx="5" cy="-84" r="2.4" fill="#ffffff"/>
        <path d="M-4 -76 Q0 -72 4 -76" stroke="#ffffff" stroke-width="2.2" fill="none" stroke-linecap="round"/>
      </g>
      <g transform="translate(132 292)">
        <path d="M0 0 V-56" stroke="#cfd8dc" stroke-width="4" stroke-linecap="round"/>
        <path d="M0 -56 h34 l-8 10 8 10 H0Z" fill="${v('astronaut-flag') ? '#ffd93b' : '#e63946'}"/>
        ${v('astronaut-flag')
          ? '<circle cx="13" cy="-46" r="5.4" fill="#e63946"/>'
          : '<path d="M13 -52 l2.4 4.6 5 .7 -3.6 3.5 .9 5 -4.7 -2.5 -4.7 2.5 .9 -5 -3.6 -3.5 5 -.7Z" fill="#ffffff"/>'}
      </g>
      ${cat(v('alien-cat') ? 222 : 176, 288, 0.72, '#8ce99a')}
      <!-- robot -->
      <g transform="translate(306 292)">
        <rect x="-16" y="-30" width="11" height="26" rx="5" fill="#90a4ae"/>
        <rect x="6" y="-30" width="11" height="26" rx="5" fill="#90a4ae"/>
        <ellipse cx="-11" cy="-2" rx="9" ry="4" fill="#546e7a"/>
        <ellipse cx="12" cy="-2" rx="9" ry="4" fill="#546e7a"/>
        <rect x="-21" y="-64" width="42" height="38" rx="10" fill="#cfd8dc"/>
        <rect x="-12" y="-56" width="24" height="16" rx="4" fill="#274b73"/>
        <path d="M-8 -48 h16" stroke="#8ce99a" stroke-width="3.4" stroke-linecap="round"/>
        <path d="M-20 -58 Q-32 -46 -30 -32 M20 -58 Q32 -68 34 -80" stroke="#90a4ae" stroke-width="9" fill="none" stroke-linecap="round"/>
        <rect x="-19" y="-94" width="38" height="30" rx="10" fill="#eceff1"/>
        <path d="M0 -94 V-106" stroke="#90a4ae" stroke-width="3.6"/>
        <circle cx="0" cy="-110" r="5" fill="#e63946"/>
        ${v('robot-eyes')
          ? '<path d="M-13 -82 l7 7 M-6 -82 l-7 7 M6 -82 l7 7 M13 -82 l-7 7" stroke="#22303c" stroke-width="3" stroke-linecap="round"/>'
          : '<circle cx="-9" cy="-79" r="4.4" fill="#22303c"/><circle cx="9" cy="-79" r="4.4" fill="#22303c"/><circle cx="-10.4" cy="-80.6" r="1.5" fill="#ffffff"/><circle cx="7.6" cy="-80.6" r="1.5" fill="#ffffff"/>'}
        <path d="M-7 -69 Q0 -65 7 -69" stroke="#22303c" stroke-width="2.6" fill="none" stroke-linecap="round"/>
        <circle cx="-24" cy="-79" r="5" fill="#ffd93b"/><circle cx="24" cy="-79" r="5" fill="#ffd93b"/>
      </g>
    `);
  },
};

// ------------------------------------------------------------------ winter

const winter: SpotIllustration = {
  id: 'winter',
  label: 'Χειμώνας',
  icon: '⛄',
  slots: [
    slot('moon', 'changed', 52, 50),
    slot('cabin-window', 'changed', 104, 168),
    slot('chimney-smoke-w', 'extra', 158, 104),
    slot('door-wreath', 'extra', 138, 204),
    slot('snowman-scarf', 'changed', 262, 214),
    slot('snowman-nose', 'size', 284, 196),
    slot('snowman-buttons', 'changed', 262, 248),
    slot('tree-ornaments', 'extra', 344, 176),
    slot('kid-coat', 'changed', 196, 258),
    slot('sled', 'missing', 150, 272),
    slot('deer', 'missing', 66, 238),
    slot('fox', 'extra', 330, 262),
    slot('lantern', 'changed', 216, 196),
    slot('bird-branch', 'extra', 316, 104),
    slot('gift', 'moved', 112, 268, 66, 268),
    slot('snowballs', 'changed', 356, 282),
    slot('icicles', 'extra', 104, 128),
  ],
  render: (v, uid) => svgWrap(uid, ['#a8d8ff', '#eaf7ff'], `
      ${v('moon')
        ? '<path d="M66 24 A30 30 0 1 0 66 76 A24 24 0 1 1 66 24Z" fill="#ffe066"/>'
        : '<circle cx="52" cy="50" r="26" fill="#fff3b0"/><circle cx="44" cy="44" r="4.6" fill="#f2df9e"/><circle cx="60" cy="58" r="3.6" fill="#f2df9e"/>'}
      ${cloud(150, 38, 0.85)}${cloud(300, 30, 0.7)}
      <g fill="#ffffff">
        ${[[30, 110], [90, 84], [200, 70], [258, 118], [368, 84], [130, 140], [330, 150], [60, 168], [228, 150]]
          .map(([x, y]) => `<circle cx="${x}" cy="${y}" r="3.2"/>`)
          .join('')}
      </g>
      <path d="M0 206 Q120 180 240 200 T400 194 V300 H0Z" fill="#eef7ff"/>
      <path d="M0 248 Q160 226 400 244 V300 H0Z" fill="#ffffff"/>
      <!-- cabin -->
      <g>
        <rect x="148" y="104" width="17" height="32" fill="#a9744f"/>
        ${v('chimney-smoke-w') ? '<g fill="#ffffff"><circle cx="157" cy="94" r="8"/><circle cx="166" cy="80" r="11"/><circle cx="178" cy="64" r="14"/></g>' : ''}
        <rect x="56" y="148" width="118" height="86" rx="6" fill="#b08968"/>
        <path d="M56 172 H174 M56 196 H174 M56 220 H174" stroke="#96714f" stroke-width="4"/>
        <path d="M42 152 L115 100 L188 152Z" fill="#7a4a21"/>
        <path d="M42 152 L115 100 L188 152 L174 152 L115 112 L56 152Z" fill="#ffffff"/>
        ${v('icicles')
          ? '<g fill="#bfe9ff"><path d="M62 150 l5 20 5 -20Z"/><path d="M92 138 l5 24 5 -24Z"/><path d="M140 138 l5 22 5 -22Z"/><path d="M164 150 l5 18 5 -18Z"/></g>'
          : ''}
        <rect x="72" y="164" width="34" height="34" rx="4" fill="${v('cabin-window') ? '#274b73' : '#ffe066'}" stroke="#7a4a21" stroke-width="4"/>
        <path d="M89 164 V198 M72 181 H106" stroke="#7a4a21" stroke-width="3"/>
        ${v('cabin-window') ? '' : '<path d="M78 192 q6 -8 12 0 M92 192 q6 -8 12 0" stroke="#ffb703" stroke-width="3" fill="none"/>'}
        <path d="M126 234 V188 a13 13 0 0 1 26 0 V234Z" fill="#7a4a21"/>
        <circle cx="146" cy="212" r="3.4" fill="#ffd93b"/>
        ${v('door-wreath')
          ? '<g transform="translate(139 198)"><circle r="11" fill="none" stroke="#2f9e44" stroke-width="6"/><circle cx="-8" cy="-6" r="3" fill="#e63946"/><circle cx="8" cy="-6" r="3" fill="#e63946"/><circle cx="0" cy="10" r="3" fill="#e63946"/><path d="M0 -13 l-6 -6 M0 -13 l6 -6" stroke="#e63946" stroke-width="3.4" stroke-linecap="round"/></g>'
          : ''}
      </g>
      ${pine(216, 232, 0.72, '#2e7d5b', true)}
      ${pine(344, 238, 1.02, '#2e7d5b', true)}
      ${v('tree-ornaments')
        ? `<g>${[[-20, -56, '#e63946'], [14, -70, '#ffd93b'], [-6, -92, '#4361ee'], [22, -40, '#ff8fab'], [-26, -32, '#ffd93b'], [4, -24, '#e63946']]
            .map(([ox, oy, c]) => `<circle cx="${344 + (ox as number)}" cy="${238 + (oy as number)}" r="5.4" fill="${c}"/>`)
            .join('')}
            <path d="M344 116 l3.4 7 7.6 1 -5.5 5.4 1.3 7.6 -6.8 -3.6 -6.8 3.6 1.3 -7.6 -5.5 -5.4 7.6 -1Z" fill="#ffd93b"/></g>`
        : ''}
      ${v('bird-branch') ? songbird(316, 100, '#e63946', '#fff3d6') : ''}
      <!-- snowman -->
      <g transform="translate(262 292)">
        <ellipse cx="0" cy="-26" rx="34" ry="27" fill="#ffffff"/>
        <ellipse cx="0" cy="-66" rx="25" ry="22" fill="#ffffff"/>
        <circle cx="0" cy="-98" r="18" fill="#ffffff"/>
        <path d="M-22 -72 Q-46 -84 -54 -102 M22 -72 Q44 -88 50 -104" stroke="#8a5a33" stroke-width="5.4" fill="none" stroke-linecap="round"/>
        <circle cx="-6" cy="-102" r="2.6" fill="#263238"/><circle cx="6" cy="-102" r="2.6" fill="#263238"/>
        ${v('snowman-nose')
          ? '<path d="M0 -97 L34 -92 L0 -88Z" fill="#ff8a3d"/>'
          : '<path d="M0 -97 L20 -93 L0 -89Z" fill="#ff8a3d"/>'}
        <path d="M-7 -88 Q0 -83 7 -88" stroke="#263238" stroke-width="2.4" fill="none" stroke-linecap="round"/>
        <circle cx="-12" cy="-92" r="4" fill="#ffb7c9"/><circle cx="12" cy="-92" r="4" fill="#ffb7c9"/>
        <rect x="-14" y="-128" width="28" height="17" rx="3" fill="#37474f"/>
        <rect x="-20" y="-114" width="40" height="6" rx="3" fill="#37474f"/>
        <rect x="-14" y="-118" width="28" height="6" fill="#e63946"/>
        <path d="M-19 -82 Q0 -74 19 -82 L17 -70 Q0 -63 -17 -70Z" fill="${v('snowman-scarf') ? '#4361ee' : '#e63946'}"/>
        <rect x="8" y="-72" width="11" height="26" rx="4" fill="${v('snowman-scarf') ? '#4361ee' : '#e63946'}"/>
        ${v('snowman-buttons')
          ? '<circle cx="0" cy="-58" r="3.6" fill="#263238"/><circle cx="0" cy="-44" r="3.6" fill="#263238"/><circle cx="0" cy="-30" r="3.6" fill="#263238"/>'
          : '<circle cx="0" cy="-52" r="3.6" fill="#263238"/>'}
      </g>
      <!-- kid + sled -->
      ${kid(196, 294, 0.94, { shirt: v('kid-coat') ? '#ffd93b' : '#e63946', pants: '#4361ee', hat: '#2a9d8f', armUp: true })}
      ${v('sled') ? '' : `<g transform="translate(150 284)">
        <path d="M-34 6 H30 Q44 6 44 -8" fill="none" stroke="#8a5a33" stroke-width="5" stroke-linecap="round"/>
        <rect x="-36" y="-6" width="66" height="8" rx="4" fill="#c0392b"/>
        <path d="M-26 -6 V4 M6 -6 V4" stroke="#8a5a33" stroke-width="4.4"/>
      </g>`}
      ${v('deer') ? '' : `<g transform="translate(66 262)">
        <rect x="-26" y="-16" width="9" height="28" rx="4" fill="#b08968"/>
        <rect x="16" y="-16" width="9" height="28" rx="4" fill="#b08968"/>
        <ellipse cx="0" cy="-28" rx="34" ry="20" fill="#c99a68"/>
        <ellipse cx="2" cy="-22" rx="20" ry="12" fill="#e8cfa8"/>
        <path d="M-28 -40 L-40 -66" stroke="#c99a68" stroke-width="13" stroke-linecap="round"/>
        <ellipse cx="-44" cy="-72" rx="15" ry="12" fill="#c99a68"/>
        <path d="M-50 -82 Q-60 -98 -72 -100 M-56 -90 l-10 -2 M-44 -84 Q-42 -102 -52 -110 M-46 -96 l-10 -6" stroke="#8a5a33" stroke-width="4.4" fill="none" stroke-linecap="round"/>
        <circle cx="-57" cy="-70" r="4.4" fill="#e63946"/>
        <circle cx="-46" cy="-76" r="2.6" fill="#263238"/>
        <ellipse cx="-34" cy="-82" rx="8" ry="5" fill="#e8cfa8" transform="rotate(28 -34 -82)"/>
        <circle cx="32" cy="-38" r="7" fill="#ffffff"/>
      </g>`}
      ${v('fox') ? `<g transform="translate(330 272)">
        <path d="M22 -14 Q48 -20 46 -42 Q60 -18 34 -4Z" fill="#f4842c"/>
        <path d="M40 -34 Q48 -28 46 -42 Q54 -28 44 -18Z" fill="#ffffff"/>
        <rect x="-22" y="-8" width="8" height="18" rx="4" fill="#d96f1e"/>
        <rect x="12" y="-8" width="8" height="18" rx="4" fill="#d96f1e"/>
        <ellipse cx="0" cy="-18" rx="28" ry="17" fill="#f4842c"/>
        <ellipse cx="-2" cy="-12" rx="17" ry="10" fill="#fff3d6"/>
        <path d="M-38 -34 L-34 -52 L-24 -40Z M-16 -38 L-10 -54 L-4 -40Z" fill="#f4842c"/>
        <circle cx="-26" cy="-32" r="15" fill="#f4842c"/>
        <path d="M-40 -26 Q-26 -14 -12 -26 Q-20 -34 -26 -34 Q-33 -34 -40 -26Z" fill="#fff3d6"/>
        <circle cx="-39" cy="-27" r="3.4" fill="#263238"/>
        <circle cx="-28" cy="-36" r="2.4" fill="#263238"/>
      </g>` : ''}
      <!-- lantern -->
      <g transform="translate(216 216)">
        <path d="M0 26 V-14" stroke="#546e7a" stroke-width="5" stroke-linecap="round"/>
        <rect x="-13" y="-40" width="26" height="30" rx="6" fill="#37474f"/>
        <rect x="-9" y="-36" width="18" height="22" rx="4" fill="${v('lantern') ? '#7fd4ff' : '#ffe066'}"/>
        <path d="M-15 -40 L0 -52 L15 -40Z" fill="#37474f"/>
        <circle cx="0" cy="-25" r="5" fill="${v('lantern') ? '#4361ee' : '#ffb703'}"/>
      </g>
      ${`<g transform="translate(${v('gift') ? 66 : 112} 272)">
        <rect x="-19" y="-14" width="38" height="28" rx="4" fill="#7c4dff"/>
        <rect x="-22" y="-21" width="44" height="10" rx="4" fill="#5e35b1"/>
        <rect x="-4" y="-21" width="8" height="35" fill="#ffd93b"/>
        <path d="M0 -21 q-14 -14 -18 -4 q3 8 18 4 M0 -21 q14 -14 18 -4 q-3 8 -18 4" fill="#ffd93b"/></g>`}
      <g transform="translate(356 288)">
        <circle cx="-16" cy="-8" r="11" fill="#ffffff"/>
        <circle cx="4" cy="-9" r="13" fill="#ffffff"/>
        ${v('snowballs') ? '<circle cx="-6" cy="-24" r="10" fill="#ffffff"/>' : ''}
      </g>
      <ellipse cx="120" cy="292" rx="30" ry="6" fill="#dcefff"/>
      <ellipse cx="300" cy="294" rx="26" ry="5" fill="#dcefff"/>
    `),
};

export const SPOT_ILLUSTRATIONS: readonly SpotIllustration[] = [
  garden,
  beach,
  farm,
  space,
  winter,
];
