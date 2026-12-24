-- Multiplayer battles: 2-4 players, same seeded board, final ranking.
--
-- Builds on 20261224170000_triades_backend.sql. Existing two-player
-- battles and rows keep working: slots 1-2, winner_profile_id and the
-- leaderboard win/loss/draw semantics are unchanged.
--
-- Ranking model:
--   * Finishers are ranked by finish order (rank is assigned in
--     finish_battle, so the first finisher is rank 1 and the winner).
--   * The battle stays 'playing' until every participant is
--     finished/failed/left; only then is it finalized.
--   * At finalization, failed/left players are ranked after the
--     finishers by tiles cleared (then score, then elapsed time).
--   * If nobody finishes, winner_profile_id stays null (draw).
--   * A started battle that passes its expiry with at least one resolved
--     player is finalized with the current ranking instead of expiring,
--     so a player who never finishes cannot block the result forever.

-- ---------------------------------------------------------------------------
-- Schema: slots 1-4, rank column, one host per battle
-- ---------------------------------------------------------------------------

-- Also allow syncing the fourth ('platform') theme added after launch.
alter table public.progress
  drop constraint if exists progress_theme_check;
alter table public.progress
  add constraint progress_theme_check
  check (theme in ('classic', 'wizard', 'forest', 'platform'));

alter table public.battle_players
  drop constraint if exists battle_players_slot_check;
alter table public.battle_players
  drop constraint if exists battle_players_is_host_check;

alter table public.battle_players
  add column if not exists rank smallint
    check (rank is null or rank between 1 and 4);

do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conname = 'battle_players_slot_range_check'
      and conrelid = 'public.battle_players'::regclass
  ) then
    alter table public.battle_players
      add constraint battle_players_slot_range_check
      check (slot between 1 and 4);
  end if;
end
$$;

-- The host is no longer tied to slot 1 (host can transfer in the lobby),
-- but there is at most one host per battle.
create unique index if not exists battle_players_one_host_unique
  on public.battle_players (battle_id)
  where is_host;

-- Backfill ranks for battles that already finished under the two-player
-- rules, using the same ordering as finalize_battle_if_resolved().
with ranked as (
  select
    bp.battle_id,
    bp.profile_id,
    row_number() over (
      partition by bp.battle_id
      order by
        case when bp.status = 'finished' then 0 else 1 end,
        case when bp.status = 'finished' then bp.finished_at end asc nulls last,
        case when bp.status = 'finished' then bp.elapsed_ms end asc nulls last,
        bp.tiles_cleared desc,
        bp.score desc,
        bp.elapsed_ms asc nulls last,
        bp.finished_at asc nulls last,
        bp.slot asc
    ) as computed_rank
  from public.battle_players bp
  join public.battles b on b.id = bp.battle_id
  where b.status = 'finished'
)
update public.battle_players bp
set rank = ranked.computed_rank
from ranked
where bp.battle_id = ranked.battle_id
  and bp.profile_id = ranked.profile_id
  and bp.rank is null;

-- ---------------------------------------------------------------------------
-- Finalization helper
-- ---------------------------------------------------------------------------

-- Finalizes a battle when every participant is finished/failed/left
-- (or unconditionally with p_force, used on expiry and late finishes).
-- Assigns final ranks and winner_profile_id. Returns true when the
-- battle is finished after the call. Internal only: callers must hold
-- the battle row lock (lock_battle) before calling.
create or replace function public.finalize_battle_if_resolved(
  p_battle_id uuid,
  p_force boolean default false
)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_battle public.battles;
  v_unresolved integer;
  v_winner uuid;
