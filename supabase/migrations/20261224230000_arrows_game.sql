-- «🏹 Βέλη» (arrow-escape puzzle): family battle for 2-4 players.
--
-- Builds on the previous migrations; reuses require_current_profile(),
-- generate_battle_code(), generate_battle_seed(), set_updated_at() and
-- current_family_id() from there.
--
-- Game model (mirrors the tile battle's ranking):
--   * One server seed + level for everyone, so every client generates
--     the identical arrow board (src/arrows/engine.ts). total_arrows is
--     supplied by the creating client from the deterministic level
--     parameters and only used to bound progress reports.
--   * Progress (arrows cleared/remaining, hearts, moves) is
--     client-reported within the family trust model, like the tile
--     battle; server timestamps decide finish order.
--   * Finishers are ranked by finish order (first finisher is rank 1
--     and the winner); the battle stays 'playing' until every
--     participant is finished/failed/left. Failed/left players rank
--     after finishers by arrows cleared, then hearts, then elapsed.
--     If nobody finishes, winner_profile_id stays null (draw).
--   * Lazy expiry: a started battle past expires_at with any resolved
--     player or reported progress is finalized with the current
--     ranking instead of expiring; anything else simply expires.
--   * Mutual exclusion across all four games: the assert functions of
--     the tile/spot/draw games are redefined below to also respect an
--     active arrows battle, and assert_not_in_active_arrows_battle()
--     checks all four.
--
-- Security model mirrors the other battles: RLS restricts reads to the
-- caller's family, clients get select only, and every write goes
-- through the security-definer RPCs at the bottom of this file.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table if not exists public.arrows_battles (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families (id) on delete cascade,
  code text not null check (code ~ '^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$'),
  level smallint not null default 5 check (level between 1 and 30),
  -- Non-negative 31-bit seed so the client can use it directly.
  seed bigint not null check (seed between 0 and 2147483647),
  total_arrows integer not null check (total_arrows between 1 and 81),
  status text not null default 'waiting' check (status in (
    'waiting', 'countdown', 'playing',
    'finished', 'cancelled', 'expired'
  )),
  created_by uuid not null references public.profiles (id) on delete cascade,
  starts_at timestamptz,
  finished_at timestamptz,
  winner_profile_id uuid references public.profiles (id) on delete set null,
  rematch_of uuid references public.arrows_battles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '30 minutes')
);

create unique index if not exists arrows_battles_code_active_unique
  on public.arrows_battles (code)
  where status in ('waiting', 'countdown', 'playing');

create unique index if not exists arrows_battles_rematch_active_unique
  on public.arrows_battles (rematch_of)
  where rematch_of is not null
    and status in ('waiting', 'countdown', 'playing');

create table if not exists public.arrows_players (
  battle_id uuid not null references public.arrows_battles (id) on delete cascade,
  profile_id uuid not null references public.profiles (id) on delete cascade,
  family_id uuid not null references public.families (id) on delete cascade,
  slot smallint not null check (slot between 1 and 4),
  is_host boolean not null default false,
  ready boolean not null default false,
  status text not null default 'joined' check (status in (
    'joined', 'ready', 'playing', 'finished', 'failed', 'left'
  )),
  arrows_cleared integer not null default 0 check (arrows_cleared >= 0),
  arrows_remaining integer not null default 0 check (arrows_remaining >= 0),
  hearts smallint not null default 3 check (hearts between 0 and 3),
  moves integer not null default 0 check (moves >= 0),
  elapsed_ms bigint check (elapsed_ms is null or elapsed_ms >= 0),
  finished_at timestamptz,
  rank smallint check (rank is null or rank between 1 and 4),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (battle_id, profile_id),
  unique (battle_id, slot)
);

create unique index if not exists arrows_players_one_host_unique
  on public.arrows_players (battle_id)
  where is_host;

create index if not exists arrows_battles_family_status_idx
  on public.arrows_battles (family_id, status, created_at desc);
create index if not exists arrows_players_profile_idx
  on public.arrows_players (profile_id);

-- ---------------------------------------------------------------------------
-- Triggers: timestamps and family consistency
-- ---------------------------------------------------------------------------

create or replace function public.derive_family_from_arrows_battle()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_battle_family_id uuid;
  v_profile_family_id uuid;
begin
  select ab.family_id into v_battle_family_id
  from public.arrows_battles ab
  where ab.id = new.battle_id;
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

drop trigger if exists arrows_battles_set_updated_at on public.arrows_battles;
create trigger arrows_battles_set_updated_at
  before update on public.arrows_battles
  for each row execute function public.set_updated_at();

drop trigger if exists arrows_players_derive_family on public.arrows_players;
create trigger arrows_players_derive_family
  before insert or update on public.arrows_players
  for each row execute function public.derive_family_from_arrows_battle();

drop trigger if exists arrows_players_set_updated_at on public.arrows_players;
create trigger arrows_players_set_updated_at
  before update on public.arrows_players
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Internal helpers (not granted to clients)
-- ---------------------------------------------------------------------------

-- Uniform battle payload: { "battle": {...}, "players": [...] }.
create or replace function public.arrows_battle_state_json(p_battle_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'battle', to_jsonb(ab),
    'players', coalesce((
      select jsonb_agg(to_jsonb(ap) order by ap.slot)
      from public.arrows_players ap
      where ap.battle_id = ab.id
    ), '[]'::jsonb)
  )
  from public.arrows_battles ab
  where ab.id = p_battle_id
$$;

