import { fetchFamilyProfiles } from './auth';
import { CloudError, getSupabase } from './client';
import { normalizeCode, normalizeRank, safeAvatar, sanitizeDisplayName } from './helpers';
import type {
  DrawBattle,
  DrawBattleState,
  DrawPlayer,
  DrawReveal,
  DrawRoundInfo,
  DrawStrokeEvent,
  Profile,
} from './types';
import {
  normalizeDrawDifficulty,
  type DrawCategory,
  type DrawCombo,
  type DrawDifficulty,
} from '../draw/cards';

/**
 * «Σκίτσο-Μάντεψε» family battles: 2-4 players, everyone draws once.
 * The server stores the secret combo; get_draw_battle_state returns it
 * only to the drawer (or after the round). Live strokes go over a
 * Realtime Broadcast channel and are persisted in batches for
 * reconnect reconstruction.
 */

export const DRAW_ROUND_SECONDS = 90;

const DRAW_STATUSES = ['waiting', 'countdown', 'playing', 'finished', 'cancelled', 'expired'];
const DRAW_PLAYER_STATUSES = ['joined', 'ready', 'playing', 'finished', 'left'];
const CATEGORIES: DrawCategory[] = ['who', 'what', 'where'];

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function str(record: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.length > 0) return value;
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return '';
}

function num(record: Record<string, unknown>, ...keys: string[]): number {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) {
      return Number(value);
    }
  }
  return 0;
}

function nullableStr(record: Record<string, unknown>, ...keys: string[]): string | null {
  const value = str(record, ...keys);
  return value === '' ? null : value;
}

function cardIdList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (item): item is string =>
      typeof item === 'string' && /^(who|where|what)_\d{2}$/.test(item),
  );
}

function normalizeCombo(value: unknown): DrawCombo | null {
  const r = asRecord(value);
  const who = str(r, 'who');
  const where = str(r, 'where');
  const what = str(r, 'what');
  if (!who || !where || !what) return null;
  return { who, where, what };
}

function normalizePicks(
  value: unknown,
): Partial<Record<DrawCategory, string>> {
  const r = asRecord(value);
  const picks: Partial<Record<DrawCategory, string>> = {};
  for (const category of CATEGORIES) {
    const cardId = str(r, category);
    if (cardId) picks[category] = cardId;
  }
  return picks;
}

export function normalizeDrawBattle(value: unknown): DrawBattle {
  const r = asRecord(value);
  const status = str(r, 'status');
  return {
    id: str(r, 'id', 'battle_id', 'battleId'),
    difficulty: normalizeDrawDifficulty(r.difficulty),
    familyId: str(r, 'family_id', 'familyId'),
    code: normalizeCode(str(r, 'code')),
    status: (DRAW_STATUSES.includes(status) ? status : 'waiting') as DrawBattle['status'],
    roundsTotal: Math.max(0, Math.round(num(r, 'rounds_total', 'roundsTotal'))),
    currentRound: Math.min(
      4,
      Math.max(1, Math.round(num(r, 'current_round', 'currentRound')) || 1),
    ),
    createdBy: str(r, 'created_by', 'createdBy'),
    startsAt: nullableStr(r, 'starts_at', 'startsAt'),
    finishedAt: nullableStr(r, 'finished_at', 'finishedAt'),
    winnerProfileId: nullableStr(r, 'winner_profile_id', 'winnerProfileId'),
    expiresAt: nullableStr(r, 'expires_at', 'expiresAt'),
    createdAt: nullableStr(r, 'created_at', 'createdAt'),
  };
}

export function normalizeDrawPlayer(value: unknown): DrawPlayer {
  const r = asRecord(value);
  const status = str(r, 'status');
  const player: DrawPlayer = {
    battleId: str(r, 'battle_id', 'battleId'),
    profileId: str(r, 'profile_id', 'profileId'),
    slot: Math.round(num(r, 'slot')),
    isHost: r.is_host === true || r.isHost === true,
    ready: r.ready === true,
    status: (DRAW_PLAYER_STATUSES.includes(status)
      ? status
      : 'joined') as DrawPlayer['status'],
    score: Math.max(0, Math.round(num(r, 'score'))),
    rank: normalizeRank(r.rank),
  };
  const displayName = str(r, 'display_name', 'displayName');
  if (displayName) player.displayName = sanitizeDisplayName(displayName);
  if (typeof r.avatar === 'string' && r.avatar) player.avatar = safeAvatar(r.avatar);
  return player;
}

