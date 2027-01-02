import { THEMES, type ThemeId } from '../themes';
import { escapeHtml } from '../cloud/helpers';
import { atlasMap, tileArtPath } from './tileArt';
import type { GameId } from '../gameHome';

const ACTIVITY_ART = atlasMap('activity', '🎲 🦁 🌍 ⚽ 🔬 🏛️ 🎬 🗼 🎭 🗄️ 🚂 🔭 🏖️ 🏫 🏝️ 🎪 🌋 🛒 🎡 🏜️ 🏟️ 🛝 🚜 🏊‍♂️');
const DRAW_ART = atlasMap('draw-extra', '🐘 🦒 🐵 🦖 🐳 🦈 🐴 🐷 🦔 🐨 🤖 🐱 🐶 🐦 🐮 🐔 🐻 🐭 🐍 🎸 🚴 ☂️ 🎂 📸');

function artMarkup(path: string, emoji: string): string {
  return `<span class="art-emblem"><span class="art-emoji">${escapeHtml(emoji)}</span><img class="art-picture" src="${path}" alt="" draggable="false" loading="eager" decoding="async"></span>`;
}

export function gameCoverHtml(id: GameId, emoji: string): string {
  return artMarkup(`triades-art/cover-${id}.webp`, emoji);
}

export function themeIconHtml(theme: ThemeId, emoji: string): string {
  const path = tileArtPath(theme, 'illustrated', theme === 'forest' ? '🍃' : emoji);
  return path ? artMarkup(path, emoji) : escapeHtml(emoji);
}

export function symbolArtHtml(emoji: string): string {
  const name = Object.hasOwn(ACTIVITY_ART, emoji) ? ACTIVITY_ART[emoji]
    : Object.hasOwn(DRAW_ART, emoji) ? DRAW_ART[emoji] : undefined;
  const path = name ? `triades-art/${name}.webp` :
    THEMES.map(theme => tileArtPath(theme.id, 'illustrated', emoji)).find(Boolean);
  return path ? artMarkup(path, emoji) : escapeHtml(emoji);
}

/** A missing asset must never remove the original label or visual clue. */
export function installArtFallback(): void {
  document.addEventListener('error', event => {
    const target = event.target;
    if (target instanceof HTMLImageElement && target.classList.contains('art-picture')) {
      target.parentElement?.classList.add('art-failed');
    }
  }, true);
}
