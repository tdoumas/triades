-- «🧱 Μπλοκάκια» (original block puzzle): family battle for 2-4 players.
--
-- Builds on the previous migrations; reuses require_current_profile(),
-- generate_battle_code(), generate_battle_seed(), set_updated_at() and
-- current_family_id() from there.
--
-- Game model:
--   * Host picks the difficulty (kids/family/hard). One server seed for
--     everyone: the piece sequence is a deterministic function of
--     (seed, difficulty, index) in src/blocks/engine.ts, so all players
--     draw identical pieces in identical order.
--   * The seed is secret until the countdown starts: it lives in
--     blocks_secrets (RLS on, no client policies, no client grants) and
--     only appears in RPC state payloads from countdown on. A fresh
--     seed is generated every time a countdown starts, so un-readying
--     after seeing a countdown never leaks the next sequence.
--   * Score/moves/units are client-reported within the family trust
--     model, like the other battles. Game over = 'finished'. Ranking at
--     finalize is by score descending, ties sharing a rank (rank());
--     players who left rank after everyone else. winner_profile_id is
--     set only for a unique top score.
--   * Lazy expiry: a started battle past expires_at with any resolved
--     player or reported progress is finalized with the current
--     ranking instead of expiring; anything else simply expires.
--   * Mutual exclusion across all seven games: every assert function
--     is redefined below to check all seven (this also fixes the tile
--     assert, which the Lingo migration accidentally defined under the
--     name assert_not_in_active_battle_battle, leaving tiles unchecked
--     against Lingo; both names now check everything).
--
-- Security model mirrors the other battles: RLS restricts reads to the
-- caller's family, clients get select only on battles/players, nothing
-- on secrets, and every write goes through the security-definer RPCs.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table if not exists public.blocks_battles (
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
  rematch_of uuid references public.blocks_battles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '30 minutes')
);

create unique index if not exists blocks_battles_code_active_unique
  on public.blocks_battles (code)
  where status in ('waiting', 'countdown', 'playing');

create unique index if not exists blocks_battles_rematch_active_unique
  on public.blocks_battles (rematch_of)
  where rematch_of is not null
    and status in ('waiting', 'countdown', 'playing');

-- Server-secret seed; never readable by clients (see grants below).
create table if not exists public.blocks_secrets (
  battle_id uuid primary key
    references public.blocks_battles (id) on delete cascade,
  family_id uuid not null references public.families (id) on delete cascade,
  -- Non-negative 31-bit seed so the client can use it directly.
  seed bigint not null check (seed between 0 and 2147483647),
  created_at timestamptz not null default now()
);

create table if not exists public.blocks_players (
  battle_id uuid not null references public.blocks_battles (id) on delete cascade,
  profile_id uuid not null references public.profiles (id) on delete cascade,
  family_id uuid not null references public.families (id) on delete cascade,
  slot smallint not null check (slot between 1 and 4),
  is_host boolean not null default false,
  ready boolean not null default false,
  status text not null default 'joined' check (status in (
    'joined', 'ready', 'playing', 'finished', 'left'
  )),
  score integer not null default 0 check (score >= 0),
  moves integer not null default 0 check (moves >= 0),
  units_cleared integer not null default 0 check (units_cleared >= 0),
  elapsed_ms bigint check (elapsed_ms is null or elapsed_ms >= 0),
  finished_at timestamptz,
  rank smallint check (rank is null or rank between 1 and 4),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (battle_id, profile_id),
  unique (battle_id, slot)
);

create unique index if not exists blocks_players_one_host_unique
  on public.blocks_players (battle_id)
  where is_host;

create index if not exists blocks_battles_family_status_idx
  on public.blocks_battles (family_id, status, created_at desc);
create index if not exists blocks_players_profile_idx
  on public.blocks_players (profile_id);

-- ---------------------------------------------------------------------------
-- Triggers: timestamps and family consistency
-- ---------------------------------------------------------------------------

create or replace function public.derive_family_from_blocks_battle()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_battle_family_id uuid;
  v_profile_family_id uuid;
begin
  select bb.family_id into v_battle_family_id
  from public.blocks_battles bb
  where bb.id = new.battle_id;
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

drop trigger if exists blocks_battles_set_updated_at on public.blocks_battles;
create trigger blocks_battles_set_updated_at
  before update on public.blocks_battles
  for each row execute function public.set_updated_at();