export function normalizeDrawRound(value: unknown): DrawRoundInfo | null {
  if (!value || typeof value !== 'object') return null;
  const r = asRecord(value);
  const optionsRecord = asRecord(r.options);
  return {
    round: Math.round(num(r, 'round')),
    drawerProfileId: str(r, 'drawer_profile_id', 'drawerProfileId'),
    status: str(r, 'status') === 'finished' ? 'finished' : 'playing',
    startsAt: nullableStr(r, 'starts_at', 'startsAt'),
    endsAt: nullableStr(r, 'ends_at', 'endsAt'),
    options: {
      who: cardIdList(optionsRecord.who),
      where: cardIdList(optionsRecord.where),
      what: cardIdList(optionsRecord.what),
    },
    combo: normalizeCombo(r.combo),
    myGuesses: normalizePicks(r.my_guesses ?? r.myGuesses),
  };
}

export function normalizeDrawReveal(value: unknown): DrawReveal | null {
  if (!value || typeof value !== 'object') return null;
  const r = asRecord(value);
  const combo = normalizeCombo(r.combo);
  if (!combo) return null;
  const guesses: DrawReveal['guesses'] = {};
  for (const [profileId, picks] of Object.entries(asRecord(r.guesses))) {
    guesses[profileId] = normalizePicks(picks);
  }
  return {
    round: Math.round(num(r, 'round')),
    drawerProfileId: str(r, 'drawer_profile_id', 'drawerProfileId'),
    combo,
    guesses,
  };
}

export function normalizeDrawState(value: unknown): DrawBattleState {
  const r = asRecord(value);
  return {
    battle: normalizeDrawBattle(r.battle ?? value),
    players: (Array.isArray(r.players) ? r.players : [])
      .map((row) => normalizeDrawPlayer(row))
      .sort((a, b) => a.slot - b.slot),
    round: normalizeDrawRound(r.round),
    reveal: normalizeDrawReveal(r.reveal),
  };
}

export function normalizeStrokeEvent(value: unknown): DrawStrokeEvent | null {
  const r = asRecord(value);
  if (r.t === 'undo') return { t: 'undo' };
  if (r.t === 'clear') return { t: 'clear' };
  if (r.t !== 'stroke') return null;
  const points: Array<[number, number]> = [];
  if (Array.isArray(r.points)) {
    for (const point of r.points) {
      if (
        Array.isArray(point) &&
        typeof point[0] === 'number' &&
        typeof point[1] === 'number'
      ) {
        points.push([
          Math.min(1000, Math.max(0, point[0])),
          Math.min(1000, Math.max(0, point[1])),
        ]);
      }
    }
  }
  if (points.length === 0) return null;
  return {
    t: 'stroke',
    id: str(r, 'id') || 'stroke',
    color:
      typeof r.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(r.color)
        ? r.color
        : '#222222',
    width: Math.min(60, Math.max(2, num(r, 'width') || 8)),
    points,
  };
}

/** Replay stroke events into the visible stroke list (undo/clear aware). */
export function replayStrokes(
  events: DrawStrokeEvent[],
): Array<Extract<DrawStrokeEvent, { t: 'stroke' }>> {
  const strokes: Array<Extract<DrawStrokeEvent, { t: 'stroke' }>> = [];
  for (const event of events) {
    if (event.t === 'stroke') strokes.push(event);
    else if (event.t === 'undo') strokes.pop();
    else strokes.length = 0;
  }
  return strokes;
}