-- Finalizes when every participant is finished/failed/left (or with
-- p_force, on expiry). Finishers keep finish order; the rest rank by
-- arrows cleared, hearts, elapsed. Callers hold the battle row lock.
create or replace function public.finalize_arrows_battle_if_resolved(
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
  v_battle public.arrows_battles;
  v_found boolean;
  v_unresolved integer;
  v_winner uuid;
begin
  select ab.* into v_battle
  from public.arrows_battles ab
  where ab.id = p_battle_id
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
  from public.arrows_players ap
  where ap.battle_id = v_battle.id
  order by ap.slot
  for update;

  select count(*) into v_unresolved
  from public.arrows_players ap
  where ap.battle_id = v_battle.id
    and ap.status in ('joined', 'ready', 'playing');

  if v_unresolved > 0 and not p_force then
    return false;
  end if;

  if v_unresolved > 0 then
    update public.arrows_players ap
    set status = 'left',
        ready = false,
        elapsed_ms = coalesce(ap.elapsed_ms, greatest(0,
          floor(extract(epoch from (now() - v_battle.starts_at)) * 1000)::bigint)),
        finished_at = coalesce(ap.finished_at, now())
    where ap.battle_id = v_battle.id
      and ap.status in ('joined', 'ready', 'playing');
  end if;

  with ranked as (
    select
      ap.profile_id,
      row_number() over (
        order by
          case when ap.status = 'finished' then 0 else 1 end,
          case when ap.status = 'finished' then ap.finished_at end asc nulls last,
          case when ap.status = 'finished' then ap.elapsed_ms end asc nulls last,
          ap.arrows_cleared desc,
          ap.hearts desc,
          ap.elapsed_ms asc nulls last,
          ap.finished_at asc nulls last,
          ap.slot asc
      )::smallint as computed_rank
    from public.arrows_players ap
    where ap.battle_id = v_battle.id
  )
  update public.arrows_players ap
  set rank = ranked.computed_rank
  from ranked
  where ap.battle_id = v_battle.id
    and ap.profile_id = ranked.profile_id;

  select ap.profile_id into v_winner
  from public.arrows_players ap
  where ap.battle_id = v_battle.id
    and ap.status = 'finished'
    and ap.rank = 1;

  update public.arrows_battles ab
  set status = 'finished',
      winner_profile_id = v_winner,
      finished_at = coalesce(ab.finished_at, now())
  where ab.id = v_battle.id;

  return true;
end;
$$;

-- Locks the battle row and lazily expires/finalizes past its deadline.
create or replace function public.lock_arrows_battle(p_battle_id uuid)
returns public.arrows_battles
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_battle public.arrows_battles;
  v_found boolean;
  v_has_progress boolean;
begin
  select ab.* into v_battle
  from public.arrows_battles ab
  where ab.id = p_battle_id
  for update;
  v_found := found;
  if not v_found then
    return null;
  end if;
  if v_battle.status in ('waiting', 'countdown', 'playing')
     and v_battle.expires_at <= now() then
    select exists (
      select 1 from public.arrows_players ap
      where ap.battle_id = v_battle.id
        and (ap.status in ('finished', 'failed', 'left')
             or ap.arrows_cleared > 0)
    ) into v_has_progress;
    if v_battle.status in ('countdown', 'playing')
       and v_battle.starts_at is not null
       and v_battle.starts_at <= now()
       and v_has_progress then
      perform public.finalize_arrows_battle_if_resolved(v_battle.id, true);
    else
      update public.arrows_battles ab
      set status = 'expired'
      where ab.id = v_battle.id;
      update public.arrows_players ap
      set ready = false
      where ap.battle_id = v_battle.id;
    end if;
    select ab.* into v_battle
    from public.arrows_battles ab
    where ab.id = p_battle_id;
  end if;
  return v_battle;
end;
$$;

create or replace function public.expire_stale_arrows_battles_for_profile(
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
    select ab.id
    from public.arrows_battles ab
    where ab.status in ('waiting', 'countdown', 'playing')
      and ab.expires_at <= now()
      and exists (
        select 1
        from public.arrows_players ap
        where ap.battle_id = ab.id and ap.profile_id = p_profile_id
      )
    order by ab.id
  loop
    perform public.lock_arrows_battle(v_battle_id);
  end loop;
end;
$$;

-- Mutual exclusion across all four games. Cross-game checks ignore
-- battles past expiry (they finalize/expire on next touch).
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
    from public.arrows_players ap
    join public.arrows_battles ab on ab.id = ap.battle_id
    where ap.profile_id = p_profile_id
      and ap.status in ('joined', 'ready', 'playing')
      and ab.status in ('waiting', 'countdown', 'playing')
      and (p_except_battle_id is null or ab.id <> p_except_battle_id)
  ) or exists (
    select 1
    from public.battle_players bp
    join public.battles b on b.id = bp.battle_id
    where bp.profile_id = p_profile_id
      and bp.status in ('joined', 'ready', 'playing')
      and b.status in ('waiting', 'ready', 'countdown', 'playing')
      and b.expires_at > now()
  ) or exists (
    select 1
    from public.spot_players sp
    join public.spot_battles sb on sb.id = sp.battle_id
    where sp.profile_id = p_profile_id
      and sp.status in ('joined', 'ready', 'playing')
      and sb.status in ('waiting', 'countdown', 'playing')
      and sb.expires_at > now()
  ) or exists (
    select 1
    from public.draw_players dp
    join public.draw_battles db on db.id = dp.battle_id
    where dp.profile_id = p_profile_id
      and dp.status in ('joined', 'ready', 'playing')
      and db.status in ('waiting', 'countdown', 'playing')
      and db.expires_at > now()
  ) then
    raise exception using
      message = 'Είσαι ήδη σε μια ενεργή μάχη. Βγες από αυτήν πρώτα.',
      errcode = 'P0001', hint = 'already_in_battle';
  end if;
end;
$$;

-- Redefined so the tile/spot/draw games also respect an active arrows
-- battle (mutual exclusion in every direction).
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
  ) or exists (
    select 1
    from public.spot_players sp
    join public.spot_battles sb on sb.id = sp.battle_id
    where sp.profile_id = p_profile_id
      and sp.status in ('joined', 'ready', 'playing')
      and sb.status in ('waiting', 'countdown', 'playing')
      and sb.expires_at > now()
  ) or exists (
    select 1
    from public.draw_players dp
    join public.draw_battles db on db.id = dp.battle_id
    where dp.profile_id = p_profile_id
      and dp.status in ('joined', 'ready', 'playing')
      and db.status in ('waiting', 'countdown', 'playing')
      and db.expires_at > now()
  ) or exists (
    select 1
    from public.arrows_players ap
    join public.arrows_battles ab on ab.id = ap.battle_id
    where ap.profile_id = p_profile_id
      and ap.status in ('joined', 'ready', 'playing')
      and ab.status in ('waiting', 'countdown', 'playing')
      and ab.expires_at > now()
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
    from public.spot_players sp
    join public.spot_battles sb on sb.id = sp.battle_id
    where sp.profile_id = p_profile_id
      and sp.status in ('joined', 'ready', 'playing')
      and sb.status in ('waiting', 'countdown', 'playing')
      and (p_except_battle_id is null or sb.id <> p_except_battle_id)
  ) or exists (
    select 1
    from public.battle_players bp
    join public.battles b on b.id = bp.battle_id
    where bp.profile_id = p_profile_id
      and bp.status in ('joined', 'ready', 'playing')
      and b.status in ('waiting', 'ready', 'countdown', 'playing')
      and b.expires_at > now()
  ) or exists (
    select 1
    from public.draw_players dp
    join public.draw_battles db on db.id = dp.battle_id
    where dp.profile_id = p_profile_id
      and dp.status in ('joined', 'ready', 'playing')
      and db.status in ('waiting', 'countdown', 'playing')
      and db.expires_at > now()
  ) or exists (
    select 1
    from public.arrows_players ap
    join public.arrows_battles ab on ab.id = ap.battle_id
    where ap.profile_id = p_profile_id
      and ap.status in ('joined', 'ready', 'playing')
      and ab.status in ('waiting', 'countdown', 'playing')
      and ab.expires_at > now()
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
    from public.draw_players dp
    join public.draw_battles db on db.id = dp.battle_id
    where dp.profile_id = p_profile_id
      and dp.status in ('joined', 'ready', 'playing')
      and db.status in ('waiting', 'countdown', 'playing')
      and (p_except_battle_id is null or db.id <> p_except_battle_id)
  ) or exists (
    select 1
    from public.battle_players bp
    join public.battles b on b.id = bp.battle_id
    where bp.profile_id = p_profile_id
      and bp.status in ('joined', 'ready', 'playing')
      and b.status in ('waiting', 'ready', 'countdown', 'playing')
      and b.expires_at > now()
  ) or exists (
    select 1
    from public.spot_players sp
    join public.spot_battles sb on sb.id = sp.battle_id
    where sp.profile_id = p_profile_id
      and sp.status in ('joined', 'ready', 'playing')
      and sb.status in ('waiting', 'countdown', 'playing')
      and sb.expires_at > now()
  ) or exists (
    select 1
    from public.arrows_players ap
    join public.arrows_battles ab on ab.id = ap.battle_id
    where ap.profile_id = p_profile_id
      and ap.status in ('joined', 'ready', 'playing')
      and ab.status in ('waiting', 'countdown', 'playing')
      and ab.expires_at > now()
  ) then
    raise exception using
      message = 'Είσαι ήδη σε μια ενεργή μάχη. Βγες από αυτήν πρώτα.',
      errcode = 'P0001', hint = 'already_in_battle';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPCs. All return arrows_battle_state_json(). Greek error messages
