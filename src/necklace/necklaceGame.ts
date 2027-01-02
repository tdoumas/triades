import './necklaceV3.css';
import { escapeHtml } from '../cloud/helpers';
import { fetchNecklaceFamily, setNecklaceFocus, type NecklaceFamilyEntry } from '../cloud/necklaceParent';
import type { Profile } from '../cloud/types';
import { endCardHtml } from '../endCard';
import { speakGreek, stopSpeaking } from '../speech';
import type { SoundEffect } from '../audio';
import {
  CHAPTERS,
  CLASPS,
  CATEGORY_LABELS,
  FAIRY_OUTFITS,
  KIND_LABELS,
  NECKLACE_NAMES,
  NECKLACE_THEMES,
  PETS,
  PET_ACCESSORIES,
  SURPRISE_LABELS,
  applySurpriseReward,
  chapterProgress,
  chapterStory,
  FOCUS_LABELS,
  MARBLES,
  MAX_LEVEL,
  NECKLACE_CATEGORIES,
  NECKLACE_SIZE,
  categoryStruggle,
  collectionFrameClass,
  dropMarble,
  gemById,
  generateRound,
  medianDurationSeconds,
  medianKindSeconds,
  nextGem,
  nextMilestone,
  recordCategoryResult,
  recordMiniGame,
  recordRoundSignatures,
  stardustTotal,
  surpriseMarble,
  surpriseRewards,
  unlockedMilestones,
  type CompletedNecklace,
  type MarbleId,
  type Mission,
  type NecklaceFocus,
  type NecklaceState,
  type PatternColor,
  type PatternItem,
  type CosmeticOption,
  type RareGem,
  type SurpriseReward,
} from './engine';

/**
 * «Το Κολιέ της Νεράιδας» UI: solo rounds of 5 missions, surprise glass
 * marbles on a 10-marble necklace, rare gem + collection on completion,
 * parent-only progress/focus screen. No battle, no leaderboard.
 * State is owned by main.ts (inside Progress) and read/written through
 * deps so cloud merges always win over a stale local copy.
 */

export interface NecklaceDeps {
  getProfile: () => Profile | null;
  getState: () => NecklaceState;
  saveState: (state: NecklaceState) => void;
  play: (effect: SoundEffect) => void;
  vibrate: (pattern: number | number[]) => void;
  toast: (message: string) => void;
  goGameHome: () => void;
}

type View = 'play' | 'collection' | 'parent' | 'map' | 'dress' | 'minigame';
type Phase = 'answering' | 'hint' | 'step' | 'dropping' | 'roundEnd' | 'celebrate' | 'scaffold' | 'surprise';
type FairyMood = 'thinking' | 'helping' | 'celebrating';
type MiniKind = 'catch' | 'decorate' | 'memory';

const PRAISE = ['Μπράβο!', 'Τέλεια!', 'Υπέροχα!', 'Τα κατάφερες!', 'Σούπερ!'];
const PATTERN_HEX: Record<PatternColor, string> = {
  purple: '#9775fa',
  pink: '#f783ac',
  turquoise: '#38d9a9',
  gold: '#ffd43b',
};

function marbleStyle(id: MarbleId): string {
  const [light, mid, deep] = MARBLES[id].colors;
  return `--m1:${light};--m2:${mid};--m3:${deep}`;
}

export function marbleHtml(id: MarbleId, extraClass = ''): string {
  const kind = MARBLES[id];
  return `<span class="nk-marble ${extraClass}" data-pattern="${kind.pattern}" style="${marbleStyle(id)}" aria-hidden="true"></span>`;
}

function shapePath(item: PatternItem): string {
  const fill = PATTERN_HEX[item.color];
  const stroke = 'rgba(46,16,84,0.55)';
  switch (item.shape) {
    case 'star':
      return `<polygon points="20,2 24.5,14 37,14.5 27,22.5 30.5,35 20,27.5 9.5,35 13,22.5 3,14.5 15.5,14" fill="${fill}" stroke="${stroke}" stroke-width="1.6"/>`;
    case 'heart':
      return `<path d="M20 35 C6 25 3 17 6.5 10.5 C9.5 5 17 5.5 20 11 C23 5.5 30.5 5 33.5 10.5 C37 17 34 25 20 35 Z" fill="${fill}" stroke="${stroke}" stroke-width="1.6"/>`;
    case 'diamond':
      return `<polygon points="20,2 36,20 20,38 4,20" fill="${fill}" stroke="${stroke}" stroke-width="1.6"/>`;
    case 'flower': {
      const petals = [0, 72, 144, 216, 288]
        .map((deg) => {
          const rad = (deg * Math.PI) / 180;
          const cx = 20 + 10 * Math.cos(rad);
          const cy = 20 + 10 * Math.sin(rad);
          return `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="8.5" fill="${fill}" stroke="${stroke}" stroke-width="1.2"/>`;
        })
        .join('');
      return `${petals}<circle cx="20" cy="20" r="6" fill="#fff3bf" stroke="${stroke}" stroke-width="1.2"/>`;
    }
    default:
      return `<circle cx="20" cy="20" r="16" fill="${fill}" stroke="${stroke}" stroke-width="1.6"/><ellipse cx="14" cy="13" rx="6" ry="4" fill="rgba(255,255,255,0.75)"/>`;
  }
}

export function patternItemHtml(item: PatternItem): string {
  // Size carries meaning (odd-one-out, pattern unit), so it must survive
  // CSS: mark it with a class + data attribute and keep the attribute
  // size ratio dramatic. Context rules in style.css size .nk-item-big
  // clearly larger than .nk-item-small in every container.
  const size = item.size === 'big' ? 68 : 44;
  return `<svg class="nk-item nk-item-${item.size}" data-size="${item.size}" width="${size}" height="${size}" viewBox="0 0 40 40" aria-hidden="true">${shapePath(item)}</svg>`;
}

function gemInnerSvg(gem: RareGem, silhouette: boolean): string {
  const [light, mid, deep] = silhouette ? ['#4a3a6b', '#3a2c57', '#2a1f45'] : gem.colors;
  const stroke = silhouette ? 'rgba(255,255,255,0.35)' : 'rgba(46,16,84,0.6)';
  const common = `fill="${mid}" stroke="${stroke}" stroke-width="2"`;
  let body = '';
  switch (gem.shape) {
    case 'heart':
      body = `<path d="M30 52 C10 38 5 26 10 16 C14 8 25 9 30 17 C35 9 46 8 50 16 C55 26 50 38 30 52 Z" ${common}/>`;
      break;
    case 'star':
      body = `<polygon points="30,3 37,21 56,22 41,34 46,53 30,42 14,53 19,34 4,22 23,21" ${common}/>`;
      break;
    case 'moon':
      body = `<path d="M42 4 A26 26 0 1 0 42 56 A20 20 0 1 1 42 4 Z" ${common}/>`;
      break;
    case 'flower': {
      const petals = [0, 72, 144, 216, 288]
        .map((deg) => {
          const rad = (deg * Math.PI) / 180;
          const cx = 30 + 15 * Math.cos(rad);
          const cy = 30 + 15 * Math.sin(rad);
          return `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="12" ${common}/>`;
        })
        .join('');
      body = `${petals}<circle cx="30" cy="30" r="9" fill="${light}" stroke="${stroke}" stroke-width="2"/>`;
      break;
    }
    case 'diamond':
      body = `<polygon points="30,3 54,26 30,57 6,26" ${common}/><polyline points="6,26 54,26 30,57" fill="none" stroke="${deep}" stroke-width="2"/>`;
      break;
    default:
      body = `<path d="M30 3 C30 3 10 27 10 39 A20 17 0 0 0 50 39 C50 27 30 3 30 3 Z" ${common}/>`;
  }
  const shine = silhouette
    ? `<text x="30" y="38" text-anchor="middle" font-size="24" font-weight="900" fill="rgba(255,255,255,0.65)">?</text>`
    : `<ellipse cx="21" cy="18" rx="7" ry="4.5" fill="rgba(255,255,255,0.8)" transform="rotate(-24 21 18)"/>`;
  return `${body}${shine}`;
}

/** Original fairy illustration (inline SVG, no external assets). */
export function fairySvg(
  mood: FairyMood = 'thinking',
  outfit: CosmeticOption = FAIRY_OUTFITS[0] as CosmeticOption,
): string {
  const mouth =
    mood === 'celebrating'
      ? '<path d="M52 46 Q60 56 68 46 Q60 50 52 46 Z" fill="#c2255c"/>'
      : mood === 'helping'
        ? '<ellipse cx="60" cy="48" rx="3.4" ry="4.2" fill="#c2255c"/>'
        : '<path d="M54 47 Q60 52 66 47" fill="none" stroke="#c2255c" stroke-width="2" stroke-linecap="round"/>';
  const brows =
    mood === 'thinking'
      ? '<path d="M50 34 L57 32 M63 32 L70 34" stroke="#5f3dc4" stroke-width="1.8" stroke-linecap="round"/>'
      : '';
  return `<svg class="nk-fairy nk-fairy-${mood}" viewBox="0 0 120 120" aria-hidden="true">
    <ellipse cx="30" cy="48" rx="26" ry="13" fill="rgba(165,216,255,0.75)" stroke="rgba(255,255,255,0.9)" transform="rotate(-32 30 48)"/>
    <ellipse cx="90" cy="48" rx="26" ry="13" fill="rgba(250,162,193,0.75)" stroke="rgba(255,255,255,0.9)" transform="rotate(32 90 48)"/>
    <path d="M60 52 L38 104 Q60 114 82 104 Z" fill="${outfit.colors[0]}" stroke="#5f3dc4" stroke-width="2"/>
    <path d="M60 52 L48 104 Q60 108 72 104 Z" fill="${outfit.colors[1]}" opacity="0.85"/>
    <circle cx="52" cy="88" r="2.6" fill="#fff3bf"/><circle cx="68" cy="94" r="2.2" fill="#fff3bf"/><circle cx="60" cy="76" r="2" fill="#ffffff"/>
    <circle cx="60" cy="38" r="17" fill="#ffe3c2" stroke="#e8b07d" stroke-width="1.5"/>
    <path d="M43 38 A17 17 0 0 1 77 38 L77 30 A17 13 0 0 0 43 30 Z" fill="#845ef7"/>
    ${brows}
    <circle cx="54" cy="40" r="2.2" fill="#33224d"/><circle cx="66" cy="40" r="2.2" fill="#33224d"/>
    ${mouth}
    <circle cx="48" cy="45" r="3.4" fill="rgba(247,131,172,0.65)"/><circle cx="72" cy="45" r="3.4" fill="rgba(247,131,172,0.65)"/>
    <line x1="78" y1="66" x2="98" y2="40" stroke="#e67700" stroke-width="3.4" stroke-linecap="round"/>
    <polygon points="98,24 101.5,33 111,33.5 103.5,39 106,48.5 98,43 90,48.5 92.5,39 85,33.5 94.5,33" fill="#ffd43b" stroke="#e67700" stroke-width="1.6"/>
    <circle cx="26" cy="22" r="2.4" fill="#fff3bf"/><circle cx="102" cy="76" r="2" fill="#c3fae8"/><circle cx="18" cy="82" r="2" fill="#ffe3ec"/>
  </svg>`;
}