async function rpcDrawState(
  fn: string,
  args: Record<string, unknown>,
): Promise<DrawBattleState> {
  const supabase = getSupabase();
  if (!supabase) {
    throw new CloudError('not_configured', 'Οι μάχες δεν είναι διαθέσιμες αυτή τη στιγμή.');
  }
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw error;
  const state = normalizeDrawState(data);
  if (!state.battle.id) {
    throw new CloudError('server_error', 'Κάτι πήγε στραβά με τη μάχη. Δοκίμασε ξανά.');
  }
  return state;
}

export function createDrawBattle(
  difficulty: DrawDifficulty = 'easy',
): Promise<DrawBattleState> {
  return rpcDrawState('create_draw_battle', { p_difficulty: difficulty });
}

export function joinDrawBattle(code: string): Promise<DrawBattleState> {
  return rpcDrawState('join_draw_battle', { p_code: normalizeCode(code) });
}

export function setDrawReady(
  battleId: string,
  ready: boolean,
): Promise<DrawBattleState> {
  return rpcDrawState('set_draw_ready', { p_battle_id: battleId, p_ready: ready });
}

export function fetchDrawBattleState(battleId: string): Promise<DrawBattleState> {
  return rpcDrawState('get_draw_battle_state', { p_battle_id: battleId });
}

export function submitDrawGuess(
  battleId: string,
  round: number,
  category: DrawCategory,
  cardId: string,
): Promise<DrawBattleState> {
  return rpcDrawState('submit_draw_guess', {
    p_battle_id: battleId,
    p_round: round,
    p_category: category,
    p_card_id: cardId,
  });
}

export function finishDrawRound(
  battleId: string,
  round: number,
): Promise<DrawBattleState> {
  return rpcDrawState('finish_draw_round', {
    p_battle_id: battleId,
    p_round: round,
  });
}

export function leaveDrawBattle(battleId: string): Promise<DrawBattleState> {
  return rpcDrawState('leave_draw_battle', { p_battle_id: battleId });
}

export function rematchDrawBattle(battleId: string): Promise<DrawBattleState> {
  return rpcDrawState('rematch_draw_battle', { p_battle_id: battleId });
}

export async function appendDrawStrokes(
  battleId: string,
  round: number,
  events: DrawStrokeEvent[],
): Promise<void> {
  const supabase = getSupabase();
  if (!supabase || events.length === 0) return;
  const { error } = await supabase.rpc('append_draw_strokes', {
    p_battle_id: battleId,
    p_round: round,
    p_events: events,
  });
  if (error) throw error;
}

export async function fetchDrawStrokes(
  battleId: string,
  round: number,
): Promise<DrawStrokeEvent[]> {
  const supabase = getSupabase();
  if (!supabase) return [];
  const { data, error } = await supabase.rpc('get_draw_strokes', {
    p_battle_id: battleId,
    p_round: round,
  });
  if (error) throw error;
  const events = asRecord(data).events;
  if (!Array.isArray(events)) return [];
  return events
    .map((event) => normalizeStrokeEvent(event))
    .filter((event): event is DrawStrokeEvent => event !== null);
}

/** Decorate players with profile names/avatars (cosmetic). */
export async function decorateDrawPlayers(state: DrawBattleState): Promise<void> {
  const familyId = state.battle.familyId;
  if (!familyId || state.players.every((player) => player.displayName)) return;
  try {
    const profiles = await fetchFamilyProfiles(familyId);
    const byId = new Map<string, Profile>(
      profiles.map((profile) => [profile.id, profile]),
    );
    for (const player of state.players) {
      const profile = byId.get(player.profileId);
      if (profile) {
        player.displayName = profile.displayName;
        player.avatar = profile.avatar;
      }
    }
  } catch {
    // Names are cosmetic; the battle itself must not fail over them.
  }
}

/** Live stroke segment broadcast payload (partial stroke while drawing). */
export interface DrawLiveSegment {
  round: number;
  id: string;
  color: string;
  width: number;
  points: Array<[number, number]>;
  done?: boolean;
}

export interface DrawChannel {
  sendSegment(segment: DrawLiveSegment): void;
  sendEvent(round: number, event: DrawStrokeEvent): void;
  sendRefresh(): void;
  close(): void;
}