drop trigger if exists blocks_players_derive_family on public.blocks_players;
create trigger blocks_players_derive_family
  before insert or update on public.blocks_players
  for each row execute function public.derive_family_from_blocks_battle();

drop trigger if exists blocks_players_set_updated_at on public.blocks_players;
create trigger blocks_players_set_updated_at
  before update on public.blocks_players
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Internal helpers (not granted to clients)
-- ---------------------------------------------------------------------------

-- Uniform battle payload: { "battle": {...}, "players": [...] }.
-- The seed is merged in only once the countdown has started.
create or replace function public.blocks_battle_state_json(p_battle_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'battle', to_jsonb(bb) || jsonb_build_object(
      'seed',
      case
        when bb.status in ('countdown', 'playing', 'finished')
          then (select bs.seed from public.blocks_secrets bs
                where bs.battle_id = bb.id)
        else null
      end
    ),
    'players', coalesce((
      select jsonb_agg(to_jsonb(bp) order by bp.slot)
      from public.blocks_players bp
      where bp.battle_id = bb.id
    ), '[]'::jsonb)
  )
  from public.blocks_battles bb
  where bb.id = p_battle_id
$$;

-- Finalizes when every participant is finished/left (or with p_force,
-- on expiry). Ranking: non-left first, score descending, ties share a
-- rank. Callers hold the battle row lock.
create or replace function public.finalize_blocks_battle_if_resolved(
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
  v_battle public.blocks_battles;
  v_found boolean;
  v_unresolved integer;
  v_winner uuid;
  v_top_count integer;
begin
  select bb.* into v_battle
  from public.blocks_battles bb
  where bb.id = p_battle_id
  for update;
  v_found := found;
  if not v_found then
    return false;
  end if;
  if v_battle.status = 'finished' and not p_force then
    return true;
  end if;
  if v_battle.status not in ('countdown', 'playing', 'finished') then
    return false;
  end if;

  perform 1
  from public.blocks_players bp
  where bp.battle_id = v_battle.id
  order by bp.slot
  for update;

  select count(*) into v_unresolved
  from public.blocks_players bp
  where bp.battle_id = v_battle.id
    and bp.status in ('joined', 'ready', 'playing');

  if v_unresolved > 0 and not p_force then
    return false;
  end if;

  if v_unresolved > 0 then
    update public.blocks_players bp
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
      rank() over (
        order by
          case when bp.status = 'left' then 1 else 0 end,
          bp.score desc
      )::smallint as computed_rank
    from public.blocks_players bp
    where bp.battle_id = v_battle.id
  )
  update public.blocks_players bp
  set rank = ranked.computed_rank
  from ranked
  where bp.battle_id = v_battle.id
    and bp.profile_id = ranked.profile_id;

  select count(*) into v_top_count
  from public.blocks_players bp
  where bp.battle_id = v_battle.id
    and bp.status <> 'left'
    and bp.rank = 1;

  if v_top_count = 1 then
    select bp.profile_id into v_winner
    from public.blocks_players bp
    where bp.battle_id = v_battle.id
      and bp.status <> 'left'
      and bp.rank = 1;
  else
    v_winner := null;
  end if;

  update public.blocks_battles bb
  set status = 'finished',
      winner_profile_id = v_winner,
      finished_at = coalesce(bb.finished_at, now())
  where bb.id = v_battle.id;

  return true;
end;
$$;

-- Locks the battle row and lazily expires/finalizes past its deadline.
create or replace function public.lock_blocks_battle(p_battle_id uuid)
returns public.blocks_battles
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_battle public.blocks_battles;
  v_found boolean;
  v_has_progress boolean;
begin
  select bb.* into v_battle
  from public.blocks_battles bb
  where bb.id = p_battle_id
  for update;
  v_found := found;
  if not v_found then
    return null;
  end if;
  if v_battle.status in ('waiting', 'countdown', 'playing')
     and v_battle.expires_at <= now() then
    select exists (
      select 1 from public.blocks_players bp
      where bp.battle_id = v_battle.id
        and (bp.status in ('finished', 'left') or bp.moves > 0)
    ) into v_has_progress;
    if v_battle.status in ('countdown', 'playing')
       and v_battle.starts_at is not null
       and v_battle.starts_at <= now()
       and v_has_progress then
      perform public.finalize_blocks_battle_if_resolved(v_battle.id, true);
    else
      update public.blocks_battles bb
      set status = 'expired'
      where bb.id = v_battle.id;
      update public.blocks_players bp
      set ready = false
      where bp.battle_id = v_battle.id;
    end if;
    select bb.* into v_battle
    from public.blocks_battles bb
    where bb.id = p_battle_id;
  end if;
  return v_battle;