const SLOT_ANGLES = [160, 145, 130, 115, 102, 78, 65, 50, 35, 20];

function slotPosition(angleDeg: number): { x: number; y: number } {
  const rad = (angleDeg * Math.PI) / 180;
  return { x: 160 + 128 * Math.cos(rad), y: 18 + 128 * Math.sin(rad) };
}

/** The necklace arc: 10 marble slots + centre gem (or next-gem silhouette). */
export function necklaceSvg(
  marbles: MarbleId[],
  gem: RareGem,
  gemEarned: boolean,
  dropIndex: number | null = null,
): string {
  const defs = (Object.keys(MARBLES) as MarbleId[])
    .map((id) => {
      const [light, mid, deep] = MARBLES[id].colors;
      return `<radialGradient id="nk-m-${id}" cx="35%" cy="30%" r="80%">
        <stop offset="0%" stop-color="${light}"/><stop offset="55%" stop-color="${mid}"/><stop offset="100%" stop-color="${deep}"/>
      </radialGradient>`;
    })
    .join('');
  const slots = SLOT_ANGLES.map((angle, index) => {
    const { x, y } = slotPosition(angle);
    const marble = marbles[index];
    if (!marble) {
      return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="15" fill="rgba(255,255,255,0.10)" stroke="rgba(255,255,255,0.55)" stroke-width="2" stroke-dasharray="4 4"/>`;
    }
    const pattern = MARBLES[marble].pattern;
    const overlay =
      pattern === 'star'
        ? `<text x="${x.toFixed(1)}" y="${(y + 5).toFixed(1)}" text-anchor="middle" font-size="15" fill="rgba(255,255,255,0.92)">★</text>`
        : pattern === 'dots'
          ? `<circle cx="${(x - 5).toFixed(1)}" cy="${(y + 3).toFixed(1)}" r="2.6" fill="rgba(255,255,255,0.85)"/><circle cx="${(x + 6).toFixed(1)}" cy="${(y - 2).toFixed(1)}" r="2.2" fill="rgba(255,255,255,0.85)"/><circle cx="${(x + 1).toFixed(1)}" cy="${(y + 8).toFixed(1)}" r="2" fill="rgba(255,255,255,0.85)"/>`
          : pattern === 'swirl'
            ? `<path d="M ${(x - 10).toFixed(1)} ${y.toFixed(1)} Q ${x.toFixed(1)} ${(y - 9).toFixed(1)} ${(x + 10).toFixed(1)} ${y.toFixed(1)}" fill="none" stroke="rgba(255,255,255,0.85)" stroke-width="3" stroke-linecap="round"/>`
            : '';
    return `<g class="${dropIndex === index ? 'nk-drop' : ''}">
      <circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="16.5" fill="url(#nk-m-${marble})" stroke="rgba(46,16,84,0.45)" stroke-width="1.4"/>
      <ellipse cx="${(x - 6).toFixed(1)}" cy="${(y - 7).toFixed(1)}" rx="6" ry="3.6" fill="rgba(255,255,255,0.85)" transform="rotate(-24 ${(x - 6).toFixed(1)} ${(y - 7).toFixed(1)})"/>
      ${overlay}
    </g>`;
  }).join('');
  return `<svg class="nk-necklace-svg" viewBox="0 0 320 168" role="img" aria-label="Κολιέ με ${marbles.length} από ${NECKLACE_SIZE} μπίλιες">
    <defs>${defs}</defs>
    <path d="M 40 62 A 128 128 0 0 0 280 62" fill="none" stroke="rgba(255,212,59,0.85)" stroke-width="3" stroke-dasharray="1 7" stroke-linecap="round"/>
    ${slots}
    <g transform="translate(137,117) scale(0.77)">${gemInnerSvg(gem, !gemEarned)}</g>
  </svg>`;
}

/**
 * Number picture: tens as bundles of ten dots, ones as marbles.
 * When the number itself is the answer, hideValue shows «?» instead of
 * printing the value above the bars.
 */
function numberPicture(n: number, faded = false, hideValue = false): string {
  const tens = Math.floor(n / 10);
  const ones = n % 10;
  const bars = Array.from({ length: tens }, () =>
    `<span class="nk-tenbar">${'<i></i>'.repeat(10)}</span>`,
  ).join('');
  const dots = Array.from({ length: ones }, () => '<span class="nk-one"></span>').join('');
  return `<span class="nk-number${faded ? ' faded' : ''}"><span class="nk-number-value">${hideValue ? '?' : n}</span><span class="nk-number-dots">${bars}${dots}</span></span>`;
}

export function visualHtml(mission: Mission): string {
  const visual = mission.visual;
  switch (visual.type) {
    case 'operation':
      return `<div class="nk-visual nk-operation">${numberPicture(visual.a)}<span class="nk-op">${visual.op}</span>${numberPicture(visual.b, visual.op === '−')}</div>`;
    case 'array': {
      if (visual.bare) {
        return `<div class="nk-visual nk-equation">${visual.rows} × ${visual.cols} = ?</div>`;
      }
      const dot = visual.cols > 7 || visual.rows > 7 ? 13 : visual.cols > 5 || visual.rows > 5 ? 16 : 20;
      const rows = Array.from({ length: visual.rows }, () =>
        `<div class="nk-array-row">${Array.from({ length: visual.cols }, () => `<span class="nk-array-dot" style="width:${dot}px;height:${dot}px"></span>`).join('')}</div>`,
      ).join('');
      return `<div class="nk-visual nk-array" aria-label="${visual.rows} ομάδες των ${visual.cols}">${rows}</div>`;
    }
    case 'pattern':
      return `<div class="nk-visual nk-pattern">${visual.items.map(patternItemHtml).join('')}<span class="nk-slot-q">?</span></div>`;
    case 'odd':
      return `<div class="nk-visual nk-odd" data-nk-odd-grid></div>`;
    case 'symmetry': {
      const left = visual.left.map(patternItemHtml).join('');
      const right = visual.right
        .map((item) => (item ? patternItemHtml(item) : '<span class="nk-slot-q">?</span>'))
        .join('');
      return `<div class="nk-visual nk-symmetry"><span class="nk-sym-side">${left}</span><span class="nk-sym-centre">💎</span><span class="nk-sym-side">${right}</span></div>`;
    }
    case 'sequence':
      return `<div class="nk-visual nk-sequence">${visual.values
        .map((value) =>
          value === null
            ? '<span class="nk-seq-chip missing">?</span>'
            : `<span class="nk-seq-chip">${value}</span>`,
        )
        .join('')}</div>`;
    case 'missing': {
      const pct = Math.round((visual.a / visual.total) * 100);
      return `<div class="nk-visual nk-missing">
        <div class="nk-missing-bar"><span class="nk-missing-filled" style="width:${pct}%">${visual.a}</span><span class="nk-missing-rest">?</span></div>
        <div class="nk-missing-total">όλα μαζί ${visual.total}</div>
      </div>`;
    }
    case 'compare':
      return `<div class="nk-visual nk-compare" data-nk-compare></div>`;
    case 'story':
      return `<div class="nk-visual nk-operation"><span class="nk-story-icon">${visual.icon}</span>${numberPicture(visual.a)}<span class="nk-op">${visual.op}</span>${numberPicture(visual.b, visual.op === '−')}</div>`;
    case 'equation':
      return `<div class="nk-visual nk-equation">${escapeHtml(visual.text)}</div>`;
    case 'coins': {
      const coins = visual.coins
        .map((coin) => `<span class="nk-coin" data-value="${coin}">${coin}</span>`)
        .join('');
      return visual.paid !== null
        ? `<div class="nk-visual nk-coins-wrap"><span class="nk-coin-label">τιμή</span>${coins}<span class="nk-op">→</span><span class="nk-coin paid">${visual.paid}</span><span class="nk-coin-label">δίνουμε</span></div>`
        : `<div class="nk-visual nk-coins-wrap">${coins}<span class="nk-coin-label">λεπτά</span></div>`;
    }
    case 'number-line': {
      const ticks = Array.from({ length: 11 }, (_, i) => {
        const value = i * 10;
        const cls =
          value === Math.round(visual.start / 10) * 10 ? ' nk-tick-start' : '';
        return `<span class="nk-tick${cls}"><i></i><em>${value}</em></span>`;
      }).join('');
      const startPct = visual.start;
      const endPct = visual.start + visual.jump;
      const left = Math.min(startPct, endPct);
      const width = Math.abs(visual.jump);
      return `<div class="nk-visual nk-numberline">
        <div class="nk-line-track">
          <span class="nk-line-jump" style="left:${left}%;width:${width}%"></span>
          <span class="nk-line-dot start" style="left:${startPct}%">🧚</span>
          <span class="nk-line-dot end" style="left:${endPct}%">?</span>
        </div>
        <div class="nk-line-ticks">${ticks}</div>
      </div>`;
    }
    case 'place-value':
      return `<div class="nk-visual nk-operation">${numberPicture(visual.n, false, visual.hideValue === true)}</div>`;
    case 'sharing': {
      const fairies = Array.from({ length: visual.groups }, () => '<span class="nk-share-fairy">🧚</span>').join('');
      const dots = Array.from({ length: visual.total }, () => '<span class="nk-one"></span>').join('');
      return `<div class="nk-visual nk-sharing"><div class="nk-share-dots">${dots}</div><div class="nk-share-fairies">${fairies}</div></div>`;
    }
    case 'growing': {
      const groups = visual.groups
        .map(
          (count) =>
            `<span class="nk-grow-group">${Array.from({ length: count }, () => '<span class="nk-one"></span>').join('')}<em>${count}</em></span>`,
        )
        .join('<span class="nk-op">→</span>');
      return `<div class="nk-visual nk-growing">${groups}<span class="nk-op">→</span><span class="nk-grow-group missing">?</span></div>`;
    }
    case 'matrix': {
      const cells = visual.cells
        .map((item) =>
          item
            ? `<span class="nk-matrix-cell">${patternItemHtml(item)}</span>`
            : '<span class="nk-matrix-cell missing">?</span>',
        )
        .join('');
      return `<div class="nk-visual nk-matrix" style="--nk-matrix-size:${visual.size}">${cells}</div>`;
    }
    case 'order':
      return `<div class="nk-visual nk-sequence">${visual.values
        .map((value) => `<span class="nk-seq-chip">${value}</span>`)
        .join('')}</div>`;
    case 'balance': {
      // Beam stays level: a tilt would reveal the heavier side before
      // she compares the numbers herself.
      const tilt = 0;
      return `<div class="nk-visual nk-balance">
        <div class="nk-balance-beam" style="transform:rotate(${tilt}deg)">
          <span class="nk-pan">${numberPicture(visual.left)}</span>
          <span class="nk-balance-pivot">⚖️</span>
          <span class="nk-pan">${numberPicture(visual.right)}</span>
        </div>
      </div>`;
    }
    case 'odd-numbers':
      return `<div class="nk-visual nk-odd" data-nk-odd-grid></div>`;
    case 'memory':
      return `<div class="nk-visual nk-memory" data-nk-memory></div>`;
    case 'two-step':
      return `<div class="nk-visual nk-equation"><span class="nk-story-icon">${visual.icon}</span> ${escapeHtml(visual.text)}</div>`;
    case 'jar': {
      const icons = Array.from(
        { length: Math.min(24, Math.max(3, Math.round(visual.total / 4))) },
        () => `<span class="nk-jar-item">${visual.icon}</span>`,
      ).join('');
      const fillPct = Math.max(12, Math.min(96, visual.total));
      return `<div class="nk-visual nk-jar-visual">
        <div class="nk-glass-jar" aria-label="Βάζο με ${visual.total}">
          <div class="nk-jar-fill" style="height:${fillPct}%"></div>
          <div class="nk-jar-items">${icons}</div>
          <span class="nk-jar-total">${visual.total}</span>
        </div>
        <span class="nk-op nk-jar-op">${visual.op} ${visual.delta}</span>
        <span class="nk-slot-q">?</span>
      </div>`;
    }
    case 'break-ten': {
      const tens = Math.floor(visual.a / 10) - 1;
      const ones = visual.a - tens * 10;
      const bars = Array.from({ length: tens }, () =>
        `<span class="nk-tenbar">${'<i></i>'.repeat(10)}</span>`,
      ).join('');
      const loose = Array.from({ length: ones }, () => '<span class="nk-one"></span>').join('');
      return `<div class="nk-visual nk-break-ten">
        <div class="nk-break-label">Σπάμε μία δεκάδα! 🪵➡️${'<span class="nk-one nk-one-small"></span>'.repeat(3)}</div>
        <div class="nk-break-items">${bars}<span class="nk-break-plus">+</span><span class="nk-number-dots">${loose}</span></div>
        <div class="nk-break-equation">${visual.a} = ${tens * 10} + ?</div>
      </div>`;
    }
  }
}

export class NecklaceGame {
  private view: View = 'play';
  private phase: Phase = 'answering';
  private missions: Mission[] = [];
  private missionIndex = 0;
  private wrongCount = 0;
  private wrongOptions = new Set<number>();
  private roundMarbles: MarbleId[] = [];
  private lastDropIndex: number | null = null;
  private celebration: CompletedNecklace | null = null;
  private timers: number[] = [];
  private missionStartedAt = 0;
  private roundStardust = 0;
  private roundCounted = false;
  private memoryRevealed = false;
  private lastFirstTry = false;
  private parentEntries: NecklaceFamilyEntry[] | null = null;
  private parentError = '';
  private parentBusy = false;
  private scaffoldDone = false;
  private scaffoldWrong = new Set<number>();
  private scaffoldReveal = false;
  private scratchpad = '';
  private surpriseChosen: SurpriseReward | null = null;
  private miniKind: MiniKind = 'catch';
  private miniDone = false;
  private miniRewarded = false;
  private catchLeft = new Set<number>();
  private decorateSlots: MarbleId[] = [];
  private decorateColor: MarbleId = 'purple';
  private memoryCards: string[] = [];
  private memoryOpen = new Set<number>();
  private memoryMatched = new Set<number>();
  private arrangeId = '';
  private swapFirst: number | null = null;

  constructor(
    private readonly root: HTMLElement,
    private readonly deps: NecklaceDeps,
  ) {
    this.root.addEventListener('click', (event) => this.onClick(event));
  }

  get isPlaying(): boolean {
    if (this.view === 'minigame') return !this.miniDone;
    return (
      this.view === 'play' &&
      this.missions.length > 0 &&
      this.phase !== 'roundEnd' &&
      this.phase !== 'celebrate' &&
      this.phase !== 'surprise'
    );
  }

  show(): void {
    this.render();
  }

  hide(): void {
    stopSpeaking();
    this.clearTimers();
  }

  openSolo(): void {
    this.view = 'play';
    this.startRound();
  }

  openCollection(): void {
    this.view = 'collection';
    this.render();
  }

  openMap(): void {
    this.view = 'map';
    this.render();
  }

  openDress(): void {
    this.view = 'dress';
    this.render();
  }

  openParent(): void {
    if (this.deps.getProfile()?.role !== 'parent') {
      this.view = 'play';
      this.render();
      return;
    }
    this.view = 'parent';
    this.parentEntries = null;
    this.parentError = '';
    this.render();
    void this.loadParent();
  }

  /** Cloud progress merged in main.ts: repaint with the freshest state. */
  refreshFromProgress(): void {
    if (!this.root.hidden) this.render();
  }

  private clearTimers(): void {
    for (const timer of this.timers) window.clearTimeout(timer);
    this.timers = [];
  }

  private later(fn: () => void, ms: number): void {
    this.timers.push(window.setTimeout(fn, ms));
  }

  private startRound(): void {
    const state = this.deps.getState();
    this.missions = generateRound(state);
    // Remember this round's signatures immediately, so exiting mid-round
    // still counts as "seen" for anti-repetition.
    this.deps.saveState(recordRoundSignatures(state, this.missions, Date.now()));
    this.missionIndex = 0;
    this.roundMarbles = [];
    this.roundStardust = 0;
    this.roundCounted = false;
    this.celebration = null;
    this.surpriseChosen = null;
    this.beginMission(true);
  }

  private beginMission(speak: boolean): void {
    const startMission = this.missions[this.missionIndex];
    this.phase =
      startMission?.scaffold && startMission.scaffoldMode === 'first'
        ? 'scaffold'
        : 'answering';
    this.scaffoldDone = false;
    this.scaffoldWrong = new Set();
    this.scaffoldReveal = false;
    this.scratchpad = '';
    this.wrongCount = 0;
    this.wrongOptions = new Set();
    this.lastDropIndex = null;
    this.missionStartedAt = Date.now();
    const mission = this.missions[this.missionIndex];
    this.memoryRevealed = mission?.kind === 'memory';
    this.render();
    if (this.memoryRevealed) this.scheduleMemoryHide();
    if (speak && mission) {
      speakGreek(
        this.phase === 'scaffold' && mission.scaffold
          ? mission.scaffold.spoken
          : mission.spoken,
        0.95,
      );
    }
  }

  /** Memory mission: generous look, then hide. Replay is unlimited. */
  private scheduleMemoryHide(): void {
    this.later(() => {
      if (!this.memoryRevealed) return;
      this.memoryRevealed = false;
      // Response time counts from the hide, not the looking time.
      this.missionStartedAt = Date.now();
      this.render();
      speakGreek('Ποια μπίλια είδες; Πάτα την!', 0.95);
    }, 3800);
  }

  private onClick(event: Event): void {
    const target = event.target as HTMLElement;
    const actionBtn = target.closest<HTMLButtonElement>('[data-nk-action]');
    if (actionBtn) {
      const action = actionBtn.dataset.nkAction;
      if (action === 'repeat') {
        const mission = this.missions[this.missionIndex];
        if (mission) {
          if (this.phase === 'scaffold' && mission.scaffold) speakGreek(mission.scaffold.spoken, 0.95);
          else if (this.phase === 'hint') speakGreek(mission.hintSpoken, 0.95);
          else if (this.phase === 'step') speakGreek(mission.step, 0.95);
          else speakGreek(mission.spoken, 0.95);
        }
      } else if (action === 'map') {
        this.deps.play('button'); stopSpeaking(); this.openMap();
      } else if (action === 'dress') {
        this.deps.play('button'); stopSpeaking(); this.openDress();
      } else if (action === 'surprise-skip') {
        this.deps.play('button');
        this.phase = 'roundEnd';
        this.render();
      } else if (action === 'surprise-continue') {
        this.deps.play('button');
        if (this.surpriseChosen === 'minigame') this.startMiniGame();
        else { this.phase = 'roundEnd'; this.render(); }
      } else if (action === 'mini-finish') {
        this.finishMiniGame();
      } else if (action === 'mini-another') {
        this.deps.play('button'); this.startMiniGame();
      } else if (action === 'story') {
        const progress = chapterProgress(this.deps.getState().completed.length);
        speakGreek(`${progress.story} ${progress.request}`, 0.95);
      } else if (action === 'memory-replay') {
        this.deps.play('button');
        this.memoryRevealed = true;
        this.render();
        this.scheduleMemoryHide();
      } else if (action === 'continue-round') {
        this.deps.play('button');
        this.startRound();
      } else if (action === 'celebrate-continue') {
        this.deps.play('button');
        this.celebration = null;
        this.advance();
      } else if (action === 'collection') {
        this.deps.play('button');
        this.openCollection();
      } else if (action === 'play') {
        this.deps.play('button');
        this.openSolo();
      } else if (action === 'home') {
        this.deps.play('button');
        stopSpeaking();
        this.deps.goGameHome();
      }
      return;
    }
    const surpriseBtn = target.closest<HTMLButtonElement>('[data-nk-surprise]');
    if (surpriseBtn) { this.chooseSurprise(surpriseBtn.dataset.nkSurprise as SurpriseReward); return; }
    const cosmeticBtn = target.closest<HTMLButtonElement>('[data-nk-cosmetic]');
    if (cosmeticBtn && !cosmeticBtn.disabled) { this.chooseCosmetic(cosmeticBtn.dataset.nkCosmetic ?? ''); return; }
    const chapterBtn = target.closest<HTMLButtonElement>('[data-nk-chapter]');
    if (chapterBtn) {
      const chapter = CHAPTERS[Number(chapterBtn.dataset.nkChapter)];
      if (chapter) {
        const season = chapterProgress(this.deps.getState().completed.length).season;
        const lines = chapterStory(chapter, season);
        speakGreek(`${chapter.name}. ${lines.story} ${lines.request}`, 0.95);
      }
      return;
    }
    const catchBtn = target.closest<HTMLButtonElement>('[data-nk-catch]');
    if (catchBtn) { this.tapCatch(Number(catchBtn.dataset.nkCatch)); return; }
    const slotBtn = target.closest<HTMLButtonElement>('[data-nk-slot]');
    if (slotBtn) { this.tapDecorateSlot(Number(slotBtn.dataset.nkSlot)); return; }
    const paletteBtn = target.closest<HTMLButtonElement>('[data-nk-palette]');
    if (paletteBtn) {
      this.decorateColor = paletteBtn.dataset.nkPalette as MarbleId;
      this.deps.play('pick'); this.render(); return;
    }
    const cardBtn = target.closest<HTMLButtonElement>('[data-nk-card]');
    if (cardBtn) { this.tapMemoryCard(Number(cardBtn.dataset.nkCard)); return; }
    const nameBtn = target.closest<HTMLButtonElement>('[data-nk-name]');
    if (nameBtn) { this.cycleNecklaceName(nameBtn.dataset.nkName ?? ''); return; }
    const arrangeBtn = target.closest<HTMLButtonElement>('[data-nk-arrange]');
    if (arrangeBtn) {
      this.arrangeId = this.arrangeId === arrangeBtn.dataset.nkArrange ? '' : (arrangeBtn.dataset.nkArrange ?? '');
      this.swapFirst = null; this.deps.play('button'); this.render(); return;
    }
    const swapBtn = target.closest<HTMLButtonElement>('[data-nk-swap]');
    if (swapBtn) { this.tapSwap(Number(swapBtn.dataset.nkSwap)); return; }
    const focusBtn = target.closest<HTMLButtonElement>('[data-nk-focus]');
    if (focusBtn) {
      void this.changeFocus(
        focusBtn.dataset.profileId ?? '',
        focusBtn.dataset.nkFocus as NecklaceFocus,
      );
      return;
    }
    const optionBtn = target.closest<HTMLButtonElement>('[data-nk-option]');
    if (optionBtn && !optionBtn.disabled) {
      this.answer(Number(optionBtn.dataset.nkOption));
    }
  }

  private answer(index: number): void {
    if (this.view !== 'play') return;
    const mission = this.missions[this.missionIndex];
    if (!mission) return;
    if (this.phase === 'scaffold' && mission.scaffold) {
      if (this.scaffoldWrong.has(index)) return;
      if (index === mission.scaffold.correctIndex) {
        this.scratchpad = mission.scaffold.scratchpad;
        this.scaffoldDone = true;
        this.phase = 'answering';
        this.deps.play('match');
        this.render();
        speakGreek(
          mission.scaffoldMode === 'first'
            ? `Μπράβο! ${mission.scaffold.scratchpad}. ${mission.spoken}`
            : `Μπράβο! ${mission.scaffold.scratchpad}. Τώρα ξανακοίτα την αποστολή!`,
          0.95,
        );
        return;
      }
      this.scaffoldWrong.add(index);
      this.deps.play('wrong');
      this.deps.vibrate(60);
      if (this.scaffoldWrong.size >= 2) this.scaffoldReveal = true;
      this.render();
      speakGreek(
        this.scaffoldReveal
          ? `Η νεράιδα σου δείχνει: ${mission.scaffold.scratchpad}. Πάτα το σωστό!`
          : mission.scaffold.hintSpoken,
        0.95,
      );
      return;
    }
    if (this.phase !== 'answering' && this.phase !== 'hint' && this.phase !== 'step') return;
    if (this.wrongOptions.has(index)) return;
    if (index === mission.correctIndex) {
      this.completeMission(this.wrongCount > 0 || this.scaffoldWrong.size > 0);
      return;
    }
    this.wrongCount += 1;
    this.wrongOptions.add(index);
    this.deps.play('wrong');
    this.deps.vibrate(60);
    if (
      this.wrongCount === 1 &&
      mission.scaffold &&
      mission.scaffoldMode === 'on-wrong' &&
      !this.scaffoldDone
    ) {
      // Anti-guessing: no immediate re-tap of the same options — the
      // fairy first returns her to the sub-step.
      this.phase = 'scaffold';
      this.render();
      speakGreek(
        `Πάμε ένα βήμα πίσω, μαζί! ${mission.scaffold.spoken}`,
        0.95,
      );
    } else if (this.wrongCount === 1) {
      this.phase = 'hint';
      this.render();
      speakGreek(mission.hintSpoken, 0.95);
    } else {
      this.phase = 'step';
      this.render();
      speakGreek(mission.step, 0.95);
    }
  }

  private chooseSurprise(reward: SurpriseReward): void {
    if (this.phase !== 'surprise' || this.surpriseChosen) return;
    this.surpriseChosen = reward;
    this.deps.saveState(applySurpriseReward(this.deps.getState(), reward));
    this.deps.play('fanfare');
    this.deps.vibrate([40, 40, 80]);
    this.render();
    speakGreek(SURPRISE_LABELS[reward].spoken, 0.95);
  }

  private chooseCosmetic(spec: string): void {
    const [kind, id] = spec.split(':');
    if (!kind || !id) return;
    const state = this.deps.getState();
    const catalogs: Record<string, CosmeticOption[]> = {
      outfit: FAIRY_OUTFITS, pet: PETS, petAccessory: PET_ACCESSORIES,
      clasp: CLASPS, theme: NECKLACE_THEMES,
    };
    const option = catalogs[kind]?.find((entry) => entry.id === id);
    if (!option || stardustTotal(state) < option.at) return;
    const next = {
      ...state,
      world: { ...state.world, [kind]: id, choicesUpdatedAt: Date.now() },
      current:
        kind === 'clasp' || kind === 'theme'
          ? { ...state.current, [kind]: id }
          : state.current,
    };
    this.deps.saveState(next);
    this.deps.play('themeChange');
    this.render();
    speakGreek(`Διάλεξες: ${option.name}!`, 0.95);
  }

  private cycleNecklaceName(id: string): void {
    const state = this.deps.getState();
    const completed = state.completed.map((entry) => {
      if (entry.id !== id) return entry;
      const at = NECKLACE_NAMES.indexOf(entry.name);
      return {
        ...entry,
        name: NECKLACE_NAMES[(at + 1) % NECKLACE_NAMES.length] as string,
        updatedAt: Date.now(),
      };
    });
    this.deps.saveState({ ...state, completed });
    this.deps.play('button');
    this.render();
  }

  private tapSwap(index: number): void {
    if (!this.arrangeId) return;
    if (this.swapFirst === null) {
      this.swapFirst = index;
      this.deps.play('pick');
      this.render();
      return;
    }
    const first = this.swapFirst;
    this.swapFirst = null;
    const state = this.deps.getState();
    const completed = state.completed.map((entry) => {
      if (entry.id !== this.arrangeId) return entry;
      const marbles = [...entry.marbles];
      const tmp = marbles[first] as MarbleId;
      marbles[first] = marbles[index] as MarbleId;
      marbles[index] = tmp;
      return { ...entry, marbles, updatedAt: Date.now() };
    });
    this.deps.saveState({ ...state, completed });
    this.deps.play('match');
    this.render();
  }

  private startMiniGame(): void {
    const kinds: MiniKind[] = ['catch', 'decorate', 'memory'];
    this.miniKind = kinds[Math.floor(Math.random() * kinds.length)] as MiniKind;
    this.view = 'minigame';
    this.miniDone = false;
    this.miniRewarded = false;
    this.catchLeft = new Set(Array.from({ length: 12 }, (_, i) => i));
    this.decorateSlots = Array.from({ length: 10 }, () => 'purple' as MarbleId);
    const icons = ['💎', '🌸', '⭐', '🦋', '🍓', '🌙'];
    this.memoryCards = [...icons, ...icons].sort(() => Math.random() - 0.5);
    this.memoryOpen = new Set();
    this.memoryMatched = new Set();
    this.render();
    speakGreek(
      this.miniKind === 'catch'
        ? 'Πιάσε όλη την αστερόσκονη! Πάτα τα αστέρια!'
        : this.miniKind === 'decorate'
          ? 'Στόλισε το κολιέ όπως θέλεις!'
          : 'Βρες τα ίδια ζευγάρια!',
      0.95,
    );
  }

  private tapCatch(index: number): void {
    if (!this.catchLeft.has(index) || this.miniDone) return;
    this.catchLeft.delete(index);
    this.deps.play('pick');
    if (this.catchLeft.size === 0) this.finishMiniGame();
    else this.render();
  }

  private tapDecorateSlot(index: number): void {
    if (this.miniDone) return;
    this.decorateSlots[index] = this.decorateColor;
    this.deps.play('pick');
    this.render();
  }

  private tapMemoryCard(index: number): void {
    if (this.miniDone || this.memoryMatched.has(index) || this.memoryOpen.has(index)) return;
    if (this.memoryOpen.size >= 2) return;
    this.memoryOpen.add(index);
    this.deps.play('pick');
    if (this.memoryOpen.size === 2) {
      const [a, b] = [...this.memoryOpen] as [number, number];
      if (this.memoryCards[a] === this.memoryCards[b]) {
        this.memoryMatched.add(a);
        this.memoryMatched.add(b);
        this.memoryOpen = new Set();
        this.deps.play('match');
        if (this.memoryMatched.size === this.memoryCards.length) {
          this.render();
          this.later(() => this.finishMiniGame(), 650);
          return;
        }
      } else {
        this.render();
        this.later(() => { this.memoryOpen = new Set(); this.render(); }, 900);
        return;
      }
    }
    this.render();
  }

  private finishMiniGame(): void {
    if (this.miniDone) return;
    this.miniDone = true;
    if (!this.miniRewarded) {
      this.miniRewarded = true;
      this.deps.saveState(recordMiniGame(this.deps.getState()));
    }
    this.deps.play('win');
    this.render();
    speakGreek('Μπράβο! Κέρδισες αστερόσκονη!', 0.95);
  }

  private completeMission(helped: boolean): void {
    const mission = this.missions[this.missionIndex];
    if (!mission) return;
    const now = Date.now();
    const durationMs = this.missionStartedAt > 0 ? now - this.missionStartedAt : undefined;
    this.lastFirstTry = !helped;
    if (!helped) this.roundStardust += 1;
    let state = recordCategoryResult(
      this.deps.getState(),
      mission.category,
      helped,
      now,
      durationMs,
      mission.kind,
    );
    // Count the round exactly when its 5th mission is solved, whatever
    // the child taps next (Collection/Home used to skip the count).
    if (this.missionIndex >= this.missions.length - 1 && !this.roundCounted) {
      this.roundCounted = true;
      state = { ...state, roundsPlayed: state.roundsPlayed + 1 };
    }
    const goldenWaiting = state.world.goldenPending > 0;
    const marble: MarbleId = goldenWaiting ? 'gold' : surpriseMarble();
    if (goldenWaiting) {
      state = {
        ...state,
        world: { ...state.world, goldenPending: state.world.goldenPending - 1 },
      };
    }
    const drop = dropMarble(
      state,
      marble,
      now,
      `necklace-${now.toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`,
    );
    state = drop.state;
    this.deps.saveState(state);
    this.roundMarbles.push(marble);
    this.lastDropIndex = drop.completedNecklace
      ? NECKLACE_SIZE - 1
      : state.current.marbles.length - 1;
    this.celebration = drop.completedNecklace;
    this.phase = 'dropping';
    this.deps.play(
      drop.completedNecklace
        ? (['fanfare', 'win', 'match'] as const)[state.completed.length % 3] as SoundEffect
        : goldenWaiting ? 'fanfare' : 'correct',
    );
    this.deps.vibrate(drop.completedNecklace ? [60, 60, 120] : 40);
    const praise = PRAISE[Math.floor(Math.random() * PRAISE.length)] as string;
    if (drop.completedNecklace) {
      const gem = gemById(drop.completedNecklace.gemId);
      speakGreek(`${praise} Το κολιέ ολοκληρώθηκε! Κέρδισες το σπάνιο πετράδι: ${gem.name}!`, 0.95);
    } else {
      speakGreek(
        helped
          ? `${praise} Κέρδισες μια ${MARBLES[marble].name}!`
          : `${praise} Κέρδισες μια ${MARBLES[marble].name} και αστερόσκονη!`,
        0.95,
      );
    }
    this.render();
    this.later(() => {
      if (this.celebration) {
        this.phase = 'celebrate';
        this.render();
      } else {
        this.advance();
      }
    }, drop.completedNecklace ? 1500 : 1350);
  }

  private advance(): void {
    this.missionIndex += 1;
    if (this.missionIndex >= this.missions.length) {
      this.phase = 'surprise';
      this.surpriseChosen = null;
      this.render();
      speakGreek('Τέλος γύρου! Διάλεξε ένα κουτί έκπληξη!', 0.95);
      return;
    }
    this.beginMission(true);
  }

  private async loadParent(): Promise<void> {
    const profile = this.deps.getProfile();
    if (!profile || profile.role !== 'parent') return;
    try {
      this.parentEntries = await fetchNecklaceFamily(profile.familyId);
    } catch {
      this.parentError = 'Δεν φορτώθηκαν τα στοιχεία. Έλεγξε τη σύνδεση και ξαναδοκίμασε.';
    }
    if (this.view === 'parent') this.render();
  }

  private async changeFocus(profileId: string, focus: NecklaceFocus): Promise<void> {
    if (!profileId || this.parentBusy) return;
    this.parentBusy = true;
    this.deps.play('button');
    try {
      await setNecklaceFocus(profileId, focus);
      if (this.parentEntries) {
        this.parentEntries = this.parentEntries.map((entry) =>
          entry.profile.id === profileId
            ? { ...entry, state: { ...entry.state, focus, focusUpdatedAt: Date.now() } }
            : entry,
        );
      }
      this.deps.toast('✅ Η έμφαση αποθηκεύτηκε.');
    } catch {
      this.deps.toast('⚠️ Δεν αποθηκεύτηκε η έμφαση. Δοκίμασε ξανά.');
    } finally {
      this.parentBusy = false;
      if (this.view === 'parent') this.render();
    }
  }

  // -------------------------------------------------------------- render

  private render(): void {
    if (this.view === 'map') { this.root.innerHTML = this.mapHtml(); return; }
    if (this.view === 'dress') { this.root.innerHTML = this.dressHtml(); return; }
    if (this.view === 'minigame') { this.root.innerHTML = this.miniGameHtml(); return; }
    if (this.view === 'collection') {
      this.root.innerHTML = this.collectionHtml();
      return;
    }
    if (this.view === 'parent') {
      this.root.innerHTML = this.parentHtml();
      return;
    }
    this.root.innerHTML = this.playHtml();
    this.mountVisualOptions();
  }

  private bgStyle(state: NecklaceState): string {
    const progress = chapterProgress(state.completed.length);
    // Each season re-tints the same illustrated scenes so a new «εποχή»
    // feels new without new artwork.
    const tints = ['29,15,61', '8,60,70', '80,20,50', '70,45,10'];
    const tint = tints[(progress.season - 1) % tints.length] as string;
    return `background-image:linear-gradient(180deg,rgba(${tint},0.38),rgba(${tint},0.72) 62%,rgba(${tint},0.88)),url(${import.meta.env.BASE_URL}necklace/${progress.chapter.bg}.webp)`;
  }

  private outfitOf(state: NecklaceState): CosmeticOption {
    return FAIRY_OUTFITS.find((o) => o.id === state.world.outfit) ?? (FAIRY_OUTFITS[0] as CosmeticOption);
  }

  private petBadge(state: NecklaceState): string {
    const pet = PETS.find((o) => o.id === state.world.pet) ?? (PETS[0] as CosmeticOption);
    const acc = PET_ACCESSORIES.find((o) => o.id === state.world.petAccessory);
    return `<span class="nk-pet" aria-hidden="true">${pet.icon}${acc && acc.id !== 'none' ? `<i>${acc.icon}</i>` : ''}</span>`;
  }

  private navRow(): string {
    return `<div class="nk-nav-row">
      <button type="button" class="nk-nav-btn" data-nk-action="map">🗺️ Χάρτης</button>
      <button type="button" class="nk-nav-btn" data-nk-action="dress">👗 Ντύσιμο</button>
      <button type="button" class="nk-nav-btn" data-nk-action="collection">💎 Συλλογή</button>
    </div>`;
  }

  private playHtml(): string {
    const state = this.deps.getState();
    const mission = this.missions[this.missionIndex];
    const gem = nextGem(state.completed.length);
    const necklace = necklaceSvg(
      this.celebration ? this.celebration.marbles : state.current.marbles,
      this.celebration ? gemById(this.celebration.gemId) : gem,
      this.celebration !== null,
      this.phase === 'dropping' ? this.lastDropIndex : null,
    );
    const dots = this.missions
      .map(
        (_, i) =>
          `<span class="nk-round-dot${i < this.missionIndex || this.phase === 'roundEnd' ? ' done' : i === this.missionIndex ? ' now' : ''}"></span>`,
      )
      .join('');
    let body = '';
    if (this.phase === 'surprise') {
      const rewards = surpriseRewards(state.roundsPlayed);
      body = this.surpriseChosen
        ? `<div class="nk-celebrate nk-surprise-reveal">
            <div class="nk-sparkles" aria-hidden="true">${'<i></i>'.repeat(14)}</div>
            <p class="nk-surprise-icon">${SURPRISE_LABELS[this.surpriseChosen].icon}</p>
            <p class="nk-celebrate-title">${escapeHtml(SURPRISE_LABELS[this.surpriseChosen].name)}</p>
            <div class="nk-celebrate-actions">
              <button type="button" class="nk-big-btn primary" data-nk-action="surprise-continue">${this.surpriseChosen === 'minigame' ? '🎈 Παίξε το παιχνίδι' : '▶️ Συνέχεια'}</button>
            </div>
          </div>`
        : `<div class="nk-celebrate">
            <p class="nk-celebrate-title">🎁 Διάλεξε ένα κουτί!</p>
            <div class="nk-surprise-boxes">
              ${rewards.map((reward, i) => `<button type="button" class="nk-surprise-box nk-box-${i}" data-nk-surprise="${reward}" aria-label="Κουτί έκπληξη ${i + 1}">🎁</button>`).join('')}
            </div>
            <button type="button" class="nk-big-btn" data-nk-action="surprise-skip">Παράλειψη</button>
          </div>`;
    } else if (this.phase === 'celebrate' && this.celebration) {
      const won = gemById(this.celebration.gemId);
      const progress = chapterProgress(state.completed.length);
      const variant = state.completed.length % 3;
      body = `<div class="nk-celebrate nk-celebrate-v${variant}">
        <div class="nk-sparkles" aria-hidden="true">${'<i></i>'.repeat(14)}</div>
        <span class="nk-fairy-wrap nk-fairy-big">${fairySvg('celebrating', this.outfitOf(state))}${this.petBadge(state)}</span>
        <p class="nk-celebrate-title">${['🎉 Το κολιέ ολοκληρώθηκε!', '🌈 Υπέροχο κολιέ!', '👑 Κολιέ για πριγκίπισσα!'][variant]}</p>
        <p class="nk-celebrate-gem">Σπάνιο πετράδι: <strong>${escapeHtml(won.name)}</strong></p>
        ${progress.season > 1 && progress.inChapter === 0 && progress.index === 0 ? `<p class="nk-season-banner">🌈 Νέα εποχή! Εποχή ${progress.season}</p>` : ''}
        <p class="nk-story-beat">${progress.chapter.icon} ${escapeHtml(progress.request)} <button type="button" class="nk-story-listen" data-nk-action="story" aria-label="Άκου την ιστορία">🔊</button></p>
        <div class="nk-celebrate-actions">
          <button type="button" class="nk-big-btn primary" data-nk-action="celebrate-continue">▶️ Συνέχεια</button>
          <button type="button" class="nk-big-btn" data-nk-action="collection">💎 Συλλογή</button>
          <button type="button" class="nk-big-btn" data-nk-action="map">🗺️ Χάρτης</button>
          <button type="button" class="nk-big-btn" data-nk-action="dress">👗 Ντύσιμο</button>
        </div>
      </div>`;
    } else if (mission) {
      const inScaffold = this.phase === 'scaffold' && mission.scaffold;
      const mood: FairyMood =
        this.phase === 'dropping' ? 'celebrating'
        : this.phase === 'hint' || this.phase === 'step' || inScaffold ? 'helping'
        : 'thinking';
      const help =
        inScaffold
          ? `<div class="nk-help hint">🧚 ${this.scaffoldReveal ? `Κοίτα: ${escapeHtml(mission.scaffold?.scratchpad ?? '')}` : mission.scaffoldMode === 'first' ? 'Πρώτα αυτό το βήμα!' : 'Ένα βήμα πίσω, μαζί!'}</div>`
          : this.phase === 'hint'
            ? `<div class="nk-help hint">💡 ${escapeHtml(mission.hint)}</div>`
            : this.phase === 'step'
              ? `<div class="nk-help step">🧚 ${escapeHtml(mission.step)}</div>`
              : this.phase === 'dropping'
                ? `<div class="nk-help praise">${this.lastFirstTry ? '✨ Μπράβο! Μπίλια και αστερόσκονη!' : '✨ Μπράβο! Η μπίλια μπαίνει στο κολιέ…'}</div>`
                : '';
      body = `
        <div class="nk-prompt-row">
          <span class="nk-fairy-wrap">${fairySvg(mood, this.outfitOf(state))}${this.petBadge(state)}</span>
          <p class="nk-prompt">${escapeHtml(inScaffold ? (mission.scaffold?.prompt ?? mission.prompt) : mission.prompt)}</p>
          <button type="button" class="nk-repeat" data-nk-action="repeat" aria-label="Άκου ξανά">🔊</button>
        </div>
        ${this.scratchpad && !inScaffold ? `<div class="nk-scratchpad">✏️ ${escapeHtml(this.scratchpad)}</div>` : ''}
        ${inScaffold && mission.scaffold ? visualHtml({ ...mission, visual: mission.scaffold.visual }) : visualHtml(mission)}
        ${mission.kind === 'memory' && !this.memoryRevealed && this.phase !== 'dropping' ? '<button type="button" class="nk-big-btn nk-memory-replay" data-nk-action="memory-replay">👀 Ξαναδές τις μπίλιες</button>' : ''}
        ${help}
        <div class="nk-answers" data-nk-answers></div>`;
    }
    const endCard =
      this.phase === 'roundEnd'
        ? endCardHtml({
            title: '🧚 Τέλος γύρου!',
            stats: [
              `Μάζεψες <strong>${this.roundMarbles.length} μπίλιες</strong> ${this.roundMarbles.map((id) => marbleHtml(id, 'nk-marble-inline')).join('')}`,
              this.roundStardust > 0
                ? `Κέρδισες <strong>✨ ${this.roundStardust} αστερόσκονη</strong> με την πρώτη!`
                : `Η αστερόσκονή σου είναι ✨ ${stardustTotal(state)}.`, 
              `Το κολιέ έχει <strong>${state.current.marbles.length} από ${NECKLACE_SIZE}</strong> μπίλιες.`,
              state.current.marbles.length === 0 && state.completed.length > 0
                ? 'Ένα ολοκαίνουργιο κολιέ σε περιμένει!'
                : `Λίγες ακόμα για το σπάνιο πετράδι!`,
            ],
            buttons: [
              { label: '▶️ Άλλος γύρος', actionAttr: 'data-nk-action="continue-round"', primary: true },
              { label: '💎 Συλλογή', actionAttr: 'data-nk-action="collection"' },
              { label: '🗺️ Χάρτης', actionAttr: 'data-nk-action="map"' },
              { label: '👗 Ντύσιμο', actionAttr: 'data-nk-action="dress"' },
              { label: '🏠 Αρχική', actionAttr: 'data-nk-action="home"' },
            ],
          })
        : '';
    const chapter = chapterProgress(state.completed.length);
    const clasp = CLASPS.find((o) => o.id === state.current.clasp) ?? (CLASPS[0] as CosmeticOption);
    return `<div class="nk-stage nk-stage-v3" style="${this.bgStyle(state)}">
      <div class="nk-sparkle-layer" aria-hidden="true">${'<i></i>'.repeat(10)}</div>
      <div class="nk-necklace-wrap nk-cushion nk-theme-${escapeHtml(state.current.theme)}">${necklace}
        <span class="nk-clasp" aria-hidden="true">${clasp.icon}</span>
        <span class="nk-chapter-chip">${chapter.chapter.icon} ${chapter.inChapter}/5${chapter.season > 1 ? ` · Εποχή ${chapter.season}` : ''}</span>
        <span class="nk-necklace-count">${this.celebration ? NECKLACE_SIZE : state.current.marbles.length}/${NECKLACE_SIZE}</span>
      </div>
      <div class="nk-round-dots" aria-hidden="true">${dots}<span class="nk-stardust-chip" title="Αστερόσκονη">✨ ${stardustTotal(state)}</span></div>
      ${body}
      ${endCard}
    </div>`;
  }

  /** Answer buttons live inside the visual for tap-the-object missions. */
  private mountVisualOptions(): void {
    const mission = this.missions[this.missionIndex];
    if (!mission || this.phase === 'celebrate' || this.phase === 'roundEnd' || this.phase === 'surprise') return;
    if (this.phase === 'scaffold' && mission.scaffold) {
      const answersEl = this.root.querySelector<HTMLElement>('[data-nk-answers]');
      if (!answersEl) return;
      const marbleClasses = ['nk-answer-purple', 'nk-answer-pink', 'nk-answer-turquoise'];
      answersEl.innerHTML = mission.scaffold.options
        .map((option, index) => {
          const wrong = this.scaffoldWrong.has(index);
          const reveal = this.scaffoldReveal && index === mission.scaffold?.correctIndex;
          const disabled = wrong || (this.scaffoldReveal && index !== mission.scaffold?.correctIndex);
          return `<button type="button" class="nk-answer ${marbleClasses[index % 3]}${wrong ? ' wrong' : ''}${reveal ? ' reveal' : ''}"${disabled ? ' disabled' : ''} data-nk-option="${index}">${escapeHtml(option.label)}</button>`;
        })
        .join('');
      return;
    }
    const answers = this.root.querySelector<HTMLElement>('[data-nk-answers]');
    const oddGrid = this.root.querySelector<HTMLElement>('[data-nk-odd-grid]');
    const compare = this.root.querySelector<HTMLElement>('[data-nk-compare]');
    const optionState = (index: number): string => {
      const wrong = this.wrongOptions.has(index);
      const reveal = this.phase === 'step' && index === mission.correctIndex;
      const disabled =
        this.phase === 'dropping' || wrong || (this.phase === 'step' && index !== mission.correctIndex);
      return `${wrong ? ' wrong' : ''}${reveal ? ' reveal' : ''}"${disabled ? ' disabled' : ''}`;
    };
    if (oddGrid) {
      oddGrid.innerHTML = mission.options
        .map(
          (option, index) =>
            `<button type="button" class="nk-odd-btn${option.item ? '' : ' nk-odd-num'}${optionState(index)} data-nk-option="${index}" aria-label="${option.item ? `Μπίλια ${index + 1}` : `Αριθμός ${option.label}`}">${option.item ? patternItemHtml(option.item) : escapeHtml(option.label)}</button>`,
        )
        .join('');
      if (answers) answers.remove();
      return;
    }
    const memoryBox = this.root.querySelector<HTMLElement>('[data-nk-memory]');
    if (memoryBox && mission.visual.type === 'memory') {
      memoryBox.innerHTML = this.memoryRevealed
        ? mission.visual.items.map(patternItemHtml).join('')
        : mission.visual.items.map(() => '<span class="nk-memory-hidden">?</span>').join('');
      if (this.memoryRevealed && answers) {
        answers.innerHTML = '<p class="nk-memory-wait">Κοίτα καλά… 👀</p>';
        return;
      }
    }
    if (compare && mission.visual.type === 'compare') {
      const { left, right } = mission.visual;
      compare.innerHTML = [left, right]
        .map(
          (value, index) =>
            `<button type="button" class="nk-jar${optionState(index)} data-nk-option="${index}" aria-label="Βάζο με ${value} μπίλιες">${numberPicture(value)}</button>`,
        )
        .join('<span class="nk-op">ή</span>');
      if (answers) answers.remove();
      return;
    }
    if (!answers) return;
    const marbleClasses = ['nk-answer-purple', 'nk-answer-pink', 'nk-answer-turquoise'];
    answers.innerHTML = mission.options
      .map((option, index) =>
        option.item
          ? `<button type="button" class="nk-answer nk-answer-item${optionState(index)} data-nk-option="${index}" aria-label="Επιλογή ${index + 1}">${patternItemHtml(option.item)}</button>`
          : `<button type="button" class="nk-answer ${marbleClasses[index % 3]}${option.label.length > 6 ? ' nk-answer-long' : ''}${optionState(index)} data-nk-option="${index}">${escapeHtml(option.label)}</button>`,
      )
      .join('');
  }

  private mapHtml(): string {
    const state = this.deps.getState();
    const progress = chapterProgress(state.completed.length);
    const cards = CHAPTERS.map((chapter, index) => {
      const unlocked = index < progress.unlocked;
      const current = index === progress.index;
      const done = index < progress.index;
      return `<button type="button" class="nk-chapter-card${current ? ' current' : ''}${unlocked ? '' : ' locked'}"
        data-nk-chapter="${index}" ${unlocked ? '' : 'disabled'}
        style="background-image:linear-gradient(180deg,transparent 30%,rgba(29,15,61,0.88)),url(${import.meta.env.BASE_URL}necklace/${chapter.bg}.webp)">
        <span class="nk-chapter-state">${done ? '✅' : current ? '⭐ Είσαι εδώ' : unlocked ? chapter.icon : '🔒'}</span>
        <span class="nk-chapter-name">${chapter.icon} ${escapeHtml(chapter.name)}</span>
        <span class="nk-chapter-req">${unlocked ? escapeHtml(chapterStory(chapter, progress.season).request) : `Ξεκλειδώνει στα ${(progress.season - 1) * 20 + index * 5} κολιέ`}</span>
        ${current ? `<span class="nk-chapter-progress">${'💎'.repeat(progress.inChapter)}${'🤍'.repeat(Math.max(0, 5 - progress.inChapter))} ${progress.inChapter}/5</span>` : ''}
      </button>`;
    }).join('');
    return `<div class="nk-stage nk-scroll nk-stage-v3" style="${this.bgStyle(state)}">
      <h2 class="nk-title">🗺️ Ο χάρτης της νεράιδας</h2>
      <p class="nk-map-note">Έχεις ${state.completed.length} κολιέ! Ακόμα ${progress.toNext} για να ολοκληρώσεις το κεφάλαιο.</p>
      ${progress.season > 1 ? `<p class="nk-season-badge">🌈 Εποχή ${progress.season}${progress.completedSeasons > 0 ? ` · ✅ Ολοκληρωμένες εποχές: ${progress.completedSeasons}` : ''}</p>` : ''}
      ${this.navRow()}
      <div class="nk-chapter-grid">${cards}</div>
      <div class="nk-celebrate-actions">
        <button type="button" class="nk-big-btn primary" data-nk-action="play">▶️ Παίξε</button>
        <button type="button" class="nk-big-btn" data-nk-action="home">🏠 Αρχική</button>
      </div>
    </div>`;
  }

  private cosmeticSection(
    title: string,
    kind: string,
    options: CosmeticOption[],
    selected: string,
    dust: number,
  ): string {
    return `<h3 class="nk-dress-title">${title}</h3>
      <div class="nk-cosmetic-row">${options.map((option) => {
        const locked = dust < option.at;
        return `<button type="button" class="nk-cosmetic${selected === option.id ? ' selected' : ''}${locked ? ' locked' : ''}"
          data-nk-cosmetic="${kind}:${option.id}" ${locked ? 'disabled' : ''}
          style="--c1:${option.colors[0]};--c2:${option.colors[1]}">
          <span class="nk-cosmetic-icon">${locked ? '🔒' : option.icon}</span>
          <span class="nk-cosmetic-name">${escapeHtml(option.name)}</span>
          ${locked ? `<span class="nk-cosmetic-at">✨ ${option.at}</span>` : ''}
        </button>`;
      }).join('')}</div>`;
  }

  private dressHtml(): string {
    const state = this.deps.getState();
    const dust = stardustTotal(state);
    return `<div class="nk-stage nk-scroll nk-stage-v3" style="${this.bgStyle(state)}">
      <h2 class="nk-title">👗 Ντύσε τη νεράιδα</h2>
      <p class="nk-stardust-total">✨ Αστερόσκονη: <strong>${dust}</strong></p>
      ${this.navRow()}
      <div class="nk-dress-preview">
        <span class="nk-fairy-wrap nk-fairy-huge">${fairySvg('celebrating', this.outfitOf(state))}</span>
        ${this.petBadge(state)}
      </div>
      ${this.cosmeticSection('👗 Φόρεμα νεράιδας', 'outfit', FAIRY_OUTFITS, state.world.outfit, dust)}
      ${this.cosmeticSection('🐾 Φίλος', 'pet', PETS, state.world.pet, dust)}
      ${this.cosmeticSection('🎀 Στολίδι φίλου', 'petAccessory', PET_ACCESSORIES, state.world.petAccessory, dust)}
      ${this.cosmeticSection('⭐ Κούμπωμα κολιέ', 'clasp', CLASPS, state.world.clasp, dust)}
      ${this.cosmeticSection('💎 Θέμα κολιέ', 'theme', NECKLACE_THEMES, state.world.theme, dust)}
      <div class="nk-celebrate-actions">
        <button type="button" class="nk-big-btn primary" data-nk-action="play">▶️ Παίξε</button>
        <button type="button" class="nk-big-btn" data-nk-action="home">🏠 Αρχική</button>
      </div>
    </div>`;
  }

  private miniGameHtml(): string {
    const state = this.deps.getState();
    let body = '';
    if (this.miniDone) {
      body = `<div class="nk-celebrate">
        <div class="nk-sparkles" aria-hidden="true">${'<i></i>'.repeat(14)}</div>
        <p class="nk-celebrate-title">🎉 Μπράβο!</p>
        <p class="nk-celebrate-gem">Κέρδισες αστερόσκονη! ✨ ${stardustTotal(state)}</p>
        <div class="nk-celebrate-actions">
          <button type="button" class="nk-big-btn primary" data-nk-action="play">▶️ Αποστολές</button>
          <button type="button" class="nk-big-btn" data-nk-action="mini-another">🎈 Άλλο παιχνίδι</button>
          <button type="button" class="nk-big-btn" data-nk-action="home">🏠 Αρχική</button>
        </div>
      </div>`;
    } else if (this.miniKind === 'catch') {
      const stars = Array.from({ length: 12 }, (_, i) => {
        const left = 6 + ((i * 37) % 84);
        const top = 6 + ((i * 53) % 78);
        return this.catchLeft.has(i)
          ? `<button type="button" class="nk-catch-star" data-nk-catch="${i}" style="left:${left}%;top:${top}%" aria-label="Αστέρι">⭐</button>`
          : '';
      }).join('');
      body = `<p class="nk-mini-title">⭐ Πιάσε την αστερόσκονη! (${12 - this.catchLeft.size}/12)</p>
        <div class="nk-catch-field">${stars}</div>`;
    } else if (this.miniKind === 'decorate') {
      const palette: MarbleId[] = ['purple', 'pink', 'turquoise', 'gold', 'mint', 'coral', 'lavender'];
      body = `<p class="nk-mini-title">💎 Στόλισε το κολιέ σου!</p>
        <div class="nk-decorate-arc">${this.decorateSlots.map((id, i) =>
          `<button type="button" class="nk-decorate-slot" data-nk-slot="${i}" aria-label="Θέση ${i + 1}">${marbleHtml(id, 'nk-marble-big')}</button>`).join('')}</div>
        <div class="nk-palette">${palette.map((id) =>
          `<button type="button" class="nk-palette-btn${this.decorateColor === id ? ' selected' : ''}" data-nk-palette="${id}" aria-label="${escapeHtml(MARBLES[id].name)}">${marbleHtml(id, 'nk-marble-big')}</button>`).join('')}</div>
        <div class="nk-celebrate-actions"><button type="button" class="nk-big-btn primary" data-nk-action="mini-finish">✨ Έτοιμο!</button></div>`;
    } else {
      body = `<p class="nk-mini-title">🃏 Βρες τα ίδια ζευγάρια!</p>
        <div class="nk-memory-grid">${this.memoryCards.map((icon, i) => {
          const open = this.memoryOpen.has(i) || this.memoryMatched.has(i);
          return `<button type="button" class="nk-memory-card${open ? ' open' : ''}${this.memoryMatched.has(i) ? ' matched' : ''}" data-nk-card="${i}" aria-label="Κάρτα ${i + 1}">${open ? icon : '💎'}</button>`;
        }).join('')}</div>`;
    }
    return `<div class="nk-stage nk-stage-v3" style="${this.bgStyle(state)}">
      ${body}
      ${this.miniDone ? '' : '<div class="nk-celebrate-actions"><button type="button" class="nk-big-btn" data-nk-action="mini-finish">Παράλειψη</button></div>'}
    </div>`;
  }


  private collectionHtml(): string {
    const state = this.deps.getState();
    const gem = nextGem(state.completed.length);
    const completed = [...state.completed].reverse();
    const dust = stardustTotal(state);
    const frame = collectionFrameClass(dust);
    const unlocked = unlockedMilestones(dust);
    const next = nextMilestone(dust);
    const cards = completed.length
      ? completed
          .map((entry) => {
            const entryGem = gemById(entry.gemId);
            const arranging = this.arrangeId === entry.id;
            return `<figure class="nk-collection-card ${frame} nk-theme-${escapeHtml(entry.theme)}">
              ${necklaceSvg(entry.marbles, entryGem, true)}
              <figcaption>${escapeHtml(entry.name || `💎 ${entryGem.name}`)}</figcaption>
              <div class="nk-card-actions">
                <button type="button" class="nk-card-btn" data-nk-name="${escapeHtml(entry.id)}" aria-label="Άλλαξε όνομα">✏️ Όνομα</button>
                <button type="button" class="nk-card-btn" data-nk-arrange="${escapeHtml(entry.id)}" aria-label="Τακτοποίησε τις μπίλιες">🔀 Μπίλιες</button>
              </div>
              ${arranging ? `<div class="nk-arrange-row">${entry.marbles.map((id, i) => `<button type="button" class="nk-arrange-marble${this.swapFirst === i ? ' picked' : ''}" data-nk-swap="${i}" aria-label="Μπίλια ${i + 1}">${marbleHtml(id)}</button>`).join('')}</div><p class="nk-arrange-hint">Πάτα δύο μπίλιες για να αλλάξουν θέση!</p>` : ''}
            </figure>`;
          })
          .join('')
      : '<p class="nk-empty">Ακόμα κανένα ολοκληρωμένο κολιέ. Το πρώτο σπάνιο πετράδι σε περιμένει!</p>';
    return `<div class="nk-stage nk-scroll nk-stage-v3" style="${this.bgStyle(state)}">
      <h2 class="nk-title">💎 Η συλλογή μου</h2>
      ${this.navRow()}
      <p class="nk-stardust-total">✨ Αστερόσκονη: <strong>${dust}</strong></p>
      ${unlocked.length ? `<p class="nk-milestones">Ξεκλείδωσες: ${unlocked.map((m) => escapeHtml(m.name)).join(' · ')}</p>` : ''}
      ${next ? `<p class="nk-next-gem">Στα ✨ ${next.at} ξεκλειδώνεις: <strong>${escapeHtml(next.name)}</strong> (ακόμα ${next.at - dust})</p>` : '<p class="nk-next-gem">Ξεκλείδωσες όλα τα στολίδια! 👑</p>'}
      <div class="nk-necklace-wrap">${necklaceSvg(state.current.marbles, gem, false)}
        <span class="nk-necklace-count">${state.current.marbles.length}/${NECKLACE_SIZE}</span>
      </div>
      <p class="nk-next-gem">Επόμενο σπάνιο πετράδι: <strong>???</strong> — συμπλήρωσε το κολιέ για να το δεις!</p>
      <div class="nk-collection-grid">${cards}</div>
      <div class="nk-celebrate-actions">
        <button type="button" class="nk-big-btn primary" data-nk-action="play">▶️ Παίξε</button>
        <button type="button" class="nk-big-btn" data-nk-action="home">🏠 Αρχική</button>
      </div>
    </div>`;
  }

  private parentHtml(): string {
    const profile = this.deps.getProfile();
    if (!profile || profile.role !== 'parent') {
      return '<div class="nk-stage nk-scroll"><p class="nk-empty">Η οθόνη αυτή είναι μόνο για προφίλ γονέα.</p></div>';
    }
    if (this.parentError) {
      return `<div class="nk-stage nk-scroll"><h2 class="nk-title">👨‍👩‍👧 Πρόοδος</h2><p class="nk-empty">${escapeHtml(this.parentError)}</p></div>`;
    }
    if (!this.parentEntries) {
      return '<div class="nk-stage nk-scroll"><h2 class="nk-title">👨‍👩‍👧 Πρόοδος</h2><p class="nk-empty">Φορτώνει…</p></div>';
    }
    const children = this.parentEntries.filter((entry) => entry.profile.role === 'child');
    if (children.length === 0) {
      return '<div class="nk-stage nk-scroll"><h2 class="nk-title">👨‍👩‍👧 Πρόοδος</h2><p class="nk-empty">Δεν υπάρχουν προφίλ παιδιών στην οικογένεια.</p></div>';
    }
    const focusKeys: NecklaceFocus[] = ['mixed', 'addsub', 'multiplication', 'logic'];
    const cards = children
      .map((entry) => {
        const { state } = entry;
        const rows = NECKLACE_CATEGORIES.map((category) => {
          const cat = state.categories[category];
          const struggle = categoryStruggle(cat);
          const badge =
            struggle === 'new'
              ? '<span class="nk-badge">ακόμα τίποτα</span>'
              : struggle === 'helped'
                ? '<span class="nk-badge warn">χρειάζεται βοήθεια τελευταία</span>'
                : '<span class="nk-badge ok">σταθερά</span>';
          const levelDots = Array.from({ length: MAX_LEVEL }, (_, i) =>
            `<span class="nk-level-dot${i < cat.level ? ' on' : ''}"></span>`,
          ).join('');
          return `<div class="nk-parent-row">
            <span class="nk-parent-cat">${CATEGORY_LABELS[category]}</span>
            <span class="nk-level-dots" title="Επίπεδο ${cat.level}">${levelDots}</span>
            <span class="nk-parent-nums">✅ ${cat.firstTry} με την πρώτη · 💡 ${cat.assisted} με βοήθεια${medianDurationSeconds(cat) !== null ? ` · ⏱️ ~${medianDurationSeconds(cat)} δευτ.` : ''}</span>
            ${badge}
          </div>`;
        }).join('');
        const kindEntries = Object.entries(state.kindStats ?? {})
          .map(([kind, stat]) => ({ kind, stat, total: stat.firstTry + stat.assisted }))
          .filter((entry) => entry.total > 0)
          .sort((a, b) => b.total - a.total)
          .slice(0, 10);
        const kindRows = kindEntries.length
          ? `<p class="nk-parent-focus-label">Ανά είδος αποστολής:</p>` + kindEntries.map(({ kind, stat }) => {
              const highlight = ['two-step', 'subtraction', 'coins', 'missing-position'].includes(kind);
              const median = medianKindSeconds(stat);
              return `<div class="nk-parent-row${highlight ? ' nk-kind-highlight' : ''}">
                <span class="nk-parent-cat">${escapeHtml(KIND_LABELS[kind] ?? kind)}${kind === 'two-step' ? ' ⚠️' : ''}</span>
                <span class="nk-parent-nums">✅ ${stat.firstTry} με την πρώτη · 💡 ${stat.assisted} με βοήθεια${median !== null ? ` · ⏱️ ~${median} δευτ.` : ''}</span>
              </div>`;
            }).join('')
          : '<p class="nk-parent-focus-label">Ανά είδος αποστολής: θα εμφανιστεί μετά τις πρώτες αποστολές v3.</p>';
        const focusButtons = focusKeys
          .map(
            (focus) =>
              `<button type="button" class="nk-focus-btn${state.focus === focus ? ' active' : ''}" data-nk-focus="${focus}" data-profile-id="${entry.profile.id}" ${this.parentBusy ? 'disabled' : ''}>${FOCUS_LABELS[focus]}</button>`,
          )
          .join('');
        return `<section class="nk-parent-card">
          <h3>${escapeHtml(entry.profile.avatar)} ${escapeHtml(entry.profile.displayName)}</h3>
          <p class="nk-parent-summary">💎 ${state.completed.length} ολοκληρωμένα κολιέ · τρέχον ${state.current.marbles.length}/${NECKLACE_SIZE} μπίλιες · ${state.roundsPlayed} γύροι · ✨ ${stardustTotal(state)} αστερόσκονη</p>
          ${rows}
          ${kindRows}
          <p class="nk-parent-focus-label">Έμφαση αποστολών:</p>
          <div class="nk-focus-row">${focusButtons}</div>
        </section>`;
      })
      .join('');
    return `<div class="nk-stage nk-scroll">
      <h2 class="nk-title">👨‍👩‍👧 Πρόοδος</h2>
      <p class="nk-parent-note">Μόνο για γονείς. Η έμφαση αλλάζει τις αποστολές του επόμενου γύρου. Ο χρόνος ⏱️ είναι διάμεσος χρόνος απάντησης — το παιδί δεν βλέπει ποτέ χρονόμετρο.</p>
      ${cards}
      <div class="nk-celebrate-actions">
        <button type="button" class="nk-big-btn" data-nk-action="home">🏠 Αρχική</button>
      </div>
    </div>`;
  }
}