begin
  select b.* into v_battle
  from public.battles b
  where b.id = p_battle_id
  for update;
  if not found then
    return false;
  end if;
  if v_battle.status = 'finished' and not p_force then
    return true;
  end if;
  if v_battle.status not in ('countdown', 'playing', 'finished') then
    return false;
  end if;

  perform 1
  from public.battle_players bp
  where bp.battle_id = v_battle.id
  order by bp.slot
  for update;

  select count(*) into v_unresolved
  from public.battle_players bp
  where bp.battle_id = v_battle.id
    and bp.status in ('joined', 'ready', 'playing');

  if v_unresolved > 0 and not p_force then
    return false;
  end if;

  if v_unresolved > 0 then
    -- Forced finalization (expiry): players who never resolved count as
    -- having left, ranked by the progress they reported.
    update public.battle_players bp
    set status = 'left',
        ready = false,
        elapsed_ms = coalesce(bp.elapsed_ms, greatest(0,
          floor(extract(epoch from (now() - v_battle.starts_at)) * 1000)::bigint)),
        finished_at = coalesce(bp.finished_at, now())
    where bp.battle_id = v_battle.id
      and bp.status in ('joined', 'ready', 'playing');
  end if;

  with ranked as (
    select
      bp.profile_id,
      row_number() over (
        order by
          case when bp.status = 'finished' then 0 else 1 end,
          case when bp.status = 'finished' then bp.finished_at end asc nulls last,
          case when bp.status = 'finished' then bp.elapsed_ms end asc nulls last,
          bp.tiles_cleared desc,
          bp.score desc,
          bp.elapsed_ms asc nulls last,
          bp.finished_at asc nulls last,
          bp.slot asc
      ) as computed_rank
    from public.battle_players bp
    where bp.battle_id = v_battle.id
  )
  update public.battle_players bp
  set rank = ranked.computed_rank
  from ranked
  where bp.battle_id = v_battle.id
    and bp.profile_id = ranked.profile_id;

  select bp.profile_id into v_winner
  from public.battle_players bp
  where bp.battle_id = v_battle.id
    and bp.status = 'finished'
    and bp.rank = 1;

  update public.battles b
  set status = 'finished',
      winner_profile_id = v_winner,
      finished_at = coalesce(b.finished_at, now())
  where b.id = v_battle.id;

  return true;
end;
$$;

-- Locks the battle row and lazily expires/finalizes it past its deadline.
-- A started battle with at least one resolved player is finalized with
-- the current ranking; anything else simply expires.
create or replace function public.lock_battle(p_battle_id uuid)
returns public.battles
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_battle public.battles;
begin
  select b.* into v_battle
  from public.battles b
  where b.id = p_battle_id
  for update;
  if not found then
    return null;
  end if;
  if v_battle.status in ('waiting', 'ready', 'countdown', 'playing')
     and v_battle.expires_at <= now() then
    if v_battle.starts_at is not null
       and v_battle.starts_at <= now()
       and exists (
         select 1 from public.battle_players bp
         where bp.battle_id = v_battle.id
           and bp.status in ('finished', 'failed', 'left')
       ) then
      perform public.finalize_battle_if_resolved(v_battle.id, true);
    else
      update public.battles b
      set status = 'expired'
      where b.id = v_battle.id;
      update public.battle_players bp
      set ready = false
      where bp.battle_id = v_battle.id;
    end if;
    select b.* into v_battle
    from public.battles b
    where b.id = p_battle_id;
  end if;
  return v_battle;
end;
$$;

-- Expires/finalizes stale active battles of one profile so an abandoned
-- battle does not block creating or joining a new one forever.
create or replace function public.expire_stale_battles_for_profile(p_profile_id uuid)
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
    select b.id
    from public.battles b
    where b.status in ('waiting', 'ready', 'countdown', 'playing')
      and b.expires_at <= now()
      and exists (
        select 1
        from public.battle_players bp
        where bp.battle_id = b.id and bp.profile_id = p_profile_id
      )
  loop
    perform public.lock_battle(v_battle_id);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Battle RPCs (redefined for up to 4 players)
-- ---------------------------------------------------------------------------

