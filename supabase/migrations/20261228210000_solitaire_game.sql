-- «🃏 Πασιέντζα» (Klondike solitaire): family battle for 2-4 players.
--
-- Eighth game. Builds on the previous migrations; reuses
-- require_current_profile(), generate_battle_code(),
-- generate_battle_seed(), set_updated_at() and current_family_id().
-- Structure mirrors «🧱 Μπλοκάκια» (20261227110000_blocks_game.sql).
--
-- Game model:
--   * Host picks the difficulty (kids/family/hard). One server seed
--     for everyone: the deal is a deterministic function of
--     (seed, difficulty) on the client, so all players play the
--     identical deal.
--   * The seed is secret until the countdown starts: it lives in
--     solitaire_secrets (RLS on, no client policies, no client
--     grants) and only appears in RPC state payloads from countdown
--     on (countdown/playing/finished). A fresh seed is generated
--     every time a countdown starts, so un-readying after seeing a
--     countdown never leaks the next deal.
--   * Score/foundation_count/moves are client-reported within the
--     family trust model, like the other battles. foundation_count
--     is the number of cards on the foundations (0..52); won means
--     the player completed the deal (foundation_count 52).
--   * Battle end: when a player finishes with p_won = true the
--     battle finalizes immediately for everyone — the others keep
--     their last reported foundation_count/score/moves and are
--     marked finished (not left). Otherwise it finalizes when every
--     player is finished/left.
--   * Ranking: players who left rank after everyone else. Among
--     non-left, won players first by finished_at ascending, then
--     foundation_count desc, score desc; moves asc breaks the
--     remaining order (winner pick / display). Ties share a rank
--     when neither won and foundation_count + score are equal
--     (moves does not split a shared rank), and likewise for two
--     winners with the same finished_at. Among left players the
--     same foundation/score keys apply. winner_profile_id is a
--     rank-1 profile (best moves, then earliest slot, among ties);
--     it stays null only when every player left.
--   * Lazy expiry: a started battle past expires_at with any
--     resolved player or reported progress is finalized with the
--     current ranking instead of expiring; anything else expires.
--   * Mutual exclusion across all eight games: one core assert
--     (assert_not_in_any_active_battle) checks every game, and every
--     per-game assert name is redefined as a wrapper around it, so
--     creating/joining any game fails while the caller has an
--     active battle in any other game. Existing RPC signatures are
--     untouched. expire_stale_battles_all_games() also expires stale
--     solitaire battles.
--   * get_open_family_battles() gains solitaire lobby battles
--     (game = 'solitaire', difficulty set, detail null — like
--     blocks/draw). game_scores / submit_game_score /
--     get_game_leaderboard accept game = 'solitaire' with
--     difficulties kids/family/hard; existing rows are preserved.
--
-- Security model mirrors the other battles: RLS restricts reads to
-- the caller's family, clients get select only on battles/players,
-- nothing on secrets, and every write goes through the
-- security-definer RPCs (authenticated only, own profile/family
-- checks inside each one).
--
-- RPC contract: every battle RPC returns the uniform payload
--   { "battle": {...}, "players": [...] }
-- battle: id, family_id, code, difficulty, seed (null until
--   countdown/playing/finished), status, created_by, starts_at,
--   finished_at, winner_profile_id, expires_at, created_at
--   (plus rematch_of, updated_at).
-- players (slot order): battle_id, profile_id, slot, is_host,
--   ready, status, score, foundation_count, moves, won, elapsed_ms,
--   finished_at, rank, display_name, avatar.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table if not exists public.solitaire_battles (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families (id) on delete cascade,
  code text not null check (code ~ '^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$'),
  difficulty text not null default 'family'
    check (difficulty in ('kids', 'family', 'hard')),
  status text not null default 'waiting' check (status in (
    'waiting', 'countdown', 'playing',
    'finished', 'cancelled', 'expired'
  )),
  created_by uuid not null references public.profiles (id) on delete cascade,
  starts_at timestamptz,
  finished_at timestamptz,
  winner_profile_id uuid references public.profiles (id) on delete set null,
  rematch_of uuid references public.solitaire_battles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '30 minutes')
);

create unique index if not exists solitaire_battles_code_active_unique
  on public.solitaire_battles (code)
  where status in ('waiting', 'countdown', 'playing');

create unique index if not exists solitaire_battles_rematch_active_unique
  on public.solitaire_battles (rematch_of)
  where rematch_of is not null
    and status in ('waiting', 'countdown', 'playing');

-- Server-secret seed; never readable by clients (see grants below).
create table if not exists public.solitaire_secrets (
  battle_id uuid primary key
    references public.solitaire_battles (id) on delete cascade,
  family_id uuid not null references public.families (id) on delete cascade,
  -- Non-negative 31-bit seed so the client can use it directly.
  seed bigint not null check (seed between 0 and 2147483647),
  created_at timestamptz not null default now()
);

create table if not exists public.solitaire_players (
  battle_id uuid not null references public.solitaire_battles (id) on delete cascade,
  profile_id uuid not null references public.profiles (id) on delete cascade,
  family_id uuid not null references public.families (id) on delete cascade,
  slot smallint not null check (slot between 1 and 4),
  is_host boolean not null default false,
  ready boolean not null default false,
  status text not null default 'joined' check (status in (
    'joined', 'ready', 'playing', 'finished', 'left'
  )),
  -- Klondike scoring may go negative (time/undo penalties), so the
  -- score is a plain bounded integer rather than >= 0 like blocks.
  score integer not null default 0 check (score between -1000000 and 1000000),
  foundation_count integer not null default 0
    check (foundation_count between 0 and 52),
  moves integer not null default 0 check (moves >= 0),
  won boolean not null default false,
  elapsed_ms bigint check (elapsed_ms is null or elapsed_ms >= 0),
  finished_at timestamptz,
  rank smallint check (rank is null or rank between 1 and 4),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (battle_id, profile_id),
  unique (battle_id, slot)
);

create unique index if not exists solitaire_players_one_host_unique
  on public.solitaire_players (battle_id)
  where is_host;

create index if not exists solitaire_battles_family_status_idx
  on public.solitaire_battles (family_id, status, created_at desc);
create index if not exists solitaire_players_profile_idx
  on public.solitaire_players (profile_id);

-- ---------------------------------------------------------------------------
-- Triggers: timestamps and family consistency
-- ---------------------------------------------------------------------------

create or replace function public.derive_family_from_solitaire_battle()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_battle_family_id uuid;
  v_profile_family_id uuid;
begin
  select sb.family_id into v_battle_family_id
  from public.solitaire_battles sb
  where sb.id = new.battle_id;
  select p.family_id into v_profile_family_id
  from public.profiles p
  where p.id = new.profile_id;
  if v_battle_family_id is null or v_profile_family_id is null
     or v_battle_family_id is distinct from v_profile_family_id then
    raise exception using
      message = 'Ο παίκτης δεν ανήκει στην οικογένεια της μάχης.',
      errcode = '42501', hint = 'family_mismatch';
  end if;
  if new.family_id is not null
     and new.family_id is distinct from v_battle_family_id then
    raise exception using
      message = 'Η οικογένεια δεν ταιριάζει με τη μάχη.',
      errcode = '42501', hint = 'family_mismatch';
  end if;
  new.family_id := v_battle_family_id;
  return new;
end;
$$;

drop trigger if exists solitaire_battles_set_updated_at on public.solitaire_battles;
create trigger solitaire_battles_set_updated_at
  before update on public.solitaire_battles
  for each row execute function public.set_updated_at();

drop trigger if exists solitaire_players_derive_family on public.solitaire_players;
create trigger solitaire_players_derive_family
  before insert or update on public.solitaire_players
  for each row execute function public.derive_family_from_solitaire_battle();

drop trigger if exists solitaire_players_set_updated_at on public.solitaire_players;
create trigger solitaire_players_set_updated_at
  before update on public.solitaire_players
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Internal helpers (not granted to clients)
-- ---------------------------------------------------------------------------