-- with stable hints, like the other games.
-- ---------------------------------------------------------------------------

create or replace function public.create_arrows_battle(
  p_level integer default 5,
  p_total_arrows integer default 16
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
  v_battle public.arrows_battles;
  v_attempt integer;
  v_constraint text;
begin
  if p_level is null or p_level < 1 or p_level > 30
     or p_total_arrows is null or p_total_arrows < 1 or p_total_arrows > 81 then
    raise exception using
      message = 'Μη έγκυρο επίπεδο μάχης.',
      errcode = '22023', hint = 'invalid_level';
  end if;

  perform public.expire_stale_arrows_battles_for_profile(v_profile.id);
  perform public.expire_stale_draw_battles_for_profile(v_profile.id);
  perform public.expire_stale_spot_battles_for_profile(v_profile.id);
  perform public.expire_stale_battles_for_profile(v_profile.id);
  perform public.assert_not_in_active_arrows_battle(v_profile.id);

  for v_attempt in 1 .. 10 loop
    begin
      insert into public.arrows_battles (
        family_id, code, level, seed, total_arrows, created_by)
      values (
        v_profile.family_id,
        public.generate_battle_code(),
        p_level::smallint,
        public.generate_battle_seed(),
        p_total_arrows,
        v_profile.id
      )
      returning * into v_battle;
      exit;
    exception when unique_violation then
      get stacked diagnostics v_constraint = constraint_name;
      if v_constraint <> 'arrows_battles_code_active_unique'
         or v_attempt = 10 then
        raise;
      end if;
    end;
  end loop;

  insert into public.arrows_players (
    battle_id, profile_id, family_id, slot, is_host, arrows_remaining)
  values (
    v_battle.id, v_profile.id, v_profile.family_id, 1, true,
    v_battle.total_arrows);

  return public.arrows_battle_state_json(v_battle.id);
end;
$$;

create or replace function public.join_arrows_battle(p_code text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
  v_code text := upper(regexp_replace(coalesce(p_code, ''), '[\s-]', '', 'g'));
  v_battle public.arrows_battles;
  v_battle_id uuid;
  v_me public.arrows_players;
  v_found boolean;
  v_active_players integer;
  v_slot smallint;
begin
  if v_code !~ '^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$' then
    raise exception using
      message = 'Μη έγκυρος κωδικός μάχης.',
      errcode = '22023', hint = 'invalid_battle_code';
  end if;

  select ab.id into v_battle_id
  from public.arrows_battles ab
  where ab.code = v_code
    and ab.family_id = v_profile.family_id
    and ab.status in ('waiting', 'countdown', 'playing')
  order by ab.created_at desc
  limit 1;
  if v_battle_id is null then
    raise exception using
      message = 'Δεν βρέθηκε ενεργή μάχη με αυτόν τον κωδικό.',
      errcode = 'P0002', hint = 'battle_not_found';
  end if;

  v_battle := public.lock_arrows_battle(v_battle_id);

  perform public.expire_stale_arrows_battles_for_profile(v_profile.id);
  perform public.expire_stale_draw_battles_for_profile(v_profile.id);
  perform public.expire_stale_spot_battles_for_profile(v_profile.id);
  perform public.expire_stale_battles_for_profile(v_profile.id);
  perform public.assert_not_in_active_arrows_battle(v_profile.id, v_battle.id);

  perform 1
  from public.arrows_players ap
  where ap.battle_id = v_battle.id
  order by ap.slot
  for update;

  select ap.* into v_me
  from public.arrows_players ap
  where ap.battle_id = v_battle.id and ap.profile_id = v_profile.id;
  v_found := found;

  if v_found and v_me.status <> 'left' then
    return public.arrows_battle_state_json(v_battle.id);
  end if;

  if v_battle.status <> 'waiting' then
    raise exception using
      message = 'Η μάχη δεν δέχεται πλέον παίκτες.',
      errcode = 'P0001', hint = 'battle_not_joinable';
  end if;

  select count(*) into v_active_players
  from public.arrows_players ap
  where ap.battle_id = v_battle.id and ap.status <> 'left';
  if v_active_players >= 4 then
    raise exception using
      message = 'Η μάχη έχει ήδη τέσσερις παίκτες.',
      errcode = 'P0001', hint = 'battle_full';
  end if;

  if v_found then
    update public.arrows_players ap
    set status = 'joined', ready = false, is_host = false, rank = null,
        arrows_cleared = 0, arrows_remaining = v_battle.total_arrows,
        hearts = 3, moves = 0, elapsed_ms = null, finished_at = null
    where ap.battle_id = v_battle.id and ap.profile_id = v_profile.id;
  else
    delete from public.arrows_players ap
    where ap.battle_id = v_battle.id and ap.status = 'left';

    select min(candidate.slot)::smallint into v_slot
    from generate_series(1, 4) as candidate(slot)
    where not exists (
      select 1 from public.arrows_players ap
      where ap.battle_id = v_battle.id and ap.slot = candidate.slot
    );
    if v_slot is null then
      raise exception using
        message = 'Η μάχη έχει ήδη τέσσερις παίκτες.',
        errcode = 'P0001', hint = 'battle_full';
    end if;

    insert into public.arrows_players (
      battle_id, profile_id, family_id, slot, is_host, arrows_remaining)
    values (
      v_battle.id, v_profile.id, v_profile.family_id, v_slot, false,
      v_battle.total_arrows);
  end if;

  update public.arrows_battles ab
  set expires_at = now() + interval '30 minutes'
  where ab.id = v_battle.id;

  return public.arrows_battle_state_json(v_battle.id);
end;
$$;

-- Countdown starts when at least two players joined and all are ready.
create or replace function public.set_arrows_ready(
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
  v_battle public.arrows_battles;
  v_players integer;
  v_ready_players integer;
begin
  v_battle := public.lock_arrows_battle(p_battle_id);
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
    select 1 from public.arrows_players ap
    where ap.battle_id = v_battle.id
      and ap.profile_id = v_profile.id
      and ap.status in ('joined', 'ready')
  ) then
    raise exception using
      message = 'Δεν συμμετέχεις σε αυτή τη μάχη.',
      errcode = '42501', hint = 'not_a_player';
  end if;

  perform 1
  from public.arrows_players ap
  where ap.battle_id = v_battle.id
  order by ap.slot
  for update;

  update public.arrows_players ap
  set ready = p_ready,
      status = case when p_ready then 'ready' else 'joined' end
  where ap.battle_id = v_battle.id and ap.profile_id = v_profile.id;

  select count(*), count(*) filter (where ap.ready)
  into v_players, v_ready_players
  from public.arrows_players ap
  where ap.battle_id = v_battle.id and ap.status <> 'left';

  if v_players >= 2 and v_ready_players = v_players then
    update public.arrows_players ap
    set status = 'ready'
    where ap.battle_id = v_battle.id and ap.status <> 'left';
    update public.arrows_battles ab
    set status = 'countdown',
        starts_at = now() + interval '5 seconds',
        expires_at = now() + interval '30 minutes'
    where ab.id = v_battle.id;
  else
    update public.arrows_battles ab
    set status = 'waiting', starts_at = null,
        expires_at = now() + interval '30 minutes'
    where ab.id = v_battle.id;
  end if;

  return public.arrows_battle_state_json(v_battle.id);
end;
$$;

-- Shared validation for progress/finish/fail. Returns the locked battle
-- and caller row via out parameters; flips an elapsed countdown to
-- 'playing' so the first report after the countdown starts the race.
create or replace function public.lock_arrows_player(
  p_battle_id uuid,
  p_profile_id uuid,
  p_family_id uuid
)
returns public.arrows_players
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_battle public.arrows_battles;
  v_me public.arrows_players;
  v_found boolean;
begin
  v_battle := public.lock_arrows_battle(p_battle_id);
  if v_battle.id is null or v_battle.family_id <> p_family_id then
    raise exception using
      message = 'Δεν βρέθηκε η μάχη.',
      errcode = 'P0002', hint = 'battle_not_found';
  end if;

  if v_battle.status = 'countdown' and now() >= v_battle.starts_at then
    update public.arrows_players ap
    set status = 'playing'
    where ap.battle_id = v_battle.id and ap.status = 'ready';
    update public.arrows_battles ab
    set status = 'playing'
    where ab.id = v_battle.id;
  end if;

  perform 1
  from public.arrows_players ap
  where ap.battle_id = v_battle.id
  order by ap.slot
  for update;

  select ap.* into v_me
  from public.arrows_players ap
  where ap.battle_id = v_battle.id and ap.profile_id = p_profile_id;
  v_found := found;
  if not v_found or v_me.status = 'left' then
    raise exception using
      message = 'Δεν συμμετέχεις σε αυτή τη μάχη.',
      errcode = '42501', hint = 'not_a_player';
  end if;
  return v_me;
end;
$$;

create or replace function public.report_arrows_progress(
  p_battle_id uuid,
  p_arrows_cleared integer,
  p_hearts integer,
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
  v_battle public.arrows_battles;
  v_me public.arrows_players;
begin
  v_me := public.lock_arrows_player(p_battle_id, v_profile.id, v_profile.family_id);
  select ab.* into v_battle
  from public.arrows_battles ab
  where ab.id = p_battle_id;

  if v_battle.status in ('finished', 'cancelled', 'expired')
     or v_me.status in ('finished', 'failed') then
    return public.arrows_battle_state_json(v_battle.id);
  end if;
  if v_battle.status <> 'playing' or now() < v_battle.starts_at then
    raise exception using
      message = 'Η μάχη δεν έχει ξεκινήσει ακόμη.',
      errcode = 'P0001', hint = 'battle_not_started';
  end if;
  if p_arrows_cleared is null or p_arrows_cleared < 0
     or p_arrows_cleared > v_battle.total_arrows
     or p_hearts is null or p_hearts < 0 or p_hearts > 3
     or p_moves is null or p_moves < 0 then
    raise exception using
      message = 'Μη έγκυρη πρόοδος.',
      errcode = '22023', hint = 'invalid_progress';
  end if;

  update public.arrows_players ap
  set status = 'playing',
      arrows_cleared = greatest(ap.arrows_cleared, p_arrows_cleared),
      arrows_remaining = v_battle.total_arrows
        - greatest(ap.arrows_cleared, p_arrows_cleared),
      hearts = least(ap.hearts, p_hearts::smallint),
      moves = greatest(ap.moves, p_moves)
  where ap.battle_id = v_battle.id and ap.profile_id = v_profile.id;

  return public.arrows_battle_state_json(v_battle.id);
end;
$$;

create or replace function public.finish_arrows_battle(
  p_battle_id uuid,
  p_arrows_cleared integer,
  p_hearts integer,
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
  v_battle public.arrows_battles;
  v_me public.arrows_players;
  v_elapsed_ms bigint;
  v_finish_rank smallint;
begin
  v_me := public.lock_arrows_player(p_battle_id, v_profile.id, v_profile.family_id);
  select ab.* into v_battle
  from public.arrows_battles ab
  where ab.id = p_battle_id;

  if v_me.status = 'finished' then
    return public.arrows_battle_state_json(v_battle.id);
  end if;
  if v_battle.status in ('finished', 'cancelled', 'expired') then
    return public.arrows_battle_state_json(v_battle.id);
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
  if p_arrows_cleared is null or p_arrows_cleared < v_battle.total_arrows
     or p_hearts is null or p_hearts < 0 or p_hearts > 3
     or p_moves is null or p_moves < 0 then
    raise exception using
      message = 'Υπάρχουν ακόμη βέλη στην πίστα.',
      errcode = 'P0001', hint = 'arrows_remaining';
  end if;

  v_elapsed_ms := greatest(0,
    floor(extract(epoch from (now() - v_battle.starts_at)) * 1000)::bigint);

  select (count(*) + 1)::smallint into v_finish_rank
  from public.arrows_players ap
  where ap.battle_id = v_battle.id and ap.status = 'finished';

  update public.arrows_players ap
  set status = 'finished', ready = false,
      rank = v_finish_rank,
      arrows_cleared = v_battle.total_arrows,
      arrows_remaining = 0,
      hearts = least(ap.hearts, p_hearts::smallint),
      moves = greatest(ap.moves, p_moves),
      elapsed_ms = v_elapsed_ms,
      finished_at = now()
  where ap.battle_id = v_battle.id and ap.profile_id = v_profile.id;

  update public.arrows_battles ab
  set status = 'playing',
      winner_profile_id = case
        when v_finish_rank = 1 then v_profile.id
        else ab.winner_profile_id
      end
  where ab.id = v_battle.id;

  perform public.finalize_arrows_battle_if_resolved(v_battle.id);

  return public.arrows_battle_state_json(v_battle.id);
end;
$$;

create or replace function public.fail_arrows_battle(
  p_battle_id uuid,
  p_arrows_cleared integer,
  p_arrows_remaining integer,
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
  v_battle public.arrows_battles;
  v_me public.arrows_players;
  v_elapsed_ms bigint;
begin
  v_me := public.lock_arrows_player(p_battle_id, v_profile.id, v_profile.family_id);
  select ab.* into v_battle
  from public.arrows_battles ab
  where ab.id = p_battle_id;

  if v_me.status = 'failed'
     or v_battle.status in ('finished', 'cancelled', 'expired') then
    return public.arrows_battle_state_json(v_battle.id);
  end if;
  if v_battle.status <> 'playing' or now() < v_battle.starts_at then
    raise exception using
      message = 'Η μάχη δεν έχει ξεκινήσει ακόμη.',
      errcode = 'P0001', hint = 'battle_not_started';
  end if;
  if v_me.status not in ('ready', 'playing') then
    raise exception using
      message = 'Δεν μπορείς να δηλώσεις αποτυχία σε αυτή τη μάχη.',
      errcode = 'P0001', hint = 'player_not_playing';
  end if;
  if p_arrows_cleared is null or p_arrows_cleared < 0
     or p_arrows_cleared > v_battle.total_arrows
     or p_arrows_remaining is null or p_arrows_remaining < 0
     or p_arrows_remaining > v_battle.total_arrows
     or p_moves is null or p_moves < 0 then
    raise exception using
      message = 'Μη έγκυρη πρόοδος.',
      errcode = '22023', hint = 'invalid_progress';
  end if;

  v_elapsed_ms := greatest(0,
    floor(extract(epoch from (now() - v_battle.starts_at)) * 1000)::bigint);

  update public.arrows_players ap
  set status = 'failed', ready = false,
      arrows_cleared = greatest(ap.arrows_cleared, p_arrows_cleared),
      arrows_remaining = p_arrows_remaining,
      hearts = 0,
      moves = greatest(ap.moves, p_moves),
      elapsed_ms = v_elapsed_ms,
      finished_at = now()
  where ap.battle_id = v_battle.id and ap.profile_id = v_profile.id;

  perform public.finalize_arrows_battle_if_resolved(v_battle.id);

  return public.arrows_battle_state_json(v_battle.id);
end;
$$;

-- Leaving the lobby deletes the row and passes host; leaving during
-- countdown/play marks 'left' (progress stands, ranked at finalize).
-- A finished/failed player keeps their result.
create or replace function public.leave_arrows_battle(p_battle_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
  v_battle public.arrows_battles;
  v_me public.arrows_players;
  v_found boolean;
  v_players integer;
  v_ready_players integer;
  v_new_host uuid;
  v_has_progress boolean;
begin
  v_battle := public.lock_arrows_battle(p_battle_id);
  if v_battle.id is null or v_battle.family_id <> v_profile.family_id then
    raise exception using
      message = 'Δεν βρέθηκε η μάχη.',
      errcode = 'P0002', hint = 'battle_not_found';
  end if;

  perform 1
  from public.arrows_players ap
  where ap.battle_id = v_battle.id
  order by ap.slot
  for update;

  select ap.* into v_me
  from public.arrows_players ap
  where ap.battle_id = v_battle.id and ap.profile_id = v_profile.id;
  v_found := found;
  if not v_found then
    raise exception using
      message = 'Δεν συμμετέχεις σε αυτή τη μάχη.',
      errcode = '42501', hint = 'not_a_player';
  end if;
  if v_battle.status in ('finished', 'cancelled', 'expired')
     or v_me.status in ('left', 'finished', 'failed') then
    return public.arrows_battle_state_json(v_battle.id);
  end if;

  if v_battle.status = 'waiting' then
    delete from public.arrows_players ap
    where ap.battle_id = v_battle.id and ap.profile_id = v_profile.id;

    select ap.profile_id into v_new_host
    from public.arrows_players ap
    where ap.battle_id = v_battle.id and ap.status <> 'left'
    order by ap.slot
    limit 1;

    if v_new_host is null then
      update public.arrows_battles ab
      set status = 'cancelled', starts_at = null
      where ab.id = v_battle.id;
      return public.arrows_battle_state_json(v_battle.id);
    end if;

    if v_me.is_host then
      update public.arrows_players ap
      set is_host = true
      where ap.battle_id = v_battle.id and ap.profile_id = v_new_host;
      update public.arrows_battles ab
      set created_by = v_new_host
      where ab.id = v_battle.id;
    end if;

    select count(*), count(*) filter (where ap.ready)
    into v_players, v_ready_players
    from public.arrows_players ap
    where ap.battle_id = v_battle.id and ap.status <> 'left';

    if v_players >= 2 and v_ready_players = v_players then
      update public.arrows_players ap
      set status = 'ready'
      where ap.battle_id = v_battle.id and ap.status <> 'left';
      update public.arrows_battles ab
      set status = 'countdown',
          starts_at = now() + interval '5 seconds',
          expires_at = now() + interval '30 minutes'
      where ab.id = v_battle.id;
    else
      update public.arrows_battles ab
      set status = 'waiting', starts_at = null,
          expires_at = now() + interval '30 minutes'
      where ab.id = v_battle.id;
    end if;

    return public.arrows_battle_state_json(v_battle.id);
  end if;

  -- Countdown or playing.
  update public.arrows_players ap
  set status = 'left', ready = false, is_host = false,
      elapsed_ms = coalesce(ap.elapsed_ms, greatest(0,
        floor(extract(epoch from (now() - v_battle.starts_at)) * 1000)::bigint)),
      finished_at = coalesce(ap.finished_at, now())
  where ap.battle_id = v_battle.id and ap.profile_id = v_profile.id;

  select count(*) into v_players
  from public.arrows_players ap
  where ap.battle_id = v_battle.id and ap.status <> 'left';

  if v_players = 0 then
    select exists (
      select 1 from public.arrows_players ap
      where ap.battle_id = v_battle.id and ap.arrows_cleared > 0
    ) into v_has_progress;
    if v_has_progress and v_battle.starts_at <= now() then
      perform public.finalize_arrows_battle_if_resolved(v_battle.id, true);
    else
      update public.arrows_battles ab
      set status = 'cancelled', starts_at = null
      where ab.id = v_battle.id;
    end if;
    return public.arrows_battle_state_json(v_battle.id);
  end if;

  if v_me.is_host then
    select ap.profile_id into v_new_host
    from public.arrows_players ap
    where ap.battle_id = v_battle.id and ap.status <> 'left'
    order by ap.slot
    limit 1;
    update public.arrows_players ap
    set is_host = true
    where ap.battle_id = v_battle.id and ap.profile_id = v_new_host;
    update public.arrows_battles ab
    set created_by = v_new_host
    where ab.id = v_battle.id;
  end if;

  if v_battle.status = 'countdown' and now() < v_battle.starts_at
     and v_players < 2 then
    update public.arrows_battles ab
    set status = 'waiting', starts_at = null,
        expires_at = now() + interval '30 minutes'
    where ab.id = v_battle.id;
    return public.arrows_battle_state_json(v_battle.id);
  end if;

  perform public.finalize_arrows_battle_if_resolved(v_battle.id);

  return public.arrows_battle_state_json(v_battle.id);
end;
$$;

-- Rematch: same level/total, fresh seed/code, previous non-left
-- participants who are not in another active battle pre-joined,
-- caller host, nobody ready. Idempotent while a live rematch exists.
create or replace function public.rematch_arrows_battle(p_battle_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
  v_old public.arrows_battles;
  v_new public.arrows_battles;
  v_existing_id uuid;
  v_attempt integer;
  v_constraint text;
  v_participant uuid;
begin
  v_old := public.lock_arrows_battle(p_battle_id);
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
    select 1 from public.arrows_players ap
    where ap.battle_id = v_old.id
      and ap.profile_id = v_profile.id
      and ap.status <> 'left'
  ) then
    raise exception using
      message = 'Δεν συμμετείχες σε αυτή τη μάχη.',
      errcode = '42501', hint = 'not_a_player';
  end if;

  select ab.id into v_existing_id
  from public.arrows_battles ab
  where ab.rematch_of = v_old.id
    and ab.status in ('waiting', 'countdown', 'playing')
  limit 1;
  if v_existing_id is not null then
    return public.arrows_battle_state_json(v_existing_id);
  end if;

  for v_participant in
    select ap.profile_id
    from public.arrows_players ap
    where ap.battle_id = v_old.id and ap.status <> 'left'
  loop
    perform public.expire_stale_arrows_battles_for_profile(v_participant);
    perform public.expire_stale_draw_battles_for_profile(v_participant);
    perform public.expire_stale_spot_battles_for_profile(v_participant);
    perform public.expire_stale_battles_for_profile(v_participant);
  end loop;
  perform public.assert_not_in_active_arrows_battle(v_profile.id);

  for v_attempt in 1 .. 10 loop
    begin
      insert into public.arrows_battles (
        family_id, code, level, seed, total_arrows, created_by, rematch_of)
      values (
        v_old.family_id,
        public.generate_battle_code(),
        v_old.level,
        public.generate_battle_seed(),
        v_old.total_arrows,
        v_profile.id,
        v_old.id
      )
      returning * into v_new;
      exit;
    exception when unique_violation then
      get stacked diagnostics v_constraint = constraint_name;
      if v_constraint = 'arrows_battles_rematch_active_unique' then
        select ab.id into v_existing_id
        from public.arrows_battles ab
        where ab.rematch_of = v_old.id
          and ab.status in ('waiting', 'countdown', 'playing')
        limit 1;
        if v_existing_id is not null then
          return public.arrows_battle_state_json(v_existing_id);
        end if;
        raise;
      elsif v_constraint <> 'arrows_battles_code_active_unique'
            or v_attempt = 10 then
        raise;
      end if;
    end;
  end loop;

  insert into public.arrows_players (
    battle_id, profile_id, family_id, slot, is_host, arrows_remaining)
  select
    v_new.id,
    participant.profile_id,
    v_old.family_id,
    participant.new_slot,
    participant.profile_id = v_profile.id,
    v_new.total_arrows
  from (
    select
      ap.profile_id,
      row_number() over (
        order by case when ap.profile_id = v_profile.id then 0 else 1 end,
                 ap.slot
      )::smallint as new_slot
    from public.arrows_players ap
    where ap.battle_id = v_old.id
      and ap.status <> 'left'
      and not exists (
        select 1
        from public.arrows_players other_ap
        join public.arrows_battles other_ab
          on other_ab.id = other_ap.battle_id
        where other_ap.profile_id = ap.profile_id
          and other_ap.status in ('joined', 'ready', 'playing')
          and other_ab.status in ('waiting', 'countdown', 'playing')
      )
      and not exists (
        select 1
        from public.battle_players other_bp
        join public.battles other_b
          on other_b.id = other_bp.battle_id
        where other_bp.profile_id = ap.profile_id
          and other_bp.status in ('joined', 'ready', 'playing')
          and other_b.status in ('waiting', 'ready', 'countdown', 'playing')
      )
      and not exists (
        select 1
        from public.spot_players other_sp
        join public.spot_battles other_sb
          on other_sb.id = other_sp.battle_id
        where other_sp.profile_id = ap.profile_id
          and other_sp.status in ('joined', 'ready', 'playing')
          and other_sb.status in ('waiting', 'countdown', 'playing')
      )
      and not exists (
        select 1
        from public.draw_players other_dp
        join public.draw_battles other_db
          on other_db.id = other_dp.battle_id
        where other_dp.profile_id = ap.profile_id
          and other_dp.status in ('joined', 'ready', 'playing')
          and other_db.status in ('waiting', 'countdown', 'playing')
      )
  ) participant;

  return public.arrows_battle_state_json(v_new.id);
end;
$$;

create or replace function public.expire_arrows_battle(p_battle_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
  v_battle public.arrows_battles;
begin
  v_battle := public.lock_arrows_battle(p_battle_id);
  if v_battle.id is null or v_battle.family_id <> v_profile.family_id then
    raise exception using
      message = 'Δεν βρέθηκε η μάχη.',
      errcode = 'P0002', hint = 'battle_not_found';
  end if;
  if not exists (
    select 1 from public.arrows_players ap
    where ap.battle_id = v_battle.id and ap.profile_id = v_profile.id
  ) then
    raise exception using
      message = 'Δεν συμμετέχεις σε αυτή τη μάχη.',
      errcode = '42501', hint = 'not_a_player';
  end if;
  return public.arrows_battle_state_json(v_battle.id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Row Level Security: read-only for clients, own family only.
-- ---------------------------------------------------------------------------

alter table public.arrows_battles enable row level security;
alter table public.arrows_players enable row level security;

drop policy if exists arrows_battles_select_family on public.arrows_battles;
create policy arrows_battles_select_family on public.arrows_battles
  for select to authenticated
  using (family_id = public.current_family_id());

drop policy if exists arrows_players_select_family on public.arrows_players;
create policy arrows_players_select_family on public.arrows_players
  for select to authenticated
  using (family_id = public.current_family_id());

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

revoke all on table
  public.arrows_battles, public.arrows_players
from public, anon, authenticated;

grant select on public.arrows_battles to authenticated;
grant select on public.arrows_players to authenticated;

grant all on table
  public.arrows_battles, public.arrows_players
to service_role;

revoke execute on function
  public.derive_family_from_arrows_battle(),
  public.arrows_battle_state_json(uuid),
  public.finalize_arrows_battle_if_resolved(uuid, boolean),
  public.lock_arrows_battle(uuid),
  public.lock_arrows_player(uuid, uuid, uuid),
  public.expire_stale_arrows_battles_for_profile(uuid),
  public.assert_not_in_active_arrows_battle(uuid, uuid),
  public.assert_not_in_active_battle(uuid, uuid),
  public.assert_not_in_active_spot_battle(uuid, uuid),
  public.assert_not_in_active_draw_battle(uuid, uuid),
  public.create_arrows_battle(integer, integer),
  public.join_arrows_battle(text),
  public.set_arrows_ready(uuid, boolean),
  public.report_arrows_progress(uuid, integer, integer, integer),
  public.finish_arrows_battle(uuid, integer, integer, integer),
  public.fail_arrows_battle(uuid, integer, integer, integer),
  public.leave_arrows_battle(uuid),
  public.rematch_arrows_battle(uuid),
  public.expire_arrows_battle(uuid)
from public, anon, authenticated;

grant execute on function
  public.create_arrows_battle(integer, integer),
  public.join_arrows_battle(text),
  public.set_arrows_ready(uuid, boolean),
  public.report_arrows_progress(uuid, integer, integer, integer),
  public.finish_arrows_battle(uuid, integer, integer, integer),
  public.fail_arrows_battle(uuid, integer, integer, integer),
  public.leave_arrows_battle(uuid),
  public.rematch_arrows_battle(uuid),
  public.expire_arrows_battle(uuid)
to authenticated;

-- ---------------------------------------------------------------------------
-- Realtime
-- ---------------------------------------------------------------------------

alter table public.arrows_battles replica identity full;
alter table public.arrows_players replica identity full;

do $$
declare
  v_table text;
begin
  if exists (
    select 1 from pg_catalog.pg_publication
    where pubname = 'supabase_realtime'
  ) then
    foreach v_table in array array[
      'arrows_battles', 'arrows_players'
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