create or replace function public.join_battle(p_code text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
  v_code text := upper(regexp_replace(coalesce(p_code, ''), '[\s-]', '', 'g'));
  v_battle public.battles;
  v_battle_id uuid;
  v_me public.battle_players;
  v_active_players integer;
  v_slot smallint;
  v_found boolean;
begin
  if v_code !~ '^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$' then
    raise exception using
      message = 'Μη έγκυρος κωδικός μάχης.',
      errcode = '22023', hint = 'invalid_battle_code';
  end if;

  -- Same-family only; a code from another family looks like "not found".
  select b.id into v_battle_id
  from public.battles b
  where b.code = v_code
    and b.family_id = v_profile.family_id
    and b.status in ('waiting', 'ready', 'countdown', 'playing')
  order by b.created_at desc
  limit 1;
  if v_battle_id is null then
    raise exception using
      message = 'Δεν βρέθηκε ενεργή μάχη με αυτόν τον κωδικό.',
      errcode = 'P0002', hint = 'battle_not_found';
  end if;

  v_battle := public.lock_battle(v_battle_id);
  if v_battle.status not in ('waiting', 'ready') then
    raise exception using
      message = 'Η μάχη δεν δέχεται πλέον παίκτες.',
      errcode = 'P0001', hint = 'battle_not_joinable';
  end if;

  perform public.expire_stale_battles_for_profile(v_profile.id);
  perform public.assert_not_in_active_battle(v_profile.id, v_battle.id);

  perform 1
  from public.battle_players bp
  where bp.battle_id = v_battle.id
  order by bp.slot
  for update;

  select bp.* into v_me
  from public.battle_players bp
  where bp.battle_id = v_battle.id and bp.profile_id = v_profile.id;
  v_found := found;

  select count(*) into v_active_players
  from public.battle_players bp
  where bp.battle_id = v_battle.id and bp.status <> 'left';

  if v_found then
    if v_me.status = 'left' then
      if v_active_players >= 4 then
        raise exception using
          message = 'Η μάχη έχει ήδη τέσσερις παίκτες.',
          errcode = 'P0001', hint = 'battle_full';
      end if;
      -- Rejoining a battle you left before it started, same slot.
      update public.battle_players bp
      set status = 'joined', ready = false, rank = null
      where bp.battle_id = v_battle.id and bp.profile_id = v_profile.id;
    end if;
    return public.battle_state_json(v_battle.id);
  end if;

  if v_active_players >= 4 then
    raise exception using
      message = 'Η μάχη έχει ήδη τέσσερις παίκτες.',
      errcode = 'P0001', hint = 'battle_full';
  end if;

  select min(candidate.slot)::smallint into v_slot
  from generate_series(1, 4) as candidate(slot)
  where not exists (
    select 1 from public.battle_players bp
    where bp.battle_id = v_battle.id and bp.slot = candidate.slot
  );
  if v_slot is null then
    raise exception using
      message = 'Η μάχη έχει ήδη τέσσερις παίκτες.',
      errcode = 'P0001', hint = 'battle_full';
  end if;

  insert into public.battle_players (battle_id, profile_id, family_id, slot, is_host)
  values (v_battle.id, v_profile.id, v_profile.family_id, v_slot, false);

  -- Existing ready players stay ready; the newcomer must ready up too
  -- before the countdown can start (see set_battle_ready).
  update public.battles b
  set status = case
        when exists (
          select 1 from public.battle_players bp
          where bp.battle_id = b.id and bp.ready and bp.status <> 'left'
        ) then 'ready'
        else 'waiting'
      end,
      expires_at = now() + interval '15 minutes'
  where b.id = v_battle.id;

  return public.battle_state_json(v_battle.id);
end;
$$;

-- The countdown starts when at least two players have joined and every
-- joined player is ready. Un-readying during the countdown, before
-- starts_at, cancels the countdown.
create or replace function public.set_battle_ready(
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
  v_battle public.battles;
  v_players integer;
  v_ready_players integer;
begin
  v_battle := public.lock_battle(p_battle_id);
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
  if v_battle.status not in ('waiting', 'ready', 'countdown') then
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
    select 1 from public.battle_players bp
    where bp.battle_id = v_battle.id
      and bp.profile_id = v_profile.id
      and bp.status in ('joined', 'ready')
  ) then
    raise exception using
      message = 'Δεν συμμετέχεις σε αυτή τη μάχη.',
      errcode = '42501', hint = 'not_a_player';
  end if;

  perform 1
  from public.battle_players bp
  where bp.battle_id = v_battle.id
  order by bp.slot
  for update;

  update public.battle_players bp
  set ready = p_ready,
      status = case when p_ready then 'ready' else 'joined' end
  where bp.battle_id = v_battle.id and bp.profile_id = v_profile.id;

  select count(*), count(*) filter (where bp.ready)
  into v_players, v_ready_players
  from public.battle_players bp
  where bp.battle_id = v_battle.id and bp.status <> 'left';

  if v_players >= 2 and v_ready_players = v_players then
    update public.battles b
    set status = 'countdown',
        starts_at = now() + interval '5 seconds',
        expires_at = now() + interval '30 minutes 5 seconds'
    where b.id = v_battle.id;
  elsif v_ready_players > 0 then
    update public.battles b
    set status = 'ready', starts_at = null,
        expires_at = now() + interval '15 minutes'
    where b.id = v_battle.id;
  else
    update public.battles b
    set status = 'waiting', starts_at = null,
        expires_at = now() + interval '15 minutes'
    where b.id = v_battle.id;
  end if;

  return public.battle_state_json(v_battle.id);
end;
$$;

-- Finishing records the finish order as rank; the first finisher is the
-- winner, but the battle continues until everyone is resolved so the
-- remaining places are decided too.
create or replace function public.finish_battle(
  p_battle_id uuid,
  p_score integer,
  p_moves integer,
  p_tiles_cleared integer,
  p_tiles_remaining integer default 0
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
  v_battle public.battles;
  v_me public.battle_players;
  v_elapsed_ms bigint;
  v_finish_rank smallint;
begin
  perform public.assert_battle_stats(
    p_tiles_cleared, p_tiles_remaining, p_score, p_moves);
  if p_tiles_remaining <> 0 then
    raise exception using
      message = 'Υπάρχουν ακόμη πλακίδια στο ταμπλό.',
      errcode = 'P0001', hint = 'tiles_remaining';
  end if;
  v_battle := public.lock_battle(p_battle_id);
  if v_battle.id is null or v_battle.family_id <> v_profile.family_id then
    raise exception using
      message = 'Δεν βρέθηκε η μάχη.',
      errcode = 'P0002', hint = 'battle_not_found';
  end if;

  perform 1
  from public.battle_players bp
  where bp.battle_id = v_battle.id
  order by bp.slot
  for update;

  select bp.* into v_me
  from public.battle_players bp
  where bp.battle_id = v_battle.id and bp.profile_id = v_profile.id;
  if not found then
    raise exception using
      message = 'Δεν συμμετέχεις σε αυτή τη μάχη.',
      errcode = '42501', hint = 'not_a_player';
  end if;
  if v_me.status = 'finished' then
    return public.battle_state_json(v_battle.id);
  end if;

  if v_battle.status = 'finished' then
    -- Late finish shortly after an expiry-finalization: record it and
    -- recompute the ranking (the winner only changes if this player
    -- actually finished first, which the timestamps decide).
    if v_me.status in ('ready', 'playing', 'left')
       and v_battle.finished_at >= now() - interval '60 seconds' then
      v_elapsed_ms := greatest(0,
        floor(extract(epoch from (now() - v_battle.starts_at)) * 1000)::bigint);
      update public.battle_players bp
      set status = 'finished', ready = false,
          tiles_cleared = greatest(bp.tiles_cleared, p_tiles_cleared),
          tiles_remaining = 0,
          score = greatest(bp.score, p_score),
          moves = greatest(bp.moves, p_moves),
          elapsed_ms = v_elapsed_ms,
          finished_at = now()
      where bp.battle_id = v_battle.id and bp.profile_id = v_profile.id;
      perform public.finalize_battle_if_resolved(v_battle.id, true);
    end if;
    return public.battle_state_json(v_battle.id);
  end if;

  if v_battle.status not in ('countdown', 'playing')
     or now() < v_battle.starts_at then
    raise exception using
      message = 'Η μάχη δεν έχει ξεκινήσει ακόμη.',
      errcode = 'P0001', hint = 'battle_not_started';
  end if;
  if v_me.status not in ('ready', 'playing') then
    raise exception using
      message = 'Δεν μπορείς να ολοκληρώσεις αυτή τη μάχη.',
      errcode = 'P0001', hint = 'player_not_playing';
  end if;

  v_elapsed_ms := greatest(0,
    floor(extract(epoch from (now() - v_battle.starts_at)) * 1000)::bigint);

  select (count(*) + 1)::smallint into v_finish_rank
  from public.battle_players bp
  where bp.battle_id = v_battle.id and bp.status = 'finished';

  update public.battle_players bp
  set status = 'finished', ready = false,
      rank = v_finish_rank,
      tiles_cleared = greatest(bp.tiles_cleared, p_tiles_cleared),
      tiles_remaining = 0,
      score = greatest(bp.score, p_score),
      moves = greatest(bp.moves, p_moves),
      elapsed_ms = v_elapsed_ms,
      finished_at = now()
  where bp.battle_id = v_battle.id and bp.profile_id = v_profile.id;

  update public.battles b
  set status = 'playing',
      winner_profile_id = case
        when v_finish_rank = 1 then v_profile.id
        else b.winner_profile_id
      end
  where b.id = v_battle.id;

  perform public.finalize_battle_if_resolved(v_battle.id);

  return public.battle_state_json(v_battle.id);
end;
$$;

-- A failed player is out of the ranking race for the win but keeps a
-- place by progress; the others play on until everyone is resolved.
create or replace function public.fail_battle(
  p_battle_id uuid,
  p_score integer,
  p_moves integer,
  p_tiles_cleared integer,
  p_tiles_remaining integer
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
  v_battle public.battles;
  v_me public.battle_players;
  v_elapsed_ms bigint;
begin
  perform public.assert_battle_stats(
    p_tiles_cleared, p_tiles_remaining, p_score, p_moves);
  v_battle := public.lock_battle(p_battle_id);
  if v_battle.id is null or v_battle.family_id <> v_profile.family_id then
    raise exception using
      message = 'Δεν βρέθηκε η μάχη.',
      errcode = 'P0002', hint = 'battle_not_found';
  end if;

  perform 1
  from public.battle_players bp
  where bp.battle_id = v_battle.id
  order by bp.slot
  for update;

  select bp.* into v_me
  from public.battle_players bp
  where bp.battle_id = v_battle.id and bp.profile_id = v_profile.id;
  if not found then
    raise exception using
      message = 'Δεν συμμετέχεις σε αυτή τη μάχη.',
      errcode = '42501', hint = 'not_a_player';
  end if;
  if v_me.status = 'failed' or v_battle.status in ('finished', 'cancelled', 'expired') then
    return public.battle_state_json(v_battle.id);
  end if;
  if v_battle.status not in ('countdown', 'playing')
     or now() < v_battle.starts_at then
    raise exception using
      message = 'Η μάχη δεν έχει ξεκινήσει ακόμη.',
      errcode = 'P0001', hint = 'battle_not_started';
  end if;
  if v_me.status not in ('ready', 'playing') then
    raise exception using
      message = 'Δεν μπορείς να δηλώσεις αποτυχία σε αυτή τη μάχη.',
      errcode = 'P0001', hint = 'player_not_playing';
  end if;

  v_elapsed_ms := greatest(0,
    floor(extract(epoch from (now() - v_battle.starts_at)) * 1000)::bigint);

  update public.battle_players bp
  set status = 'failed', ready = false,
      tiles_cleared = greatest(bp.tiles_cleared, p_tiles_cleared),
      tiles_remaining = p_tiles_remaining,
      score = greatest(bp.score, p_score),
      moves = greatest(bp.moves, p_moves),
      elapsed_ms = v_elapsed_ms,
      finished_at = now()
  where bp.battle_id = v_battle.id and bp.profile_id = v_profile.id;

  if v_battle.status = 'countdown' then
    update public.battles b set status = 'playing' where b.id = v_battle.id;
  end if;

  perform public.finalize_battle_if_resolved(v_battle.id);

  return public.battle_state_json(v_battle.id);
end;
$$;

-- Leaving before the start removes the player row; if the host leaves,
-- host passes to the next player instead of cancelling the lobby. If the
-- remaining players are all ready (and at least two), the countdown
-- starts. Leaving during play marks the player left (ranked by progress
-- at finalization); a player who already finished/failed keeps their
-- result.
create or replace function public.leave_battle(p_battle_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
  v_battle public.battles;
  v_me public.battle_players;
  v_players integer;
  v_ready_players integer;
  v_new_host uuid;
begin
  v_battle := public.lock_battle(p_battle_id);
  if v_battle.id is null or v_battle.family_id <> v_profile.family_id then
    raise exception using
      message = 'Δεν βρέθηκε η μάχη.',
      errcode = 'P0002', hint = 'battle_not_found';
  end if;

  perform 1
  from public.battle_players bp
  where bp.battle_id = v_battle.id
  order by bp.slot
  for update;

  select bp.* into v_me
  from public.battle_players bp
  where bp.battle_id = v_battle.id and bp.profile_id = v_profile.id;
  if not found then
    raise exception using
      message = 'Δεν συμμετέχεις σε αυτή τη μάχη.',
      errcode = '42501', hint = 'not_a_player';
  end if;
  if v_battle.status in ('finished', 'cancelled', 'expired')
     or v_me.status in ('left', 'finished', 'failed') then
    return public.battle_state_json(v_battle.id);
  end if;

  if v_battle.status in ('waiting', 'ready')
     or (v_battle.status = 'countdown' and now() < v_battle.starts_at) then
    delete from public.battle_players bp
    where bp.battle_id = v_battle.id and bp.profile_id = v_profile.id;

    select bp.profile_id into v_new_host
    from public.battle_players bp
    where bp.battle_id = v_battle.id and bp.status <> 'left'
    order by bp.slot
    limit 1;

    if v_new_host is null then
      update public.battles b
      set status = 'cancelled', starts_at = null
      where b.id = v_battle.id;
      return public.battle_state_json(v_battle.id);
    end if;

    if v_me.is_host then
      update public.battle_players bp
      set is_host = true
      where bp.battle_id = v_battle.id and bp.profile_id = v_new_host;
      update public.battles b
      set created_by = v_new_host
      where b.id = v_battle.id;
    end if;

    select count(*), count(*) filter (where bp.ready)
    into v_players, v_ready_players
    from public.battle_players bp
    where bp.battle_id = v_battle.id and bp.status <> 'left';

    if v_players >= 2 and v_ready_players = v_players then
      update public.battles b
      set status = 'countdown',
          starts_at = now() + interval '5 seconds',
          expires_at = now() + interval '30 minutes 5 seconds'
      where b.id = v_battle.id;
    elsif v_ready_players > 0 then
      update public.battles b
      set status = 'ready', starts_at = null,
          expires_at = now() + interval '15 minutes'
      where b.id = v_battle.id;
    else
      update public.battles b
      set status = 'waiting', starts_at = null,
          expires_at = now() + interval '15 minutes'
      where b.id = v_battle.id;
    end if;

    return public.battle_state_json(v_battle.id);
  end if;

  -- Countdown has elapsed or the battle is playing: forfeit this place.
  update public.battle_players bp
  set status = 'left', ready = false,
      elapsed_ms = coalesce(bp.elapsed_ms, greatest(0,
        floor(extract(epoch from (now() - v_battle.starts_at)) * 1000)::bigint)),
      finished_at = coalesce(bp.finished_at, now())
  where bp.battle_id = v_battle.id and bp.profile_id = v_profile.id;

  if v_battle.status = 'countdown' then
    update public.battles b set status = 'playing' where b.id = v_battle.id;
  end if;

  perform public.finalize_battle_if_resolved(v_battle.id);

  return public.battle_state_json(v_battle.id);
end;
$$;

-- Rematch of a finished battle: every previous participant who did not
-- leave (and is not currently in another active battle) is pre-joined,
-- caller as host in slot 1, nobody ready. If a live rematch already
-- exists, it is returned instead of creating another one.
create or replace function public.rematch_battle(p_battle_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
  v_old public.battles;
  v_new public.battles;
  v_existing_id uuid;
  v_attempt integer;
  v_constraint text;
  v_participant uuid;
begin
  v_old := public.lock_battle(p_battle_id);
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
    select 1 from public.battle_players bp
    where bp.battle_id = v_old.id
      and bp.profile_id = v_profile.id
      and bp.status <> 'left'
  ) then
    raise exception using
      message = 'Δεν συμμετείχες σε αυτή τη μάχη.',
      errcode = '42501', hint = 'not_a_player';
  end if;

  select b.id into v_existing_id
  from public.battles b
  where b.rematch_of = v_old.id
    and b.status in ('waiting', 'ready', 'countdown', 'playing')
  limit 1;
  if v_existing_id is not null then
    return public.battle_state_json(v_existing_id);
  end if;

  for v_participant in
    select bp.profile_id
    from public.battle_players bp
    where bp.battle_id = v_old.id and bp.status <> 'left'
  loop
    perform public.expire_stale_battles_for_profile(v_participant);
  end loop;
  perform public.assert_not_in_active_battle(v_profile.id);

  for v_attempt in 1 .. 10 loop
    begin
      insert into public.battles (
        family_id, code, level, seed, created_by, rematch_of)
      values (
        v_old.family_id,
        public.generate_battle_code(),
        v_old.level,
        public.generate_battle_seed(),
        v_profile.id,
        v_old.id
      )
      returning * into v_new;
      exit;
    exception when unique_violation then
      get stacked diagnostics v_constraint = constraint_name;
      if v_constraint = 'battles_rematch_active_unique' then
        select b.id into v_existing_id
        from public.battles b
        where b.rematch_of = v_old.id
          and b.status in ('waiting', 'ready', 'countdown', 'playing')
        limit 1;
        if v_existing_id is not null then
          return public.battle_state_json(v_existing_id);
        end if;
        raise;
      elsif v_constraint <> 'battles_code_active_unique' or v_attempt = 10 then
        raise;
      end if;
    end;
  end loop;

  insert into public.battle_players (battle_id, profile_id, family_id, slot, is_host)
  select
    v_new.id,
    participant.profile_id,
    v_old.family_id,
    participant.new_slot,
    participant.profile_id = v_profile.id
  from (
    select
      bp.profile_id,
      row_number() over (
        order by case when bp.profile_id = v_profile.id then 0 else 1 end,
                 bp.slot
      )::smallint as new_slot
    from public.battle_players bp
    where bp.battle_id = v_old.id
      and bp.status <> 'left'
      and not exists (
        select 1
        from public.battle_players other_bp
        join public.battles other_b on other_b.id = other_bp.battle_id
        where other_bp.profile_id = bp.profile_id
          and other_bp.status in ('joined', 'ready', 'playing')
          and other_b.status in ('waiting', 'ready', 'countdown', 'playing')
      )
  ) participant;

  return public.battle_state_json(v_new.id);
end;
$$;

-- A player who already finished/failed is only waiting for the final
-- ranking; that must not block them from creating/joining another battle.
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
  if exists (
    select 1
    from public.battle_players bp
    join public.battles b on b.id = bp.battle_id
    where bp.profile_id = p_profile_id
      and bp.status in ('joined', 'ready', 'playing')
      and b.status in ('waiting', 'ready', 'countdown', 'playing')
      and (p_except_battle_id is null or b.id <> p_except_battle_id)
  ) then
    raise exception using
      message = 'Είσαι ήδη σε μια ενεργή μάχη. Βγες από αυτήν πρώτα.',
      errcode = 'P0001', hint = 'already_in_battle';
  end if;
end;
$$;

-- Leaderboard semantics are unchanged and already match multiplayer:
-- win = winner_profile_id (rank 1), loss = finished battle with another
-- winner, draw = finished battle with no winner. get_family_leaderboard
-- therefore needs no redefinition.

-- The finalization helper is internal only.
revoke execute on function
  public.finalize_battle_if_resolved(uuid, boolean)
from public, anon, authenticated;