-- Uniform battle payload: { "battle": {...}, "players": [...] }.
-- The seed is merged in only once the countdown has started.
create or replace function public.solitaire_battle_state_json(p_battle_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'battle', jsonb_build_object(
      'id', sb.id,
      'family_id', sb.family_id,
      'code', sb.code,
      'difficulty', sb.difficulty,
      'seed', case
        when sb.status in ('countdown', 'playing', 'finished')
          then (select ss.seed from public.solitaire_secrets ss
                where ss.battle_id = sb.id)
        else null
      end,
      'status', sb.status,
      'created_by', sb.created_by,
      'starts_at', sb.starts_at,
      'finished_at', sb.finished_at,
      'winner_profile_id', sb.winner_profile_id,
      'rematch_of', sb.rematch_of,
      'expires_at', sb.expires_at,
      'created_at', sb.created_at,
      'updated_at', sb.updated_at
    ),
    'players', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'battle_id', sp.battle_id,
          'profile_id', sp.profile_id,
          'slot', sp.slot,
          'is_host', sp.is_host,
          'ready', sp.ready,
          'status', sp.status,
          'score', sp.score,
          'foundation_count', sp.foundation_count,
          'moves', sp.moves,
          'won', sp.won,
          'elapsed_ms', sp.elapsed_ms,
          'finished_at', sp.finished_at,
          'rank', sp.rank,
          'display_name', pr.display_name,
          'avatar', pr.avatar
        ) order by sp.slot)
      from public.solitaire_players sp
      join public.profiles pr on pr.id = sp.profile_id
      where sp.battle_id = sb.id
    ), '[]'::jsonb)
  )
  from public.solitaire_battles sb
  where sb.id = p_battle_id
$$;

-- Finalizes when every participant is finished/left, immediately
-- when someone won (p_someone_won: unresolved players are marked
-- finished with their last reported progress, NOT left, so they
-- still rank by foundation/score), or with p_force on expiry
-- (unresolved players become left, like blocks).
-- Ranking: left last; then won by finished_at asc; then
-- foundation_count desc, score desc. rank() shares a rank on equal
-- keys, so equal foundation+score (neither won) ties even when
-- moves differ; moves asc only picks winner_profile_id among
-- rank-1 ties. Callers hold the battle row lock.
create or replace function public.finalize_solitaire_battle_if_resolved(
  p_battle_id uuid,
  p_force boolean default false,
  p_someone_won boolean default false
)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_battle public.solitaire_battles;
  v_found boolean;
  v_unresolved integer;
  v_winner uuid;
begin
  select sb.* into v_battle
  from public.solitaire_battles sb
  where sb.id = p_battle_id
  for update;
  v_found := found;
  if not v_found then
    return false;
  end if;
  if v_battle.status = 'finished' and not p_force and not p_someone_won then
    return true;
  end if;
  if v_battle.status not in ('countdown', 'playing', 'finished') then
    return false;
  end if;

  perform 1
  from public.solitaire_players sp
  where sp.battle_id = v_battle.id
  order by sp.slot
  for update;

  select count(*) into v_unresolved
  from public.solitaire_players sp
  where sp.battle_id = v_battle.id
    and sp.status in ('joined', 'ready', 'playing');

  if v_unresolved > 0 and not p_force and not p_someone_won then
    return false;
  end if;

  if v_unresolved > 0 then
    update public.solitaire_players sp
    set status = case when p_someone_won then 'finished' else 'left' end,
        ready = false,
        elapsed_ms = coalesce(sp.elapsed_ms, greatest(0,
          floor(extract(epoch from (now() - v_battle.starts_at)) * 1000)::bigint)),
        finished_at = coalesce(sp.finished_at, now())
    where sp.battle_id = v_battle.id
      and sp.status in ('joined', 'ready', 'playing');
  end if;

  with ranked as (
    select
      sp.profile_id,
      rank() over (
        order by
          case when sp.status = 'left' then 1 else 0 end,
          case when sp.won then 0 else 1 end,
          case when sp.won then sp.finished_at end asc nulls last,
          sp.foundation_count desc,
          sp.score desc
      )::smallint as computed_rank
    from public.solitaire_players sp
    where sp.battle_id = v_battle.id
  )
  update public.solitaire_players sp
  set rank = ranked.computed_rank
  from ranked
  where sp.battle_id = v_battle.id
    and sp.profile_id = ranked.profile_id;

  -- A rank-1 profile wins (ties included); moves asc, then slot,
  -- picks one deterministically. Null only if everyone left.
  select sp.profile_id into v_winner
  from public.solitaire_players sp
  where sp.battle_id = v_battle.id
    and sp.status <> 'left'
    and sp.rank = 1
  order by sp.won desc,
           case when sp.won then sp.finished_at end asc nulls last,
           sp.foundation_count desc, sp.score desc,
           sp.moves asc, sp.slot asc
  limit 1;

  update public.solitaire_battles sb
  set status = 'finished',
      winner_profile_id = v_winner,
      finished_at = coalesce(sb.finished_at, now())
  where sb.id = v_battle.id;

  return true;
end;
$$;

-- Locks the battle row and lazily expires/finalizes past its deadline.
create or replace function public.lock_solitaire_battle(p_battle_id uuid)
returns public.solitaire_battles
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_battle public.solitaire_battles;
  v_found boolean;
  v_has_progress boolean;
begin
  select sb.* into v_battle
  from public.solitaire_battles sb
  where sb.id = p_battle_id
  for update;
  v_found := found;
  if not v_found then
    return null;
  end if;
  if v_battle.status in ('waiting', 'countdown', 'playing')
     and v_battle.expires_at <= now() then
    select exists (
      select 1 from public.solitaire_players sp
      where sp.battle_id = v_battle.id
        and (sp.status in ('finished', 'left')
             or sp.moves > 0 or sp.foundation_count > 0)
    ) into v_has_progress;
    if v_battle.status in ('countdown', 'playing')
       and v_battle.starts_at is not null
       and v_battle.starts_at <= now()
       and v_has_progress then
      perform public.finalize_solitaire_battle_if_resolved(
        v_battle.id, true, false);
    else
      update public.solitaire_battles sb
      set status = 'expired'
      where sb.id = v_battle.id;
      update public.solitaire_players sp
      set ready = false
      where sp.battle_id = v_battle.id;
    end if;
    select sb.* into v_battle
    from public.solitaire_battles sb
    where sb.id = p_battle_id;
  end if;
  return v_battle;
end;
$$;