end;
$$;

create or replace function public.expire_stale_blocks_battles_for_profile(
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
    select bb.id
    from public.blocks_battles bb
    where bb.status in ('waiting', 'countdown', 'playing')
      and bb.expires_at <= now()
      and exists (
        select 1
        from public.blocks_players bp
        where bp.battle_id = bb.id and bp.profile_id = p_profile_id
      )
    order by bb.id
  loop
    perform public.lock_blocks_battle(v_battle_id);
  end loop;
end;
$$;

-- Expire this profile's stale battles in every game, so the mutual
-- exclusion asserts below only see genuinely active battles.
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
end;
$$;

-- Starts the countdown with a FRESH secret seed (see header). Callers
-- hold the battle row lock and have verified everyone is ready.
create or replace function public.start_blocks_countdown(p_battle_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  update public.blocks_secrets bs
  set seed = public.generate_battle_seed()
  where bs.battle_id = p_battle_id;
  update public.blocks_players bp
  set status = 'ready'
  where bp.battle_id = p_battle_id and bp.status <> 'left';
  update public.blocks_battles bb
  set status = 'countdown',
      starts_at = now() + interval '5 seconds',
      expires_at = now() + interval '30 minutes'
  where bb.id = p_battle_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Mutual exclusion across all seven games. Every game's assert checks
-- every game; stale battles never block (expires_at > now()).
-- ---------------------------------------------------------------------------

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
end;
$$;


-- ---------------------------------------------------------------------------
-- RPCs (granted to authenticated; each checks profile/family itself)
-- ---------------------------------------------------------------------------

create or replace function public.create_blocks_battle(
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
  v_battle public.blocks_battles;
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
  perform public.assert_not_in_active_blocks_battle(v_profile.id);

  for v_attempt in 1 .. 10 loop
    begin
      insert into public.blocks_battles (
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
      if v_constraint <> 'blocks_battles_code_active_unique'
         or v_attempt = 10 then
        raise;
      end if;
    end;
  end loop;

  insert into public.blocks_secrets (battle_id, family_id, seed)
  values (v_battle.id, v_profile.family_id, public.generate_battle_seed());

  insert into public.blocks_players (
    battle_id, profile_id, family_id, slot, is_host)
  values (v_battle.id, v_profile.id, v_profile.family_id, 1, true);

  return public.blocks_battle_state_json(v_battle.id);
end;
$$;

create or replace function public.join_blocks_battle(p_code text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
  v_code text := upper(regexp_replace(coalesce(p_code, ''), '[\s-]', '', 'g'));
  v_battle public.blocks_battles;
  v_battle_id uuid;
  v_me public.blocks_players;
  v_found boolean;
  v_active_players integer;
  v_slot smallint;
begin
  if v_code !~ '^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$' then
    raise exception using
      message = 'Μη έγκυρος κωδικός μάχης.',
      errcode = '22023', hint = 'invalid_battle_code';
  end if;

  select bb.id into v_battle_id
  from public.blocks_battles bb
  where bb.code = v_code
    and bb.family_id = v_profile.family_id
    and bb.status in ('waiting', 'countdown', 'playing')
  order by bb.created_at desc
  limit 1;
  if v_battle_id is null then
    raise exception using
      message = 'Δεν βρέθηκε ενεργή μάχη με αυτόν τον κωδικό.',
      errcode = 'P0002', hint = 'battle_not_found';
  end if;

  v_battle := public.lock_blocks_battle(v_battle_id);

  perform public.expire_stale_battles_all_games(v_profile.id);
  perform public.assert_not_in_active_blocks_battle(v_profile.id, v_battle.id);

  perform 1
  from public.blocks_players bp
  where bp.battle_id = v_battle.id
  order by bp.slot
  for update;

  select bp.* into v_me
  from public.blocks_players bp
  where bp.battle_id = v_battle.id and bp.profile_id = v_profile.id;
  v_found := found;

  if v_found and v_me.status <> 'left' then
    return public.blocks_battle_state_json(v_battle.id);
  end if;

  if v_battle.status <> 'waiting' then
    raise exception using
      message = 'Η μάχη δεν δέχεται πλέον παίκτες.',
      errcode = 'P0001', hint = 'battle_not_joinable';
  end if;

  select count(*) into v_active_players
  from public.blocks_players bp
  where bp.battle_id = v_battle.id and bp.status <> 'left';
  if v_active_players >= 4 then
    raise exception using
      message = 'Η μάχη έχει ήδη τέσσερις παίκτες.',
      errcode = 'P0001', hint = 'battle_full';
  end if;

  if v_found then
    update public.blocks_players bp
    set status = 'joined', ready = false, is_host = false, rank = null,
        score = 0, moves = 0, units_cleared = 0,
        elapsed_ms = null, finished_at = null
    where bp.battle_id = v_battle.id and bp.profile_id = v_profile.id;
  else
    delete from public.blocks_players bp
    where bp.battle_id = v_battle.id and bp.status = 'left';

    select min(candidate.slot)::smallint into v_slot
    from generate_series(1, 4) as candidate(slot)
    where not exists (
      select 1 from public.blocks_players bp
      where bp.battle_id = v_battle.id and bp.slot = candidate.slot
    );
    if v_slot is null then
      raise exception using
        message = 'Η μάχη έχει ήδη τέσσερις παίκτες.',
        errcode = 'P0001', hint = 'battle_full';
    end if;

    insert into public.blocks_players (
      battle_id, profile_id, family_id, slot, is_host)
    values (
      v_battle.id, v_profile.id, v_profile.family_id, v_slot, false);
  end if;

  update public.blocks_battles bb
  set expires_at = now() + interval '30 minutes'
  where bb.id = v_battle.id;

  return public.blocks_battle_state_json(v_battle.id);
end;
$$;

-- Countdown starts when at least two players joined and all are ready.
create or replace function public.set_blocks_ready(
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
  v_battle public.blocks_battles;
  v_players integer;
  v_ready_players integer;
begin
  v_battle := public.lock_blocks_battle(p_battle_id);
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
    select 1 from public.blocks_players bp
    where bp.battle_id = v_battle.id
      and bp.profile_id = v_profile.id
      and bp.status in ('joined', 'ready')
  ) then
    raise exception using
      message = 'Δεν συμμετέχεις σε αυτή τη μάχη.',
      errcode = '42501', hint = 'not_a_player';
  end if;

  perform 1
  from public.blocks_players bp
  where bp.battle_id = v_battle.id
  order by bp.slot
  for update;

  update public.blocks_players bp
  set ready = p_ready,
      status = case when p_ready then 'ready' else 'joined' end
  where bp.battle_id = v_battle.id and bp.profile_id = v_profile.id;

  select count(*), count(*) filter (where bp.ready)
  into v_players, v_ready_players
  from public.blocks_players bp
  where bp.battle_id = v_battle.id and bp.status <> 'left';

  if v_players >= 2 and v_ready_players = v_players then
    perform public.start_blocks_countdown(v_battle.id);
  else
    update public.blocks_battles bb
    set status = 'waiting', starts_at = null,
        expires_at = now() + interval '30 minutes'
    where bb.id = v_battle.id;
  end if;

  return public.blocks_battle_state_json(v_battle.id);
end;
$$;

-- State for polling/realtime refresh. Participant-only, so the seed
-- (revealed from countdown) never reaches non-players.
create or replace function public.get_blocks_battle_state(p_battle_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
  v_battle public.blocks_battles;
begin
  v_battle := public.lock_blocks_battle(p_battle_id);
  if v_battle.id is null or v_battle.family_id <> v_profile.family_id then
    raise exception using
      message = 'Δεν βρέθηκε η μάχη.',
      errcode = 'P0002', hint = 'battle_not_found';
  end if;
  if not exists (
    select 1 from public.blocks_players bp
    where bp.battle_id = v_battle.id and bp.profile_id = v_profile.id
  ) then
    raise exception using
      message = 'Δεν συμμετέχεις σε αυτή τη μάχη.',
      errcode = '42501', hint = 'not_a_player';
  end if;
  return public.blocks_battle_state_json(v_battle.id);
end;
$$;

-- Shared validation for progress/finish. Flips an elapsed countdown to
-- 'playing' so the first report after the countdown starts the race.
create or replace function public.lock_blocks_player(
  p_battle_id uuid,
  p_profile_id uuid,
  p_family_id uuid
)
returns public.blocks_players
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_battle public.blocks_battles;
  v_me public.blocks_players;
  v_found boolean;
begin
  v_battle := public.lock_blocks_battle(p_battle_id);
  if v_battle.id is null or v_battle.family_id <> p_family_id then
    raise exception using
      message = 'Δεν βρέθηκε η μάχη.',
      errcode = 'P0002', hint = 'battle_not_found';
  end if;

  if v_battle.status = 'countdown' and now() >= v_battle.starts_at then
    update public.blocks_players bp
    set status = 'playing'
    where bp.battle_id = v_battle.id and bp.status = 'ready';
    update public.blocks_battles bb
    set status = 'playing'
    where bb.id = v_battle.id;
  end if;

  perform 1
  from public.blocks_players bp
  where bp.battle_id = v_battle.id
  order by bp.slot
  for update;

  select bp.* into v_me
  from public.blocks_players bp
  where bp.battle_id = v_battle.id and bp.profile_id = p_profile_id;
  v_found := found;
  if not v_found or v_me.status = 'left' then
    raise exception using
      message = 'Δεν συμμετέχεις σε αυτή τη μάχη.',
      errcode = '42501', hint = 'not_a_player';
  end if;
  return v_me;
end;
$$;

create or replace function public.report_blocks_progress(
  p_battle_id uuid,
  p_score integer,
  p_moves integer,
  p_units_cleared integer
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
  v_battle public.blocks_battles;
  v_me public.blocks_players;
begin
  v_me := public.lock_blocks_player(p_battle_id, v_profile.id, v_profile.family_id);
  select bb.* into v_battle
  from public.blocks_battles bb
  where bb.id = p_battle_id;

  if v_battle.status in ('finished', 'cancelled', 'expired')
     or v_me.status = 'finished' then
    return public.blocks_battle_state_json(v_battle.id);
  end if;
  if v_battle.status <> 'playing' or now() < v_battle.starts_at then
    raise exception using
      message = 'Η μάχη δεν έχει ξεκινήσει ακόμη.',
      errcode = 'P0001', hint = 'battle_not_started';
  end if;
  if p_score is null or p_score < 0 or p_score > 1000000
     or p_moves is null or p_moves < 0 or p_moves > 100000
     or p_units_cleared is null or p_units_cleared < 0
     or p_units_cleared > 10000 then
    raise exception using
      message = 'Μη έγκυρη πρόοδος.',
      errcode = '22023', hint = 'invalid_progress';
  end if;

  update public.blocks_players bp
  set status = 'playing',
      score = greatest(bp.score, p_score),
      moves = greatest(bp.moves, p_moves),
      units_cleared = greatest(bp.units_cleared, p_units_cleared)
  where bp.battle_id = v_battle.id and bp.profile_id = v_profile.id;

  return public.blocks_battle_state_json(v_battle.id);
end;
$$;

-- Game over for the caller: no tray piece fits. Final score stands;
-- ranking happens when everyone is finished/left.
create or replace function public.finish_blocks_battle(
  p_battle_id uuid,
  p_score integer,
  p_moves integer,
  p_units_cleared integer
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
  v_battle public.blocks_battles;
  v_me public.blocks_players;
  v_elapsed_ms bigint;
begin
  v_me := public.lock_blocks_player(p_battle_id, v_profile.id, v_profile.family_id);
  select bb.* into v_battle
  from public.blocks_battles bb
  where bb.id = p_battle_id;

  if v_me.status = 'finished'
     or v_battle.status in ('finished', 'cancelled', 'expired') then
    return public.blocks_battle_state_json(v_battle.id);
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
  if p_score is null or p_score < 0 or p_score > 1000000
     or p_moves is null or p_moves < 0 or p_moves > 100000
     or p_units_cleared is null or p_units_cleared < 0
     or p_units_cleared > 10000 then
    raise exception using
      message = 'Μη έγκυρη πρόοδος.',
      errcode = '22023', hint = 'invalid_progress';
  end if;

  v_elapsed_ms := greatest(0,
    floor(extract(epoch from (now() - v_battle.starts_at)) * 1000)::bigint);

  update public.blocks_players bp
  set status = 'finished', ready = false,
      score = greatest(bp.score, p_score),
      moves = greatest(bp.moves, p_moves),
      units_cleared = greatest(bp.units_cleared, p_units_cleared),
      elapsed_ms = v_elapsed_ms,
      finished_at = now()
  where bp.battle_id = v_battle.id and bp.profile_id = v_profile.id;

  perform public.finalize_blocks_battle_if_resolved(v_battle.id);

  return public.blocks_battle_state_json(v_battle.id);
end;
$$;

-- Leaving the lobby deletes the row and passes host; leaving during
-- countdown/play marks 'left' (score stands, ranked after the rest).
-- A finished player keeps their result.
create or replace function public.leave_blocks_battle(p_battle_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
  v_battle public.blocks_battles;
  v_me public.blocks_players;
  v_found boolean;
  v_players integer;
  v_ready_players integer;
  v_new_host uuid;
  v_has_progress boolean;
begin
  v_battle := public.lock_blocks_battle(p_battle_id);
  if v_battle.id is null or v_battle.family_id <> v_profile.family_id then
    raise exception using
      message = 'Δεν βρέθηκε η μάχη.',
      errcode = 'P0002', hint = 'battle_not_found';
  end if;

  perform 1
  from public.blocks_players bp
  where bp.battle_id = v_battle.id
  order by bp.slot
  for update;

  select bp.* into v_me
  from public.blocks_players bp
  where bp.battle_id = v_battle.id and bp.profile_id = v_profile.id;
  v_found := found;
  if not v_found then
    raise exception using
      message = 'Δεν συμμετέχεις σε αυτή τη μάχη.',
      errcode = '42501', hint = 'not_a_player';
  end if;
  if v_battle.status in ('finished', 'cancelled', 'expired')
     or v_me.status in ('left', 'finished') then
    return public.blocks_battle_state_json(v_battle.id);
  end if;

  if v_battle.status = 'waiting' then
    delete from public.blocks_players bp
    where bp.battle_id = v_battle.id and bp.profile_id = v_profile.id;

    select bp.profile_id into v_new_host
    from public.blocks_players bp
    where bp.battle_id = v_battle.id and bp.status <> 'left'
    order by bp.slot
    limit 1;

    if v_new_host is null then
      update public.blocks_battles bb
      set status = 'cancelled', starts_at = null
      where bb.id = v_battle.id;
      return public.blocks_battle_state_json(v_battle.id);
    end if;

    if v_me.is_host then
      update public.blocks_players bp
      set is_host = true
      where bp.battle_id = v_battle.id and bp.profile_id = v_new_host;
      update public.blocks_battles bb
      set created_by = v_new_host
      where bb.id = v_battle.id;
    end if;

    select count(*), count(*) filter (where bp.ready)
    into v_players, v_ready_players
    from public.blocks_players bp
    where bp.battle_id = v_battle.id and bp.status <> 'left';

    if v_players >= 2 and v_ready_players = v_players then
      perform public.start_blocks_countdown(v_battle.id);
    else
      update public.blocks_battles bb
      set status = 'waiting', starts_at = null,
          expires_at = now() + interval '30 minutes'
      where bb.id = v_battle.id;
    end if;

    return public.blocks_battle_state_json(v_battle.id);
  end if;

  -- Countdown or playing.
  update public.blocks_players bp
  set status = 'left', ready = false, is_host = false,
      elapsed_ms = coalesce(bp.elapsed_ms, greatest(0,
        floor(extract(epoch from (now() - v_battle.starts_at)) * 1000)::bigint)),
      finished_at = coalesce(bp.finished_at, now())
  where bp.battle_id = v_battle.id and bp.profile_id = v_profile.id;

  select count(*) into v_players
  from public.blocks_players bp
  where bp.battle_id = v_battle.id and bp.status <> 'left';

  if v_players = 0 then
    select exists (
      select 1 from public.blocks_players bp
      where bp.battle_id = v_battle.id and bp.moves > 0
    ) into v_has_progress;
    if v_has_progress and v_battle.starts_at <= now() then
      perform public.finalize_blocks_battle_if_resolved(v_battle.id, true);
    else
      update public.blocks_battles bb
      set status = 'cancelled', starts_at = null
      where bb.id = v_battle.id;
    end if;
    return public.blocks_battle_state_json(v_battle.id);
  end if;

  if v_me.is_host then
    select bp.profile_id into v_new_host
    from public.blocks_players bp
    where bp.battle_id = v_battle.id and bp.status <> 'left'
    order by bp.slot
    limit 1;
    update public.blocks_players bp
    set is_host = true
    where bp.battle_id = v_battle.id and bp.profile_id = v_new_host;
    update public.blocks_battles bb
    set created_by = v_new_host
    where bb.id = v_battle.id;
  end if;

  if v_battle.status = 'countdown' and now() < v_battle.starts_at
     and v_players < 2 then
    update public.blocks_battles bb
    set status = 'waiting', starts_at = null,
        expires_at = now() + interval '30 minutes'
    where bb.id = v_battle.id;
    update public.blocks_players bp
    set status = case when bp.ready then 'ready' else 'joined' end
    where bp.battle_id = v_battle.id and bp.status <> 'left';
    return public.blocks_battle_state_json(v_battle.id);
  end if;

  perform public.finalize_blocks_battle_if_resolved(v_battle.id);

  return public.blocks_battle_state_json(v_battle.id);
end;
$$;

-- Rematch: same difficulty, fresh secret seed/code, previous non-left
-- participants who are not in another active battle pre-joined,
-- caller host, nobody ready. Idempotent while a live rematch exists.
create or replace function public.rematch_blocks_battle(p_battle_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
  v_old public.blocks_battles;
  v_new public.blocks_battles;
  v_existing_id uuid;
  v_attempt integer;
  v_constraint text;
  v_participant uuid;
  v_slot smallint := 0;
begin
  v_old := public.lock_blocks_battle(p_battle_id);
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
    select 1 from public.blocks_players bp
    where bp.battle_id = v_old.id
      and bp.profile_id = v_profile.id
      and bp.status <> 'left'
  ) then
    raise exception using
      message = 'Δεν συμμετείχες σε αυτή τη μάχη.',
      errcode = '42501', hint = 'not_a_player';
  end if;

  select bb.id into v_existing_id
  from public.blocks_battles bb
  where bb.rematch_of = v_old.id
    and bb.status in ('waiting', 'countdown', 'playing')
  limit 1;
  if v_existing_id is not null then
    return public.blocks_battle_state_json(v_existing_id);
  end if;

  for v_participant in
    select bp.profile_id
    from public.blocks_players bp
    where bp.battle_id = v_old.id and bp.status <> 'left'
  loop
    perform public.expire_stale_battles_all_games(v_participant);
  end loop;
  perform public.assert_not_in_active_blocks_battle(v_profile.id);

  for v_attempt in 1 .. 10 loop
    begin
      insert into public.blocks_battles (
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
      if v_constraint = 'blocks_battles_rematch_active_unique' then
        select bb.id into v_existing_id
        from public.blocks_battles bb
        where bb.rematch_of = v_old.id
          and bb.status in ('waiting', 'countdown', 'playing')
        limit 1;
        if v_existing_id is not null then
          return public.blocks_battle_state_json(v_existing_id);
        end if;
        raise;
      elsif v_constraint <> 'blocks_battles_code_active_unique'
            or v_attempt = 10 then
        raise;
      end if;
    end;
  end loop;

  insert into public.blocks_secrets (battle_id, family_id, seed)
  values (v_new.id, v_old.family_id, public.generate_battle_seed());

  -- Caller first (host), then the rest in old slot order; anyone who
  -- meanwhile joined another active battle is left out.
  for v_participant in
    select bp.profile_id
    from public.blocks_players bp
    where bp.battle_id = v_old.id and bp.status <> 'left'
    order by case when bp.profile_id = v_profile.id then 0 else 1 end, bp.slot
  loop
    begin
      perform public.assert_not_in_active_blocks_battle(
        v_participant, v_new.id);
    exception when others then
      continue;
    end;
    v_slot := v_slot + 1;
    insert into public.blocks_players (
      battle_id, profile_id, family_id, slot, is_host)
    values (
      v_new.id, v_participant, v_old.family_id, v_slot,
      v_participant = v_profile.id);
  end loop;

  return public.blocks_battle_state_json(v_new.id);
end;
$$;

create or replace function public.expire_blocks_battle(p_battle_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
  v_battle public.blocks_battles;
begin
  v_battle := public.lock_blocks_battle(p_battle_id);
  if v_battle.id is null or v_battle.family_id <> v_profile.family_id then
    raise exception using
      message = 'Δεν βρέθηκε η μάχη.',
      errcode = 'P0002', hint = 'battle_not_found';
  end if;
  if not exists (
    select 1 from public.blocks_players bp
    where bp.battle_id = v_battle.id and bp.profile_id = v_profile.id
  ) then
    raise exception using
      message = 'Δεν συμμετέχεις σε αυτή τη μάχη.',
      errcode = '42501', hint = 'not_a_player';
  end if;
  return public.blocks_battle_state_json(v_battle.id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Row Level Security: battles/players read-only for own family;
-- secrets get NO client policies at all.
-- ---------------------------------------------------------------------------

alter table public.blocks_battles enable row level security;
alter table public.blocks_players enable row level security;
alter table public.blocks_secrets enable row level security;

drop policy if exists blocks_battles_select_family on public.blocks_battles;
create policy blocks_battles_select_family on public.blocks_battles
  for select to authenticated
  using (family_id = public.current_family_id());

drop policy if exists blocks_players_select_family on public.blocks_players;
create policy blocks_players_select_family on public.blocks_players
  for select to authenticated
  using (family_id = public.current_family_id());

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

revoke all on table
  public.blocks_battles, public.blocks_players, public.blocks_secrets
from public, anon, authenticated;

grant select on public.blocks_battles to authenticated;
grant select on public.blocks_players to authenticated;
-- blocks_secrets: deliberately no client grant.

grant all on table
  public.blocks_battles, public.blocks_players, public.blocks_secrets
to service_role;

revoke execute on function
  public.derive_family_from_blocks_battle(),
  public.blocks_battle_state_json(uuid),
  public.finalize_blocks_battle_if_resolved(uuid, boolean),
  public.lock_blocks_battle(uuid),
  public.lock_blocks_player(uuid, uuid, uuid),
  public.expire_stale_blocks_battles_for_profile(uuid),
  public.expire_stale_battles_all_games(uuid),
  public.start_blocks_countdown(uuid),
  public.assert_not_in_active_blocks_battle(uuid, uuid),
  public.assert_not_in_active_battle(uuid, uuid),
  public.assert_not_in_active_battle_battle(uuid, uuid),
  public.assert_not_in_active_spot_battle(uuid, uuid),
  public.assert_not_in_active_draw_battle(uuid, uuid),
  public.assert_not_in_active_arrows_battle(uuid, uuid),
  public.assert_not_in_active_quiz_battle(uuid, uuid),
  public.assert_not_in_active_lingo_battle(uuid, uuid),
  public.create_blocks_battle(text),
  public.join_blocks_battle(text),
  public.set_blocks_ready(uuid, boolean),
  public.get_blocks_battle_state(uuid),
  public.report_blocks_progress(uuid, integer, integer, integer),
  public.finish_blocks_battle(uuid, integer, integer, integer),
  public.leave_blocks_battle(uuid),
  public.rematch_blocks_battle(uuid),
  public.expire_blocks_battle(uuid)
from public, anon, authenticated;

grant execute on function
  public.create_blocks_battle(text),
  public.join_blocks_battle(text),
  public.set_blocks_ready(uuid, boolean),
  public.get_blocks_battle_state(uuid),
  public.report_blocks_progress(uuid, integer, integer, integer),
  public.finish_blocks_battle(uuid, integer, integer, integer),
  public.leave_blocks_battle(uuid),
  public.rematch_blocks_battle(uuid),
  public.expire_blocks_battle(uuid)
to authenticated;

-- ---------------------------------------------------------------------------
-- Realtime (battles/players only; never secrets)
-- ---------------------------------------------------------------------------

alter table public.blocks_battles replica identity full;
alter table public.blocks_players replica identity full;

do $$
declare
  v_table text;
begin
  if exists (
    select 1 from pg_catalog.pg_publication
    where pubname = 'supabase_realtime'
  ) then
    foreach v_table in array array[
      'blocks_battles', 'blocks_players'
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