/**
 * Broadcast channel per battle for live strokes + refresh pings, plus
 * postgres_changes on battles/players for lobby/score updates.
 * Note: this is a public Broadcast channel named by the unguessable
 * battle UUID; anyone who learns the UUID could listen in. That matches
 * the family trust model of the rest of the game (see README), and the
 * secret combo never travels on this channel.
 */
export function subscribeDrawBattle(
  battleId: string,
  handlers: {
    onSegment(segment: DrawLiveSegment): void;
    onEvent(round: number, event: DrawStrokeEvent): void;
    onRefresh(): void;
  },
): DrawChannel {
  const supabase = getSupabase();
  if (!supabase) {
    return {
      sendSegment: () => undefined,
      sendEvent: () => undefined,
      sendRefresh: () => undefined,
      close: () => undefined,
    };
  }
  const channel = supabase.channel(`draw-battle-${battleId}`, {
    config: { broadcast: { self: false } },
  });
  channel
    .on('broadcast', { event: 'segment' }, ({ payload }) => {
      const r = asRecord(payload);
      const stroke = normalizeStrokeEvent({
        t: 'stroke',
        id: r.id,
        color: r.color,
        width: r.width,
        points: r.points,
      });
      if (stroke && stroke.t === 'stroke') {
        handlers.onSegment({
          round: Math.round(num(r, 'round')),
          id: stroke.id,
          color: stroke.color,
          width: stroke.width,
          points: stroke.points,
          done: r.done === true,
        });
      }
    })
    .on('broadcast', { event: 'stroke-event' }, ({ payload }) => {
      const r = asRecord(payload);
      const event = normalizeStrokeEvent(r.event);
      if (event) handlers.onEvent(Math.round(num(r, 'round')), event);
    })
    .on('broadcast', { event: 'refresh' }, () => handlers.onRefresh())
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'draw_battles', filter: `id=eq.${battleId}` },
      () => handlers.onRefresh(),
    )
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'draw_players',
        filter: `battle_id=eq.${battleId}`,
      },
      () => handlers.onRefresh(),
    )
    .subscribe();
  const send = (event: string, payload: Record<string, unknown>) => {
    void channel.send({ type: 'broadcast', event, payload }).catch(() => undefined);
  };
  return {
    sendSegment: (segment) => send('segment', { ...segment }),
    sendEvent: (round, event) => send('stroke-event', { round, event }),
    sendRefresh: () => send('refresh', {}),
    close: () => {
      void supabase.removeChannel(channel);
    },
  };
}

export function drawShareUrl(baseUrl: string, code: string): string {
  try {
    const url = new URL(baseUrl);
    url.searchParams.set('draw', normalizeCode(code));
    return url.toString();
  } catch {
    const separator = baseUrl.includes('?') ? '&' : '?';
    return `${baseUrl}${separator}draw=${encodeURIComponent(normalizeCode(code))}`;
  }
}

// --- Pending / active draw battle remembered on this device ------------

const PENDING_DRAW_KEY = 'triades-pending-draw-code';
const ACTIVE_DRAW_KEY = 'triades-active-draw-battle';

function storageGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function storageSet(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Private mode etc.; the battle still works for this session.
  }
}

export function pendingDrawCode(): string {
  return normalizeCode(storageGet(PENDING_DRAW_KEY) ?? '');
}

export function setPendingDrawCode(code: string | null): void {
  const normalized = code ? normalizeCode(code) : '';
  storageSet(PENDING_DRAW_KEY, normalized || null);
}

export interface ActiveDrawRef {
  battleId: string;
  code: string;
  profileId: string;
}

export function activeDrawRef(): ActiveDrawRef | null {
  try {
    const raw = storageGet(ACTIVE_DRAW_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ActiveDrawRef>;
    if (!parsed.battleId || !parsed.profileId) return null;
    return {
      battleId: parsed.battleId,
      code: normalizeCode(parsed.code ?? ''),
      profileId: parsed.profileId,
    };
  } catch {
    return null;
  }
}

export function setActiveDrawRef(ref: ActiveDrawRef | null): void {
  storageSet(ACTIVE_DRAW_KEY, ref ? JSON.stringify(ref) : null);
}