create or replace function public.expire_stale_solitaire_battles_for_profile(
  p_profile_id uuid
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_battle_id uuid;
begin
  for v_battle_id in
    select sb.id
    from public.solitaire_battles sb
    where sb.status in ('waiting', 'countdown', 'playing')
      and sb.expires_at <= now()
      and exists (
        select 1
        from public.solitaire_players sp
        where sp.battle_id = sb.id and sp.profile_id = p_profile_id
      )
    order by sb.id
  loop
    perform public.lock_solitaire_battle(v_battle_id);
  end loop;
end;
$$;

-- Expire this profile's stale battles in every game, so the mutual
-- exclusion asserts below only see genuinely active battles.
-- Redefined from the blocks migration to add solitaire; every
-- game's create/join/rematch path calls this, so all paths pick
-- the new game up without signature changes.
create or replace function public.expire_stale_battles_all_games(
  p_profile_id uuid
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform public.expire_stale_battles_for_profile(p_profile_id);
  perform public.expire_stale_spot_battles_for_profile(p_profile_id);
  perform public.expire_stale_draw_battles_for_profile(p_profile_id);
  perform public.expire_stale_arrows_battles_for_profile(p_profile_id);
  perform public.expire_stale_quiz_battles_for_profile(p_profile_id);
  perform public.expire_stale_lingo_battles_for_profile(p_profile_id);
  perform public.expire_stale_blocks_battles_for_profile(p_profile_id);
  perform public.expire_stale_solitaire_battles_for_profile(p_profile_id);
end;
$$;

-- Starts the countdown with a FRESH secret seed (see header). Callers
-- hold the battle row lock and have verified everyone is ready.
create or replace function public.start_solitaire_countdown(p_battle_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  update public.solitaire_secrets ss
  set seed = public.generate_battle_seed()
  where ss.battle_id = p_battle_id;
  update public.solitaire_players sp
  set status = 'ready'
  where sp.battle_id = p_battle_id and sp.status <> 'left';
  update public.solitaire_battles sb
  set status = 'countdown',
      starts_at = now() + interval '5 seconds',
      expires_at = now() + interval '30 minutes'
  where sb.id = p_battle_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Mutual exclusion across all eight games. One core assert checks
-- every game; every per-game assert name (existing ones keep their
-- exact signatures, so no caller changes) is a wrapper around it.
-- Stale battles never block (expires_at > now()).
-- ---------------------------------------------------------------------------

create or replace function public.assert_not_in_any_active_battle(
  p_profile_id uuid,
  p_except_battle_id uuid default null
)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1
    from public.battle_players p
    join public.battles b on b.id = p.battle_id
    where p.profile_id = p_profile_id
      and p.status <> 'left'
      and b.status in ('waiting', 'ready', 'countdown', 'playing')
      and b.expires_at > now()
      and b.id is distinct from p_except_battle_id
  ) then
    raise exception using
      message = 'Είσαι ήδη σε μια ενεργή μάχη. Βγες από αυτήν πρώτα.',
      errcode = 'P0001', hint = 'already_in_battle';
  end if;
  if exists (
    select 1
    from public.spot_players p
    join public.spot_battles b on b.id = p.battle_id
    where p.profile_id = p_profile_id
      and p.status <> 'left'
      and b.status in ('waiting', 'countdown', 'playing')
      and b.expires_at > now()
      and b.id is distinct from p_except_battle_id
  ) then
    raise exception using
      message = 'Είσαι ήδη σε μια ενεργή μάχη. Βγες από αυτήν πρώτα.',
      errcode = 'P0001', hint = 'already_in_battle';
  end if;
  if exists (
    select 1
    from public.draw_players p
    join public.draw_battles b on b.id = p.battle_id
    where p.profile_id = p_profile_id
      and p.status <> 'left'
      and b.status in ('waiting', 'countdown', 'playing')
      and b.expires_at > now()
      and b.id is distinct from p_except_battle_id
  ) then
    raise exception using
      message = 'Είσαι ήδη σε μια ενεργή μάχη. Βγες από αυτήν πρώτα.',
      errcode = 'P0001', hint = 'already_in_battle';
  end if;
  if exists (
    select 1
    from public.arrows_players p
    join public.arrows_battles b on b.id = p.battle_id
    where p.profile_id = p_profile_id
      and p.status <> 'left'
      and b.status in ('waiting', 'countdown', 'playing')
      and b.expires_at > now()
      and b.id is distinct from p_except_battle_id
  ) then
    raise exception using
      message = 'Είσαι ήδη σε μια ενεργή μάχη. Βγες από αυτήν πρώτα.',
      errcode = 'P0001', hint = 'already_in_battle';
  end if;
  if exists (
    select 1
    from public.quiz_players p
    join public.quiz_battles b on b.id = p.battle_id
    where p.profile_id = p_profile_id
      and p.status <> 'left'
      and b.status in ('waiting', 'countdown', 'playing')
      and b.expires_at > now()
      and b.id is distinct from p_except_battle_id
  ) then
    raise exception using
      message = 'Είσαι ήδη σε μια ενεργή μάχη. Βγες από αυτήν πρώτα.',
      errcode = 'P0001', hint = 'already_in_battle';
  end if;
  if exists (
    select 1
    from public.lingo_players p
    join public.lingo_battles b on b.id = p.battle_id
    where p.profile_id = p_profile_id
      and p.status <> 'left'
      and b.status in ('waiting', 'countdown', 'playing')
      and b.expires_at > now()
      and b.id is distinct from p_except_battle_id
  ) then
    raise exception using
      message = 'Είσαι ήδη σε μια ενεργή μάχη. Βγες από αυτήν πρώτα.',
      errcode = 'P0001', hint = 'already_in_battle';
  end if;
  if exists (
    select 1
    from public.blocks_players p
    join public.blocks_battles b on b.id = p.battle_id
    where p.profile_id = p_profile_id
      and p.status <> 'left'
      and b.status in ('waiting', 'countdown', 'playing')
      and b.expires_at > now()
      and b.id is distinct from p_except_battle_id
  ) then
    raise exception using
      message = 'Είσαι ήδη σε μια ενεργή μάχη. Βγες από αυτήν πρώτα.',
      errcode = 'P0001', hint = 'already_in_battle';
  end if;
  if exists (
    select 1
    from public.solitaire_players p
    join public.solitaire_battles b on b.id = p.battle_id
    where p.profile_id = p_profile_id
      and p.status <> 'left'
      and b.status in ('waiting', 'countdown', 'playing')
      and b.expires_at > now()
      and b.id is distinct from p_except_battle_id
  ) then
    raise exception using
      message = 'Είσαι ήδη σε μια ενεργή μάχη. Βγες από αυτήν πρώτα.',
      errcode = 'P0001', hint = 'already_in_battle';
  end if;
end;
$$;

create or replace function public.assert_not_in_active_battle(
  p_profile_id uuid,
  p_except_battle_id uuid default null
)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.assert_not_in_any_active_battle(
    p_profile_id, p_except_battle_id);
end;
$$;

create or replace function public.assert_not_in_active_battle_battle(
  p_profile_id uuid,
  p_except_battle_id uuid default null
)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.assert_not_in_any_active_battle(
    p_profile_id, p_except_battle_id);
end;
$$;

create or replace function public.assert_not_in_active_spot_battle(
  p_profile_id uuid,
  p_except_battle_id uuid default null
)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.assert_not_in_any_active_battle(
    p_profile_id, p_except_battle_id);
end;
$$;

create or replace function public.assert_not_in_active_draw_battle(
  p_profile_id uuid,
  p_except_battle_id uuid default null
)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.assert_not_in_any_active_battle(
    p_profile_id, p_except_battle_id);
end;
$$;

create or replace function public.assert_not_in_active_arrows_battle(
  p_profile_id uuid,
  p_except_battle_id uuid default null
)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.assert_not_in_any_active_battle(
    p_profile_id, p_except_battle_id);
end;
$$;

create or replace function public.assert_not_in_active_quiz_battle(
  p_profile_id uuid,
  p_except_battle_id uuid default null
)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.assert_not_in_any_active_battle(
    p_profile_id, p_except_battle_id);
end;
$$;

create or replace function public.assert_not_in_active_lingo_battle(
  p_profile_id uuid,
  p_except_battle_id uuid default null
)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.assert_not_in_any_active_battle(
    p_profile_id, p_except_battle_id);
end;
$$;

create or replace function public.assert_not_in_active_blocks_battle(
  p_profile_id uuid,
  p_except_battle_id uuid default null
)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.assert_not_in_any_active_battle(
    p_profile_id, p_except_battle_id);
end;
$$;

create or replace function public.assert_not_in_active_solitaire_battle(
  p_profile_id uuid,
  p_except_battle_id uuid default null
)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.assert_not_in_any_active_battle(
    p_profile_id, p_except_battle_id);
end;
$$;


-- ---------------------------------------------------------------------------
-- RPCs (granted to authenticated; each checks profile/family itself)
-- ---------------------------------------------------------------------------

create or replace function public.create_solitaire_battle(
  p_difficulty text default 'family'
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
  v_battle public.solitaire_battles;
  v_attempt integer;
  v_constraint text;
begin
  if p_difficulty is null
     or p_difficulty not in ('kids', 'family', 'hard') then
    raise exception using
      message = 'Διάλεξε επίπεδο δυσκολίας.',
      errcode = '22023', hint = 'invalid_difficulty';
  end if;

  perform public.expire_stale_battles_all_games(v_profile.id);
  perform public.assert_not_in_active_solitaire_battle(v_profile.id);

  for v_attempt in 1 .. 10 loop
    begin
      insert into public.solitaire_battles (
        family_id, code, difficulty, created_by)
      values (
        v_profile.family_id,
        public.generate_battle_code(),
        p_difficulty,
        v_profile.id
      )
      returning * into v_battle;
      exit;
    exception when unique_violation then
      get stacked diagnostics v_constraint = constraint_name;
      if v_constraint <> 'solitaire_battles_code_active_unique'
         or v_attempt = 10 then
        raise;
      end if;
    end;
  end loop;

  insert into public.solitaire_secrets (battle_id, family_id, seed)
  values (v_battle.id, v_profile.family_id, public.generate_battle_seed());

  insert into public.solitaire_players (
    battle_id, profile_id, family_id, slot, is_host)
  values (v_battle.id, v_profile.id, v_profile.family_id, 1, true);

  return public.solitaire_battle_state_json(v_battle.id);
end;
$$;

create or replace function public.join_solitaire_battle(p_code text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
  v_code text := upper(regexp_replace(coalesce(p_code, ''), '[\s-]', '', 'g'));
  v_battle public.solitaire_battles;
  v_battle_id uuid;
  v_me public.solitaire_players;
  v_found boolean;
  v_active_players integer;
  v_slot smallint;
begin
  if v_code !~ '^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$' then
    raise exception using
      message = 'Μη έγκυρος κωδικός μάχης.',
      errcode = '22023', hint = 'invalid_battle_code';
  end if;

  select sb.id into v_battle_id
  from public.solitaire_battles sb
  where sb.code = v_code
    and sb.family_id = v_profile.family_id
    and sb.status in ('waiting', 'countdown', 'playing')
  order by sb.created_at desc
  limit 1;
  if v_battle_id is null then
    raise exception using
      message = 'Δεν βρέθηκε ενεργή μάχη με αυτόν τον κωδικό.',
      errcode = 'P0002', hint = 'battle_not_found';
  end if;

  v_battle := public.lock_solitaire_battle(v_battle_id);

  perform public.expire_stale_battles_all_games(v_profile.id);
  perform public.assert_not_in_active_solitaire_battle(v_profile.id, v_battle.id);

  perform 1
  from public.solitaire_players sp
  where sp.battle_id = v_battle.id
  order by sp.slot
  for update;

  select sp.* into v_me
  from public.solitaire_players sp
  where sp.battle_id = v_battle.id and sp.profile_id = v_profile.id;
  v_found := found;

  if v_found and v_me.status <> 'left' then
    return public.solitaire_battle_state_json(v_battle.id);
  end if;

  if v_battle.status <> 'waiting' then
    raise exception using
      message = 'Η μάχη δεν δέχεται πλέον παίκτες.',
      errcode = 'P0001', hint = 'battle_not_joinable';
  end if;

  select count(*) into v_active_players
  from public.solitaire_players sp
  where sp.battle_id = v_battle.id and sp.status <> 'left';
  if v_active_players >= 4 then
    raise exception using
      message = 'Η μάχη έχει ήδη τέσσερις παίκτες.',
      errcode = 'P0001', hint = 'battle_full';
  end if;

  if v_found then
    update public.solitaire_players sp
    set status = 'joined', ready = false, is_host = false, rank = null,
        score = 0, foundation_count = 0, moves = 0, won = false,
        elapsed_ms = null, finished_at = null
    where sp.battle_id = v_battle.id and sp.profile_id = v_profile.id;
  else
    delete from public.solitaire_players sp
    where sp.battle_id = v_battle.id and sp.status = 'left';

    select min(candidate.slot)::smallint into v_slot
    from generate_series(1, 4) as candidate(slot)
    where not exists (
      select 1 from public.solitaire_players sp
      where sp.battle_id = v_battle.id and sp.slot = candidate.slot
    );
    if v_slot is null then
      raise exception using
        message = 'Η μάχη έχει ήδη τέσσερις παίκτες.',
        errcode = 'P0001', hint = 'battle_full';
    end if;

    insert into public.solitaire_players (
      battle_id, profile_id, family_id, slot, is_host)
    values (
      v_battle.id, v_profile.id, v_profile.family_id, v_slot, false);
  end if;

  update public.solitaire_battles sb
  set expires_at = now() + interval '30 minutes'
  where sb.id = v_battle.id;

  return public.solitaire_battle_state_json(v_battle.id);
end;
$$;

-- Countdown starts when at least two players joined and all are ready.
create or replace function public.set_solitaire_ready(
  p_battle_id uuid,
  p_ready boolean
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
  v_battle public.solitaire_battles;
  v_players integer;
  v_ready_players integer;
begin
  v_battle := public.lock_solitaire_battle(p_battle_id);
  if v_battle.id is null or v_battle.family_id <> v_profile.family_id then
    raise exception using
      message = 'Δεν βρέθηκε η μάχη.',
      errcode = 'P0002', hint = 'battle_not_found';
  end if;
  if p_ready is null then
    raise exception using
      message = 'Μη έγκυρη ετοιμότητα.',
      errcode = '22023', hint = 'invalid_ready';
  end if;
  if v_battle.status not in ('waiting', 'countdown') then
    raise exception using
      message = 'Η μάχη έχει ήδη ξεκινήσει ή τελειώσει.',
      errcode = 'P0001', hint = 'battle_not_readyable';
  end if;
  if v_battle.status = 'countdown' and now() >= v_battle.starts_at then
    raise exception using
      message = 'Η μάχη έχει ήδη ξεκινήσει.',
      errcode = 'P0001', hint = 'battle_already_started';
  end if;
  if not exists (
    select 1 from public.solitaire_players sp
    where sp.battle_id = v_battle.id
      and sp.profile_id = v_profile.id
      and sp.status in ('joined', 'ready')
  ) then
    raise exception using
      message = 'Δεν συμμετέχεις σε αυτή τη μάχη.',
      errcode = '42501', hint = 'not_a_player';
  end if;

  perform 1
  from public.solitaire_players sp
  where sp.battle_id = v_battle.id
  order by sp.slot
  for update;

  update public.solitaire_players sp
  set ready = p_ready,
      status = case when p_ready then 'ready' else 'joined' end
  where sp.battle_id = v_battle.id and sp.profile_id = v_profile.id;

  select count(*), count(*) filter (where sp.ready)
  into v_players, v_ready_players
  from public.solitaire_players sp
  where sp.battle_id = v_battle.id and sp.status <> 'left';

  if v_players >= 2 and v_ready_players = v_players then
    perform public.start_solitaire_countdown(v_battle.id);
  else
    update public.solitaire_battles sb
    set status = 'waiting', starts_at = null,
        expires_at = now() + interval '30 minutes'
    where sb.id = v_battle.id;
  end if;

  return public.solitaire_battle_state_json(v_battle.id);
end;
$$;

-- State for polling/realtime refresh. Participant-only, so the seed
-- (revealed from countdown) never reaches non-players.
create or replace function public.get_solitaire_battle_state(p_battle_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
  v_battle public.solitaire_battles;
begin
  v_battle := public.lock_solitaire_battle(p_battle_id);
  if v_battle.id is null or v_battle.family_id <> v_profile.family_id then
    raise exception using
      message = 'Δεν βρέθηκε η μάχη.',
      errcode = 'P0002', hint = 'battle_not_found';
  end if;
  if not exists (
    select 1 from public.solitaire_players sp
    where sp.battle_id = v_battle.id and sp.profile_id = v_profile.id
  ) then
    raise exception using
      message = 'Δεν συμμετέχεις σε αυτή τη μάχη.',
      errcode = '42501', hint = 'not_a_player';
  end if;
  return public.solitaire_battle_state_json(v_battle.id);
end;
$$;

-- Shared validation for progress/finish. Flips an elapsed countdown to
-- 'playing' so the first report after the countdown starts the race.
create or replace function public.lock_solitaire_player(
  p_battle_id uuid,
  p_profile_id uuid,
  p_family_id uuid
)
returns public.solitaire_players
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_battle public.solitaire_battles;
  v_me public.solitaire_players;
  v_found boolean;
begin
  v_battle := public.lock_solitaire_battle(p_battle_id);
  if v_battle.id is null or v_battle.family_id <> p_family_id then
    raise exception using
      message = 'Δεν βρέθηκε η μάχη.',
      errcode = 'P0002', hint = 'battle_not_found';
  end if;

  if v_battle.status = 'countdown' and now() >= v_battle.starts_at then
    update public.solitaire_players sp
    set status = 'playing'
    where sp.battle_id = v_battle.id and sp.status = 'ready';
    update public.solitaire_battles sb
    set status = 'playing'
    where sb.id = v_battle.id;
  end if;

  perform 1
  from public.solitaire_players sp
  where sp.battle_id = v_battle.id
  order by sp.slot
  for update;

  select sp.* into v_me
  from public.solitaire_players sp
  where sp.battle_id = v_battle.id and sp.profile_id = p_profile_id;
  v_found := found;
  if not v_found or v_me.status = 'left' then
    raise exception using
      message = 'Δεν συμμετέχεις σε αυτή τη μάχη.',
      errcode = '42501', hint = 'not_a_player';
  end if;
  return v_me;
end;
$$;

-- Live progress. Score and foundation_count are stored exactly as
-- reported (both can legitimately go down: undo / time penalties,
-- cards moved back off a foundation); moves only ever grows.
create or replace function public.report_solitaire_progress(
  p_battle_id uuid,
  p_score integer,
  p_foundation_count integer,
  p_moves integer
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
  v_battle public.solitaire_battles;
  v_me public.solitaire_players;
begin
  v_me := public.lock_solitaire_player(p_battle_id, v_profile.id, v_profile.family_id);
  select sb.* into v_battle
  from public.solitaire_battles sb
  where sb.id = p_battle_id;

  if v_battle.status in ('finished', 'cancelled', 'expired')
     or v_me.status = 'finished' then
    return public.solitaire_battle_state_json(v_battle.id);
  end if;
  if v_battle.status <> 'playing' or now() < v_battle.starts_at then
    raise exception using
      message = 'Η μάχη δεν έχει ξεκινήσει ακόμη.',
      errcode = 'P0001', hint = 'battle_not_started';
  end if;
  if p_score is null or p_score < -1000000 or p_score > 1000000
     or p_foundation_count is null
     or p_foundation_count < 0 or p_foundation_count > 52
     or p_moves is null or p_moves < 0 or p_moves > 100000 then
    raise exception using
      message = 'Μη έγκυρη πρόοδος.',
      errcode = '22023', hint = 'invalid_progress';
  end if;

  update public.solitaire_players sp
  set status = 'playing',
      score = p_score,
      foundation_count = p_foundation_count,
      moves = greatest(sp.moves, p_moves)
  where sp.battle_id = v_battle.id and sp.profile_id = v_profile.id;

  return public.solitaire_battle_state_json(v_battle.id);
end;
$$;

-- The caller is done: either they won (p_won = true — the battle
-- then ends for everyone immediately) or they give up / no moves
-- remain. Final score/foundation stand; ranking happens at
-- finalize (immediately on a win, else when everyone is done).
create or replace function public.finish_solitaire_battle(
  p_battle_id uuid,
  p_score integer,
  p_foundation_count integer,
  p_moves integer,
  p_won boolean
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
  v_battle public.solitaire_battles;
  v_me public.solitaire_players;
  v_elapsed_ms bigint;
  v_won boolean := coalesce(p_won, false);
begin
  v_me := public.lock_solitaire_player(p_battle_id, v_profile.id, v_profile.family_id);
  select sb.* into v_battle
  from public.solitaire_battles sb
  where sb.id = p_battle_id;

  if v_me.status = 'finished'
     or v_battle.status in ('finished', 'cancelled', 'expired') then
    return public.solitaire_battle_state_json(v_battle.id);
  end if;
  if v_battle.status <> 'playing' or now() < v_battle.starts_at then
    raise exception using
      message = 'Η μάχη δεν έχει ξεκινήσει ακόμη.',
      errcode = 'P0001', hint = 'battle_not_started';
  end if;
  if v_me.status not in ('ready', 'playing') then
    raise exception using
      message = 'Δεν μπορείς να ολοκληρώσεις αυτή τη μάχη.',
      errcode = 'P0001', hint = 'player_not_playing';
  end if;
  if p_score is null or p_score < -1000000 or p_score > 1000000
     or p_foundation_count is null
     or p_foundation_count < 0 or p_foundation_count > 52
     or p_moves is null or p_moves < 0 or p_moves > 100000 then
    raise exception using
      message = 'Μη έγκυρη πρόοδος.',
      errcode = '22023', hint = 'invalid_progress';
  end if;

  v_elapsed_ms := greatest(0,
    floor(extract(epoch from (now() - v_battle.starts_at)) * 1000)::bigint);

  update public.solitaire_players sp
  set status = 'finished', ready = false,
      score = p_score,
      -- A win means all 52 cards are on the foundations.
      foundation_count = case when v_won then 52 else p_foundation_count end,
      moves = greatest(sp.moves, p_moves),
      won = v_won,
      elapsed_ms = v_elapsed_ms,
      finished_at = now()
  where sp.battle_id = v_battle.id and sp.profile_id = v_profile.id;

  perform public.finalize_solitaire_battle_if_resolved(
    v_battle.id, false, v_won);

  return public.solitaire_battle_state_json(v_battle.id);
end;
$$;
-- Leaving the lobby deletes the row and passes host; leaving during
-- countdown/play marks 'left' (score stands, ranked after the rest).
-- A finished player keeps their result.
create or replace function public.leave_solitaire_battle(p_battle_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
  v_battle public.solitaire_battles;
  v_me public.solitaire_players;
  v_found boolean;
  v_players integer;
  v_ready_players integer;
  v_new_host uuid;
  v_has_progress boolean;
begin
  v_battle := public.lock_solitaire_battle(p_battle_id);
  if v_battle.id is null or v_battle.family_id <> v_profile.family_id then
    raise exception using
      message = 'Δεν βρέθηκε η μάχη.',
      errcode = 'P0002', hint = 'battle_not_found';
  end if;

  perform 1
  from public.solitaire_players sp
  where sp.battle_id = v_battle.id
  order by sp.slot
  for update;

  select sp.* into v_me
  from public.solitaire_players sp
  where sp.battle_id = v_battle.id and sp.profile_id = v_profile.id;
  v_found := found;
  if not v_found then
    raise exception using
      message = 'Δεν συμμετέχεις σε αυτή τη μάχη.',
      errcode = '42501', hint = 'not_a_player';
  end if;
  if v_battle.status in ('finished', 'cancelled', 'expired')
     or v_me.status in ('left', 'finished') then
    return public.solitaire_battle_state_json(v_battle.id);
  end if;

  if v_battle.status = 'waiting' then
    delete from public.solitaire_players sp
    where sp.battle_id = v_battle.id and sp.profile_id = v_profile.id;

    select sp.profile_id into v_new_host
    from public.solitaire_players sp
    where sp.battle_id = v_battle.id and sp.status <> 'left'
    order by sp.slot
    limit 1;

    if v_new_host is null then
      update public.solitaire_battles sb
      set status = 'cancelled', starts_at = null
      where sb.id = v_battle.id;
      return public.solitaire_battle_state_json(v_battle.id);
    end if;

    if v_me.is_host then
      update public.solitaire_players sp
      set is_host = true
      where sp.battle_id = v_battle.id and sp.profile_id = v_new_host;
      update public.solitaire_battles sb
      set created_by = v_new_host
      where sb.id = v_battle.id;
    end if;

    select count(*), count(*) filter (where sp.ready)
    into v_players, v_ready_players
    from public.solitaire_players sp
    where sp.battle_id = v_battle.id and sp.status <> 'left';

    if v_players >= 2 and v_ready_players = v_players then
      perform public.start_solitaire_countdown(v_battle.id);
    else
      update public.solitaire_battles sb
      set status = 'waiting', starts_at = null,
          expires_at = now() + interval '30 minutes'
      where sb.id = v_battle.id;
    end if;

    return public.solitaire_battle_state_json(v_battle.id);
  end if;

  -- Countdown or playing.
  update public.solitaire_players sp
  set status = 'left', ready = false, is_host = false,
      elapsed_ms = coalesce(sp.elapsed_ms, greatest(0,
        floor(extract(epoch from (now() - v_battle.starts_at)) * 1000)::bigint)),
      finished_at = coalesce(sp.finished_at, now())
  where sp.battle_id = v_battle.id and sp.profile_id = v_profile.id;

  select count(*) into v_players
  from public.solitaire_players sp
  where sp.battle_id = v_battle.id and sp.status <> 'left';

  if v_players = 0 then
    select exists (
      select 1 from public.solitaire_players sp
      where sp.battle_id = v_battle.id and sp.moves > 0
    ) into v_has_progress;
    if v_has_progress and v_battle.starts_at <= now() then
      perform public.finalize_solitaire_battle_if_resolved(v_battle.id, true, false);
    else
      update public.solitaire_battles sb
      set status = 'cancelled', starts_at = null
      where sb.id = v_battle.id;
    end if;
    return public.solitaire_battle_state_json(v_battle.id);
  end if;

  if v_me.is_host then
    select sp.profile_id into v_new_host
    from public.solitaire_players sp
    where sp.battle_id = v_battle.id and sp.status <> 'left'
    order by sp.slot
    limit 1;
    update public.solitaire_players sp
    set is_host = true
    where sp.battle_id = v_battle.id and sp.profile_id = v_new_host;
    update public.solitaire_battles sb
    set created_by = v_new_host
    where sb.id = v_battle.id;
  end if;

  if v_battle.status = 'countdown' and now() < v_battle.starts_at
     and v_players < 2 then
    update public.solitaire_battles sb
    set status = 'waiting', starts_at = null,
        expires_at = now() + interval '30 minutes'
    where sb.id = v_battle.id;
    update public.solitaire_players sp
    set status = case when sp.ready then 'ready' else 'joined' end
    where sp.battle_id = v_battle.id and sp.status <> 'left';
    return public.solitaire_battle_state_json(v_battle.id);
  end if;

  perform public.finalize_solitaire_battle_if_resolved(v_battle.id, false, false);

  return public.solitaire_battle_state_json(v_battle.id);
end;
$$;

-- Rematch: same difficulty, fresh secret seed/code, previous non-left
-- participants who are not in another active battle pre-joined,
-- caller host, nobody ready. Idempotent while a live rematch exists.
create or replace function public.rematch_solitaire_battle(p_battle_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
  v_old public.solitaire_battles;
  v_new public.solitaire_battles;
  v_existing_id uuid;
  v_attempt integer;
  v_constraint text;
  v_participant uuid;
  v_slot smallint := 0;
begin
  v_old := public.lock_solitaire_battle(p_battle_id);
  if v_old.id is null or v_old.family_id <> v_profile.family_id then
    raise exception using
      message = 'Δεν βρέθηκε η μάχη.',
      errcode = 'P0002', hint = 'battle_not_found';
  end if;
  if v_old.status <> 'finished' then
    raise exception using
      message = 'Ρεβάνς γίνεται μόνο μετά το τέλος μιας μάχης.',
      errcode = 'P0001', hint = 'battle_not_finished';
  end if;
  if not exists (
    select 1 from public.solitaire_players sp
    where sp.battle_id = v_old.id
      and sp.profile_id = v_profile.id
      and sp.status <> 'left'
  ) then
    raise exception using
      message = 'Δεν συμμετείχες σε αυτή τη μάχη.',
      errcode = '42501', hint = 'not_a_player';
  end if;

  select sb.id into v_existing_id
  from public.solitaire_battles sb
  where sb.rematch_of = v_old.id
    and sb.status in ('waiting', 'countdown', 'playing')
  limit 1;
  if v_existing_id is not null then
    return public.solitaire_battle_state_json(v_existing_id);
  end if;

  for v_participant in
    select sp.profile_id
    from public.solitaire_players sp
    where sp.battle_id = v_old.id and sp.status <> 'left'
  loop
    perform public.expire_stale_battles_all_games(v_participant);
  end loop;
  perform public.assert_not_in_active_solitaire_battle(v_profile.id);

  for v_attempt in 1 .. 10 loop
    begin
      insert into public.solitaire_battles (
        family_id, code, difficulty, created_by, rematch_of)
      values (
        v_old.family_id,
        public.generate_battle_code(),
        v_old.difficulty,
        v_profile.id,
        v_old.id
      )
      returning * into v_new;
      exit;
    exception when unique_violation then
      get stacked diagnostics v_constraint = constraint_name;
      if v_constraint = 'solitaire_battles_rematch_active_unique' then
        select sb.id into v_existing_id
        from public.solitaire_battles sb
        where sb.rematch_of = v_old.id
          and sb.status in ('waiting', 'countdown', 'playing')
        limit 1;
        if v_existing_id is not null then
          return public.solitaire_battle_state_json(v_existing_id);
        end if;
        raise;
      elsif v_constraint <> 'solitaire_battles_code_active_unique'
            or v_attempt = 10 then
        raise;
      end if;
    end;
  end loop;

  insert into public.solitaire_secrets (battle_id, family_id, seed)
  values (v_new.id, v_old.family_id, public.generate_battle_seed());

  -- Caller first (host), then the rest in old slot order; anyone who
  -- meanwhile joined another active battle is left out.
  for v_participant in
    select sp.profile_id
    from public.solitaire_players sp
    where sp.battle_id = v_old.id and sp.status <> 'left'
    order by case when sp.profile_id = v_profile.id then 0 else 1 end, sp.slot
  loop
    begin
      perform public.assert_not_in_active_solitaire_battle(
        v_participant, v_new.id);
    exception when others then
      continue;
    end;
    v_slot := v_slot + 1;
    insert into public.solitaire_players (
      battle_id, profile_id, family_id, slot, is_host)
    values (
      v_new.id, v_participant, v_old.family_id, v_slot,
      v_participant = v_profile.id);
  end loop;

  return public.solitaire_battle_state_json(v_new.id);
end;
$$;

create or replace function public.expire_solitaire_battle(p_battle_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
  v_battle public.solitaire_battles;
begin
  v_battle := public.lock_solitaire_battle(p_battle_id);
  if v_battle.id is null or v_battle.family_id <> v_profile.family_id then
    raise exception using
      message = 'Δεν βρέθηκε η μάχη.',
      errcode = 'P0002', hint = 'battle_not_found';
  end if;
  if not exists (
    select 1 from public.solitaire_players sp
    where sp.battle_id = v_battle.id and sp.profile_id = v_profile.id
  ) then
    raise exception using
      message = 'Δεν συμμετέχεις σε αυτή τη μάχη.',
      errcode = '42501', hint = 'not_a_player';
  end if;
  return public.solitaire_battle_state_json(v_battle.id);
end;
$$;


-- ---------------------------------------------------------------------------
-- Row Level Security: battles/players read-only for own family;
-- secrets get NO client policies at all.
-- ---------------------------------------------------------------------------

alter table public.solitaire_battles enable row level security;
alter table public.solitaire_players enable row level security;
alter table public.solitaire_secrets enable row level security;

drop policy if exists solitaire_battles_select_family on public.solitaire_battles;
create policy solitaire_battles_select_family on public.solitaire_battles
  for select to authenticated
  using (family_id = public.current_family_id());

drop policy if exists solitaire_players_select_family on public.solitaire_players;
create policy solitaire_players_select_family on public.solitaire_players
  for select to authenticated
  using (family_id = public.current_family_id());

-- solitaire_secrets: deliberately no client policies.

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

revoke all on table
  public.solitaire_battles, public.solitaire_players, public.solitaire_secrets
from public, anon, authenticated;

grant select on public.solitaire_battles to authenticated;
grant select on public.solitaire_players to authenticated;
-- solitaire_secrets: deliberately no client grant.

grant all on table
  public.solitaire_battles, public.solitaire_players, public.solitaire_secrets
to service_role;

revoke execute on function
  public.derive_family_from_solitaire_battle(),
  public.solitaire_battle_state_json(uuid),
  public.finalize_solitaire_battle_if_resolved(uuid, boolean, boolean),
  public.lock_solitaire_battle(uuid),
  public.lock_solitaire_player(uuid, uuid, uuid),
  public.expire_stale_solitaire_battles_for_profile(uuid),
  public.expire_stale_battles_all_games(uuid),
  public.start_solitaire_countdown(uuid),
  public.assert_not_in_any_active_battle(uuid, uuid),
  public.assert_not_in_active_solitaire_battle(uuid, uuid),
  public.assert_not_in_active_blocks_battle(uuid, uuid),
  public.assert_not_in_active_battle(uuid, uuid),
  public.assert_not_in_active_battle_battle(uuid, uuid),
  public.assert_not_in_active_spot_battle(uuid, uuid),
  public.assert_not_in_active_draw_battle(uuid, uuid),
  public.assert_not_in_active_arrows_battle(uuid, uuid),
  public.assert_not_in_active_quiz_battle(uuid, uuid),
  public.assert_not_in_active_lingo_battle(uuid, uuid),
  public.create_solitaire_battle(text),
  public.join_solitaire_battle(text),
  public.set_solitaire_ready(uuid, boolean),
  public.get_solitaire_battle_state(uuid),
  public.report_solitaire_progress(uuid, integer, integer, integer),
  public.finish_solitaire_battle(uuid, integer, integer, integer, boolean),
  public.leave_solitaire_battle(uuid),
  public.rematch_solitaire_battle(uuid),
  public.expire_solitaire_battle(uuid)
from public, anon, authenticated;

grant execute on function
  public.create_solitaire_battle(text),
  public.join_solitaire_battle(text),
  public.set_solitaire_ready(uuid, boolean),
  public.get_solitaire_battle_state(uuid),
  public.report_solitaire_progress(uuid, integer, integer, integer),
  public.finish_solitaire_battle(uuid, integer, integer, integer, boolean),
  public.leave_solitaire_battle(uuid),
  public.rematch_solitaire_battle(uuid),
  public.expire_solitaire_battle(uuid)
to authenticated;

-- ---------------------------------------------------------------------------
-- Realtime (battles/players only; never secrets)
-- ---------------------------------------------------------------------------

alter table public.solitaire_battles replica identity full;
alter table public.solitaire_players replica identity full;

do $$
declare
  v_table text;
begin
  if exists (
    select 1 from pg_catalog.pg_publication
    where pubname = 'supabase_realtime'
  ) then
    foreach v_table in array array[
      'solitaire_battles', 'solitaire_players'
    ] loop
      if not exists (
        select 1
        from pg_catalog.pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = v_table
      ) then
        execute format(
          'alter publication supabase_realtime add table public.%I', v_table);
      end if;
    end loop;
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- Open family battles: add solitaire lobby battles (same shape as
-- the other seven games; difficulty in the difficulty column,
-- detail null like blocks/draw). Full redefinition of
-- get_open_family_battles() from 20261227120000 with one more union.
-- ---------------------------------------------------------------------------

create or replace function public.get_open_family_battles()
returns table (
  game text,
  battle_id uuid,
  code text,
  host_profile_id uuid,
  host_name text,
  host_avatar text,
  players_joined integer,
  max_players integer,
  difficulty text,
  level integer,
  detail text,
  is_mine boolean,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
begin
  return query
  select *
  from (
    select
      'triades'::text as game,
      b.id as battle_id,
      b.code,
      b.created_by as host_profile_id,
      h.display_name as host_name,
      h.avatar as host_avatar,
      (select count(*)::integer from public.battle_players p
        where p.battle_id = b.id and p.status in ('joined', 'ready'))
        as players_joined,
      4 as max_players,
      null::text as difficulty,
      b.level,
      null::text as detail,
      exists (select 1 from public.battle_players p
        where p.battle_id = b.id and p.profile_id = v_profile.id
          and p.status in ('joined', 'ready')) as is_mine,
      b.created_at
    from public.battles b
    join public.profiles h on h.id = b.created_by
    where b.family_id = v_profile.family_id
      and b.status in ('waiting', 'ready')
      and b.expires_at > now()
      and b.created_at > now() - interval '2 hours'

    union all

    select
      'spot', b.id, b.code, b.created_by, h.display_name, h.avatar,
      (select count(*)::integer from public.spot_players p
        where p.battle_id = b.id and p.status in ('joined', 'ready')),
      4,
      case b.difference_count
        when 5 then 'kids' when 8 then 'family' else 'hard' end,
      null,
      b.difference_count::text || ' διαφορές',
      exists (select 1 from public.spot_players p
        where p.battle_id = b.id and p.profile_id = v_profile.id
          and p.status in ('joined', 'ready')),
      b.created_at
    from public.spot_battles b
    join public.profiles h on h.id = b.created_by
    where b.family_id = v_profile.family_id
      and b.status = 'waiting'
      and b.expires_at > now()
      and b.created_at > now() - interval '2 hours'

    union all

    select
      'draw', b.id, b.code, b.created_by, h.display_name, h.avatar,
      (select count(*)::integer from public.draw_players p
        where p.battle_id = b.id and p.status in ('joined', 'ready')),
      4,
      b.difficulty,
      null,
      null,
      exists (select 1 from public.draw_players p
        where p.battle_id = b.id and p.profile_id = v_profile.id
          and p.status in ('joined', 'ready')),
      b.created_at
    from public.draw_battles b
    join public.profiles h on h.id = b.created_by
    where b.family_id = v_profile.family_id
      and b.status = 'waiting'
      and b.expires_at > now()
      and b.created_at > now() - interval '2 hours'

    union all

    select
      'arrows', b.id, b.code, b.created_by, h.display_name, h.avatar,
      (select count(*)::integer from public.arrows_players p
        where p.battle_id = b.id and p.status in ('joined', 'ready')),
      4,
      null,
      b.level::integer,
      null,
      exists (select 1 from public.arrows_players p
        where p.battle_id = b.id and p.profile_id = v_profile.id
          and p.status in ('joined', 'ready')),
      b.created_at
    from public.arrows_battles b
    join public.profiles h on h.id = b.created_by
    where b.family_id = v_profile.family_id
      and b.status = 'waiting'
      and b.expires_at > now()
      and b.created_at > now() - interval '2 hours'

    union all

    select
      'quiz', b.id, b.code, b.created_by, h.display_name, h.avatar,
      (select count(*)::integer from public.quiz_players p
        where p.battle_id = b.id and p.status in ('joined', 'ready')),
      4,
      b.difficulty,
      null,
      b.category,
      exists (select 1 from public.quiz_players p
        where p.battle_id = b.id and p.profile_id = v_profile.id
          and p.status in ('joined', 'ready')),
      b.created_at
    from public.quiz_battles b
    join public.profiles h on h.id = b.created_by
    where b.family_id = v_profile.family_id
      and b.status = 'waiting'
      and b.expires_at > now()
      and b.created_at > now() - interval '2 hours'

    union all

    select
      'lingo', b.id, b.code, b.host_profile_id, h.display_name, h.avatar,
      (select count(*)::integer from public.lingo_players p
        where p.battle_id = b.id and p.status in ('joined', 'ready')),
      4,
      b.difficulty,
      null,
      b.variant,
      exists (select 1 from public.lingo_players p
        where p.battle_id = b.id and p.profile_id = v_profile.id
          and p.status in ('joined', 'ready')),
      b.created_at
    from public.lingo_battles b
    join public.profiles h on h.id = b.host_profile_id
    where b.family_id = v_profile.family_id
      and b.status = 'waiting'
      and b.expires_at > now()
      and b.created_at > now() - interval '2 hours'

    union all

    select
      'blocks', b.id, b.code, b.created_by, h.display_name, h.avatar,
      (select count(*)::integer from public.blocks_players p
        where p.battle_id = b.id and p.status in ('joined', 'ready')),
      4,
      b.difficulty,
      null,
      null,
      exists (select 1 from public.blocks_players p
        where p.battle_id = b.id and p.profile_id = v_profile.id
          and p.status in ('joined', 'ready')),
      b.created_at
    from public.blocks_battles b
    join public.profiles h on h.id = b.created_by
    where b.family_id = v_profile.family_id
      and b.status = 'waiting'
      and b.expires_at > now()
      and b.created_at > now() - interval '2 hours'

    union all

    select
      'solitaire', b.id, b.code, b.created_by, h.display_name, h.avatar,
      (select count(*)::integer from public.solitaire_players p
        where p.battle_id = b.id and p.status in ('joined', 'ready')),
      4,
      b.difficulty,
      null,
      null,
      exists (select 1 from public.solitaire_players p
        where p.battle_id = b.id and p.profile_id = v_profile.id
          and p.status in ('joined', 'ready')),
      b.created_at
    from public.solitaire_battles b
    join public.profiles h on h.id = b.created_by
    where b.family_id = v_profile.family_id
      and b.status = 'waiting'
      and b.expires_at > now()
      and b.created_at > now() - interval '2 hours'
  ) open_battles
  where open_battles.players_joined < open_battles.max_players
  order by open_battles.created_at desc
  limit 20;
end;
$$;

revoke execute on function public.get_open_family_battles()
  from public, anon, authenticated;

grant execute on function public.get_open_family_battles()
  to authenticated;

-- ---------------------------------------------------------------------------
-- Per-game leaderboard: allow game = 'solitaire' (difficulties
-- kids/family/hard). Check constraints are widened in place;
-- existing game_scores / game_score_submissions rows are preserved.
-- submit_game_score / get_game_leaderboard are redefined from
-- 20261227113000 with 'solitaire' added to the game list (and the
-- solitaire difficulty restriction); signatures unchanged.
-- ---------------------------------------------------------------------------

alter table public.game_scores
  drop constraint if exists game_scores_game_check;
alter table public.game_scores
  add constraint game_scores_game_check check (game in (
    'triades', 'spot', 'draw', 'arrows', 'quiz', 'lingo', 'blocks',
    'solitaire'
  ));

alter table public.game_score_submissions
  drop constraint if exists game_score_submissions_game_check;
alter table public.game_score_submissions
  add constraint game_score_submissions_game_check check (game in (
    'triades', 'spot', 'draw', 'arrows', 'quiz', 'lingo', 'blocks',
    'solitaire'
  ));

-- Records one finished run for the caller's own profile. Returns true
-- when the submission counted, false for a duplicate retry.
create or replace function public.submit_game_score(
  p_game text,
  p_difficulty text,
  p_score bigint,
  p_won boolean,
  p_client_event_id text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
  v_inserted integer;
begin
  if p_game is null or p_game not in (
    'triades', 'spot', 'draw', 'arrows', 'quiz', 'lingo', 'blocks',
    'solitaire'
  ) then
    raise exception using
      message = 'Άγνωστο παιχνίδι.',
      errcode = '22023', hint = 'invalid_game';
  end if;
  if p_difficulty is null or p_difficulty !~ '^[a-z0-9-]{1,24}$' then
    raise exception using
      message = 'Άγνωστη δυσκολία.',
      errcode = '22023', hint = 'invalid_difficulty';
  end if;
  if p_game = 'solitaire'
     and p_difficulty not in ('kids', 'family', 'hard') then
    raise exception using
      message = 'Άγνωστη δυσκολία.',
      errcode = '22023', hint = 'invalid_difficulty';
  end if;
  if p_score is null or p_score < 0 or p_score > 1000000000 then
    raise exception using
      message = 'Μη έγκυρο σκορ.',
      errcode = '22023', hint = 'invalid_score';
  end if;
  if p_client_event_id is null
     or char_length(p_client_event_id) not between 1 and 128 then
    raise exception using
      message = 'Μη έγκυρο αναγνωριστικό υποβολής.',
      errcode = '22023', hint = 'invalid_client_event_id';
  end if;

  insert into public.game_score_submissions
    (profile_id, family_id, client_event_id, game)
  values (v_profile.id, v_profile.family_id, p_client_event_id, p_game)
  on conflict (profile_id, client_event_id) do nothing;
  get diagnostics v_inserted = row_count;
  if v_inserted = 0 then
    return false;
  end if;

  insert into public.game_scores
    (family_id, profile_id, game, difficulty, best_score, plays, wins)
  values (
    v_profile.family_id, v_profile.id, p_game, p_difficulty,
    p_score, 1, case when coalesce(p_won, false) then 1 else 0 end
  )
  on conflict (family_id, profile_id, game, difficulty) do update set
    best_score = greatest(public.game_scores.best_score, excluded.best_score),
    plays = public.game_scores.plays + 1,
    wins = public.game_scores.wins + excluded.wins,
    updated_at = now();

  return true;
end;
$$;

-- Every family profile, aggregated over difficulties for one game.
-- Profiles that never played the game appear with zeros.
create or replace function public.get_game_leaderboard(p_game text)
returns table (
  profile_id uuid,
  display_name text,
  avatar text,
  role text,
  best_score bigint,
  best_difficulty text,
  plays bigint,
  wins bigint,
  last_played_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
begin
  if p_game is null or p_game not in (
    'triades', 'spot', 'draw', 'arrows', 'quiz', 'lingo', 'blocks',
    'solitaire'
  ) then
    raise exception using
      message = 'Άγνωστο παιχνίδι.',
      errcode = '22023', hint = 'invalid_game';
  end if;

  return query
  select
    p.id,
    p.display_name,
    p.avatar,
    p.role,
    coalesce(best.best_score, 0)::bigint,
    best.difficulty,
    coalesce(totals.plays, 0)::bigint,
    coalesce(totals.wins, 0)::bigint,
    totals.last_played_at
  from public.profiles p
  left join lateral (
    select
      sum(gs.plays) as plays,
      sum(gs.wins) as wins,
      max(gs.updated_at) as last_played_at
    from public.game_scores gs
    where gs.family_id = p.family_id
      and gs.profile_id = p.id
      and gs.game = p_game
  ) totals on true
  left join lateral (
    select gs.best_score, gs.difficulty
    from public.game_scores gs
    where gs.family_id = p.family_id
      and gs.profile_id = p.id
      and gs.game = p_game
    order by
      -- Τριάδες: the solo total is the headline number; a single
      -- battle score only counts when there is no solo row yet.
      case when p_game = 'triades' and gs.difficulty = 'battle' then 1 else 0 end,
      gs.best_score desc,
      gs.updated_at desc
    limit 1
  ) best on true
  where p.family_id = v_profile.family_id
  order by coalesce(best.best_score, 0) desc,
           coalesce(totals.wins, 0) desc,
           coalesce(totals.plays, 0) desc,
           p.created_at asc;
end;
$$;


revoke execute on function
  public.submit_game_score(text, text, bigint, boolean, text),
  public.get_game_leaderboard(text)
from public, anon, authenticated;

grant execute on function
  public.submit_game_score(text, text, bigint, boolean, text),
  public.get_game_leaderboard(text)
to authenticated;
