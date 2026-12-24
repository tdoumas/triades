-- «Βρες τη Διαφορά» (spot the difference): family battle for 2-4 players.
--
-- Builds on 20261224170000_triades_backend.sql and
-- 20261224183000_multiplayer_battles.sql; reuses require_current_profile(),
-- generate_battle_code(), generate_battle_seed(), set_updated_at() and
-- current_family_id() from there.
--
-- Game model:
--   * 3 rounds, 5 differences per round, one server-generated seed per
--     round (seeds[1..3]) so every client renders the same scene.
--   * Each difference can be claimed by exactly one player: the first
--     tap wins. Claims are rows in spot_claims with primary key
--     (battle_id, round, difference_index); claim_spot_difference()
--     additionally holds the battle row lock, so concurrent claims are
--     serialized and the unique key is only a backstop.
--   * A round ends when all 5 differences are claimed; the next round
--     starts 4 seconds later (round_starts_at). There is no per-round
--     timer: a stalled round is resolved by lazy expiry (below).
--   * Final ranking is by total claims (score) descending, ties sharing
--     a rank (rank() semantics: 1, 1, 3). winner_profile_id is the sole
--     top scorer when their score is > 0, otherwise null (draw).
--   * Lazy expiry: an active battle past expires_at is expired on next
--     touch, except a started battle with at least one claim, which is
--     finalized with the current scores instead so the result stands.
--   * A player cannot be in a spot battle and a tile battle at the same
--     time: assert_not_in_active_spot_battle() checks both games, and
--     assert_not_in_active_battle() is redefined below to check both too.
--
-- Security model mirrors battles: RLS restricts reads to the caller's
-- family, clients get select only, and every write goes through the
-- security-definer RPCs at the bottom of this file.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table if not exists public.spot_battles (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families (id) on delete cascade,
  -- Short join code, unique among battles that are still active
  -- (partial unique index below); codes may be reused after a battle ends.
  code text not null check (code ~ '^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$'),
  -- Exactly three seeds, one per round. Non-negative 31-bit values so the
  -- client can use them directly as JavaScript numbers.
  seeds bigint[] not null check (
    cardinality(seeds) = 3
    and array_lower(seeds, 1) = 1
    and seeds[1] is not null and seeds[1] between 0 and 2147483647
    and seeds[2] is not null and seeds[2] between 0 and 2147483647
    and seeds[3] is not null and seeds[3] between 0 and 2147483647
  ),
  status text not null default 'waiting' check (status in (
    'waiting', 'countdown', 'playing',
    'finished', 'cancelled', 'expired'
  )),
  current_round smallint not null default 1 check (current_round between 1 and 3),
  created_by uuid not null references public.profiles (id) on delete cascade,
  starts_at timestamptz,
  -- When the current round becomes claimable: starts_at for round 1,
  -- previous round's last claim + 4 seconds for rounds 2-3.
  round_starts_at timestamptz,
  finished_at timestamptz,
  winner_profile_id uuid references public.profiles (id) on delete set null,
  rematch_of uuid references public.spot_battles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '30 minutes')
);

create unique index if not exists spot_battles_code_active_unique
  on public.spot_battles (code)
  where status in ('waiting', 'countdown', 'playing');

-- At most one live rematch per finished battle, so double taps and races
-- converge on the same new battle.
create unique index if not exists spot_battles_rematch_active_unique
  on public.spot_battles (rematch_of)
  where rematch_of is not null
    and status in ('waiting', 'countdown', 'playing');

create table if not exists public.spot_players (
  battle_id uuid not null references public.spot_battles (id) on delete cascade,
  profile_id uuid not null references public.profiles (id) on delete cascade,
  family_id uuid not null references public.families (id) on delete cascade,
  slot smallint not null check (slot between 1 and 4),
  is_host boolean not null default false,
  ready boolean not null default false,
  status text not null default 'joined' check (status in (
    'joined', 'ready', 'playing', 'finished', 'left'
  )),
  -- Total differences claimed across all rounds (max 15).
  score integer not null default 0 check (score >= 0),
  rank smallint check (rank is null or rank between 1 and 4),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (battle_id, profile_id),
  unique (battle_id, slot)
);

-- At most one host per battle (host can transfer in the lobby).
create unique index if not exists spot_players_one_host_unique
  on public.spot_players (battle_id)
  where is_host;

-- One row per claimed difference; the primary key is what makes a
-- difference claimable by only one player.
create table if not exists public.spot_claims (
  battle_id uuid not null references public.spot_battles (id) on delete cascade,
  family_id uuid not null references public.families (id) on delete cascade,
  round smallint not null check (round between 1 and 3),
  difference_index smallint not null check (difference_index between 0 and 4),
  profile_id uuid not null references public.profiles (id) on delete cascade,
  claimed_at timestamptz not null default now(),
  primary key (battle_id, round, difference_index)
);

create index if not exists spot_battles_family_status_idx
  on public.spot_battles (family_id, status, created_at desc);
create index if not exists spot_players_profile_idx
  on public.spot_players (profile_id);
create index if not exists spot_claims_battle_profile_idx
  on public.spot_claims (battle_id, profile_id);

-- ---------------------------------------------------------------------------
-- Triggers: timestamps and family consistency
-- ---------------------------------------------------------------------------

-- spot_players / spot_claims: derive family_id from the battle and
-- require the profile to belong to the same family. Unlike
-- derive_family_from_battle() this does not touch updated_at, because
-- spot_claims has no such column; spot_players gets set_updated_at().
create or replace function public.derive_family_from_spot_battle()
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
  from public.spot_battles sb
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

drop trigger if exists spot_battles_set_updated_at on public.spot_battles;
create trigger spot_battles_set_updated_at
  before update on public.spot_battles
  for each row execute function public.set_updated_at();

drop trigger if exists spot_players_derive_family on public.spot_players;
create trigger spot_players_derive_family
  before insert or update on public.spot_players
  for each row execute function public.derive_family_from_spot_battle();

drop trigger if exists spot_players_set_updated_at on public.spot_players;
create trigger spot_players_set_updated_at
  before update on public.spot_players
  for each row execute function public.set_updated_at();

drop trigger if exists spot_claims_derive_family on public.spot_claims;
create trigger spot_claims_derive_family
  before insert or update on public.spot_claims
  for each row execute function public.derive_family_from_spot_battle();

-- ---------------------------------------------------------------------------
-- Internal helpers (not granted to clients; the security-definer RPCs
-- below call them as the function owner)
-- ---------------------------------------------------------------------------

-- Uniform battle payload for every spot RPC:
--   { "battle": {...row...}, "players": [{...row...}, ...],
--     "claims": [{...row...}, ...] }
-- Players are ordered by slot (display order), claims by round and
-- difference_index.
create or replace function public.spot_battle_state_json(p_battle_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'battle', to_jsonb(sb),
    'players', coalesce((
      select jsonb_agg(to_jsonb(sp) order by sp.slot)
      from public.spot_players sp
      where sp.battle_id = sb.id
    ), '[]'::jsonb),
    'claims', coalesce((
      select jsonb_agg(to_jsonb(sc) order by sc.round, sc.difference_index)
      from public.spot_claims sc
      where sc.battle_id = sb.id
    ), '[]'::jsonb)
  )
  from public.spot_battles sb
  where sb.id = p_battle_id
$$;

-- Finalizes a battle: ranks by total claims descending with ties sharing
-- a rank (1, 1, 3), winner is the sole top scorer with score > 0 (else
-- null, a draw), players become 'finished' except those who left, who
-- keep their 'left' status but still get ranked by their score.
-- Callers must hold the battle row lock (lock_spot_battle); the
-- select ... for update here is then a no-op re-lock. Idempotent: an
-- already-finished battle is left untouched.
create or replace function public.finalize_spot_battle(p_battle_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_battle public.spot_battles;
  v_found boolean;
  v_top_score integer;
  v_top_count integer;
  v_winner uuid;
begin
  select sb.* into v_battle
  from public.spot_battles sb
  where sb.id = p_battle_id
  for update;
  v_found := found;
  if not v_found or v_battle.status = 'finished' then
    return;
  end if;

  perform 1
  from public.spot_players sp
  where sp.battle_id = v_battle.id
  order by sp.slot
  for update;

  with ranked as (
    select
      sp.profile_id,
      (rank() over (order by sp.score desc))::smallint as computed_rank
    from public.spot_players sp
    where sp.battle_id = v_battle.id
  )
  update public.spot_players sp
  set rank = ranked.computed_rank
  from ranked
  where sp.battle_id = v_battle.id
    and sp.profile_id = ranked.profile_id;

  select max(sp.score) into v_top_score
  from public.spot_players sp
  where sp.battle_id = v_battle.id;

  if v_top_score is not null and v_top_score > 0 then
    select count(*) into v_top_count
    from public.spot_players sp
    where sp.battle_id = v_battle.id and sp.score = v_top_score;
    if v_top_count = 1 then
      select sp.profile_id into v_winner
      from public.spot_players sp
      where sp.battle_id = v_battle.id and sp.score = v_top_score;
    end if;
  end if;

  update public.spot_players sp
  set status = 'finished', ready = false
  where sp.battle_id = v_battle.id and sp.status <> 'left';

  update public.spot_battles sb
  set status = 'finished',
      winner_profile_id = v_winner,
      finished_at = coalesce(sb.finished_at, now())
  where sb.id = v_battle.id;
end;
$$;

-- Locks the battle row and lazily expires/finalizes it past its deadline:
-- a started battle (countdown/playing) with at least one claim is
-- finalized by score instead of expiring, so the result stands; anything
-- else simply expires. Returns null when the battle does not exist.
-- Callers then lock player rows (in slot order) to keep a consistent
-- lock ordering.
create or replace function public.lock_spot_battle(p_battle_id uuid)
returns public.spot_battles
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_battle public.spot_battles;
  v_found boolean;
  v_has_claims boolean;
begin
  select sb.* into v_battle
  from public.spot_battles sb
  where sb.id = p_battle_id
  for update;
  -- Capture found immediately: the exists/count queries below would
  -- overwrite it (known bug pattern in this codebase).
  v_found := found;
  if not v_found then
    return null;
  end if;
  if v_battle.status in ('waiting', 'countdown', 'playing')
     and v_battle.expires_at <= now() then
    select exists (
      select 1 from public.spot_claims sc
      where sc.battle_id = v_battle.id
    ) into v_has_claims;
    if v_battle.status in ('countdown', 'playing') and v_has_claims then
      perform public.finalize_spot_battle(v_battle.id);
    else
      update public.spot_battles sb
      set status = 'expired'
      where sb.id = v_battle.id;
      update public.spot_players sp
      set ready = false
      where sp.battle_id = v_battle.id;
    end if;
    select sb.* into v_battle
    from public.spot_battles sb
    where sb.id = p_battle_id;
  end if;
  return v_battle;
end;
$$;

-- Expires/finalizes stale active spot battles of one profile so an
-- abandoned battle does not block creating or joining a new one forever.
create or replace function public.expire_stale_spot_battles_for_profile(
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
    from public.spot_battles sb
    where sb.status in ('waiting', 'countdown', 'playing')
      and sb.expires_at <= now()
      and exists (
        select 1
        from public.spot_players sp
        where sp.battle_id = sb.id and sp.profile_id = p_profile_id
      )
    order by sb.id
  loop
    perform public.lock_spot_battle(v_battle_id);
  end loop;
end;
$$;

-- Raises when the profile is already in another active battle, in either
-- game. Player statuses mirror assert_not_in_active_battle(): a player
-- who already finished/failed a tile battle that is still resolving for
-- the others does not block. The tile-battle statuses include 'ready'
-- (its lobby state).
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
  ) then
    raise exception using
      message = 'Είσαι ήδη σε μια ενεργή μάχη. Βγες από αυτήν πρώτα.',
      errcode = 'P0001', hint = 'already_in_battle';
  end if;
end;
$$;

-- Redefined from 20261224183000_multiplayer_battles.sql so the tile game
-- also respects an active spot battle (mutual exclusion both ways).
-- A spot battle past its expiry does not block: the tile RPCs only expire
-- stale tile battles, so without the expires_at condition an abandoned
-- spot battle would block tile battles until someone touched it. The
-- stale spot battle itself is finalized/expired on its next touch.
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
  ) then
    raise exception using
      message = 'Είσαι ήδη σε μια ενεργή μάχη. Βγες από αυτήν πρώτα.',
      errcode = 'P0001', hint = 'already_in_battle';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPCs. All return spot_battle_state_json() (claim also merges a
-- "claimed" flag). Errors carry a Greek message and a stable
-- machine-readable hint.
-- ---------------------------------------------------------------------------

create or replace function public.create_spot_battle()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
  v_battle public.spot_battles;
  v_attempt integer;
  v_constraint text;
begin
  perform public.expire_stale_spot_battles_for_profile(v_profile.id);
  perform public.expire_stale_battles_for_profile(v_profile.id);
  perform public.assert_not_in_active_spot_battle(v_profile.id);

  for v_attempt in 1 .. 10 loop
    begin
      insert into public.spot_battles (family_id, code, seeds, created_by)
      values (
        v_profile.family_id,
        public.generate_battle_code(),
        array[
          public.generate_battle_seed(),
          public.generate_battle_seed(),
          public.generate_battle_seed()
        ],
        v_profile.id
      )
      returning * into v_battle;
      exit;
    exception when unique_violation then
      get stacked diagnostics v_constraint = constraint_name;
      if v_constraint <> 'spot_battles_code_active_unique'
         or v_attempt = 10 then
        raise;
      end if;
    end;
  end loop;

  insert into public.spot_players (battle_id, profile_id, family_id, slot, is_host)
  values (v_battle.id, v_profile.id, v_profile.family_id, 1, true);

  return public.spot_battle_state_json(v_battle.id);
end;
$$;

-- Only a 'waiting' lobby accepts new players. A player who is already in
-- the battle (e.g. reopening the screen mid-game) gets the current state
-- back instead of an error; a player who left the lobby may rejoin in
-- their old slot while the battle is still waiting. Existing ready
-- players stay ready; the newcomer must ready up too before the
-- countdown can start (see set_spot_ready).
create or replace function public.join_spot_battle(p_code text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
  v_code text := upper(regexp_replace(coalesce(p_code, ''), '[\s-]', '', 'g'));
  v_battle public.spot_battles;
  v_battle_id uuid;
  v_me public.spot_players;
  v_found boolean;
  v_active_players integer;
  v_slot smallint;
begin
  if v_code !~ '^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$' then
    raise exception using
      message = 'Μη έγκυρος κωδικός μάχης.',
      errcode = '22023', hint = 'invalid_battle_code';
  end if;

  -- Same-family only; a code from another family looks like "not found".
  select sb.id into v_battle_id
  from public.spot_battles sb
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

  v_battle := public.lock_spot_battle(v_battle_id);

  perform public.expire_stale_spot_battles_for_profile(v_profile.id);
  perform public.expire_stale_battles_for_profile(v_profile.id);
  perform public.assert_not_in_active_spot_battle(v_profile.id, v_battle.id);

  perform 1
  from public.spot_players sp
  where sp.battle_id = v_battle.id
  order by sp.slot
  for update;

  select sp.* into v_me
  from public.spot_players sp
  where sp.battle_id = v_battle.id and sp.profile_id = v_profile.id;
  v_found := found;

  -- Already an active player: hand back the state (also mid-game, and
  -- also when the battle just lazily expired under the lock).
  if v_found and v_me.status <> 'left' then
    return public.spot_battle_state_json(v_battle.id);
  end if;

  if v_battle.status <> 'waiting' then
    raise exception using
      message = 'Η μάχη δεν δέχεται πλέον παίκτες.',
      errcode = 'P0001', hint = 'battle_not_joinable';
  end if;

  select count(*) into v_active_players
  from public.spot_players sp
  where sp.battle_id = v_battle.id and sp.status <> 'left';
  if v_active_players >= 4 then
    raise exception using
      message = 'Η μάχη έχει ήδη τέσσερις παίκτες.',
      errcode = 'P0001', hint = 'battle_full';
  end if;

  if v_found then
    -- Rejoining a lobby you left, same slot. Host does not come back:
    -- it may have transferred while you were gone.
    update public.spot_players sp
    set status = 'joined', ready = false, is_host = false, rank = null
    where sp.battle_id = v_battle.id and sp.profile_id = v_profile.id;
  else
    -- A waiting battle has no claims yet, so 'left' rows are stale
    -- lobby departures; drop them so their slots can be reused.
    delete from public.spot_players sp
    where sp.battle_id = v_battle.id and sp.status = 'left';

    select min(candidate.slot)::smallint into v_slot
    from generate_series(1, 4) as candidate(slot)
    where not exists (
      select 1 from public.spot_players sp
      where sp.battle_id = v_battle.id and sp.slot = candidate.slot
    );
    if v_slot is null then
      raise exception using
        message = 'Η μάχη έχει ήδη τέσσερις παίκτες.',
        errcode = 'P0001', hint = 'battle_full';
    end if;

    insert into public.spot_players (battle_id, profile_id, family_id, slot, is_host)
    values (v_battle.id, v_profile.id, v_profile.family_id, v_slot, false);
  end if;

  update public.spot_battles sb
  set expires_at = now() + interval '30 minutes'
  where sb.id = v_battle.id;

  return public.spot_battle_state_json(v_battle.id);
end;
$$;

-- The countdown starts when at least two players have joined and every
-- joined player is ready: status 'countdown', starts_at = now() + 5s,
-- round 1 claimable from starts_at. Un-readying during the countdown,
-- before starts_at, cancels the countdown back to 'waiting'.
create or replace function public.set_spot_ready(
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
  v_battle public.spot_battles;
  v_players integer;
  v_ready_players integer;
begin
  v_battle := public.lock_spot_battle(p_battle_id);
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
    select 1 from public.spot_players sp
    where sp.battle_id = v_battle.id
      and sp.profile_id = v_profile.id
      and sp.status in ('joined', 'ready')
  ) then
    raise exception using
      message = 'Δεν συμμετέχεις σε αυτή τη μάχη.',
      errcode = '42501', hint = 'not_a_player';
  end if;

  -- Lock all player rows in slot order before mutating any of them.
  perform 1
  from public.spot_players sp
  where sp.battle_id = v_battle.id
  order by sp.slot
  for update;

  update public.spot_players sp
  set ready = p_ready,
      status = case when p_ready then 'ready' else 'joined' end
  where sp.battle_id = v_battle.id and sp.profile_id = v_profile.id;

  select count(*), count(*) filter (where sp.ready)
  into v_players, v_ready_players
  from public.spot_players sp
  where sp.battle_id = v_battle.id and sp.status <> 'left';

  if v_players >= 2 and v_ready_players = v_players then
    update public.spot_players sp
    set status = 'ready'
    where sp.battle_id = v_battle.id and sp.status <> 'left';
    update public.spot_battles sb
    set status = 'countdown',
        starts_at = now() + interval '5 seconds',
        round_starts_at = now() + interval '5 seconds',
        current_round = 1,
        expires_at = now() + interval '30 minutes'
    where sb.id = v_battle.id;
  else
    update public.spot_battles sb
    set status = 'waiting', starts_at = null, round_starts_at = null,
        expires_at = now() + interval '30 minutes'
    where sb.id = v_battle.id;
  end if;

  return public.spot_battle_state_json(v_battle.id);
end;
$$;

-- Claim one difference for the caller; first tap wins. The battle row
-- lock serializes concurrent claims, and the spot_claims primary key is
-- the backstop, so a difference can never be claimed twice.
--
-- Returns the state json merged with "claimed": true when this call won
-- the difference, false when someone else already had it.
--
-- A claim for a round other than current_round (a racing client that
-- has not seen the round change yet) is not an error: it returns
-- claimed=false with the fresh state so clients converge. Claims
-- before round_starts_at or outside 'playing' do raise
-- (round_not_started / battle_not_playing).
create or replace function public.claim_spot_difference(
  p_battle_id uuid,
  p_round integer,
  p_difference_index integer
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
  v_battle public.spot_battles;
  v_me public.spot_players;
  v_found boolean;
  v_claimed boolean;
  v_round_claims integer;
begin
  if p_round is null or p_round < 1 or p_round > 3
     or p_difference_index is null
     or p_difference_index < 0 or p_difference_index > 4 then
    raise exception using
      message = 'Μη έγκυρη διαφορά.',
      errcode = '22023', hint = 'invalid_claim';
  end if;

  v_battle := public.lock_spot_battle(p_battle_id);
  if v_battle.id is null or v_battle.family_id <> v_profile.family_id then
    raise exception using
      message = 'Δεν βρέθηκε η μάχη.',
      errcode = 'P0002', hint = 'battle_not_found';
  end if;

  -- Countdown elapsed: this first claim flips the battle to 'playing'.
  if v_battle.status = 'countdown' and now() >= v_battle.starts_at then
    update public.spot_players sp
    set status = 'playing'
    where sp.battle_id = v_battle.id and sp.status = 'ready';
    update public.spot_battles sb
    set status = 'playing'
    where sb.id = v_battle.id;
    select sb.* into v_battle
    from public.spot_battles sb
    where sb.id = v_battle.id;
  end if;

  if v_battle.status <> 'playing' then
    raise exception using
      message = 'Η μάχη δεν παίζεται τώρα.',
      errcode = 'P0001', hint = 'battle_not_playing';
  end if;

  select sp.* into v_me
  from public.spot_players sp
  where sp.battle_id = v_battle.id and sp.profile_id = v_profile.id;
  v_found := found;
  if not v_found or v_me.status = 'left' then
    raise exception using
      message = 'Δεν συμμετέχεις σε αυτή τη μάχη.',
      errcode = '42501', hint = 'not_a_player';
  end if;
  if v_me.status not in ('ready', 'playing') then
    raise exception using
      message = 'Δεν μπορείς να διεκδικήσεις διαφορά σε αυτή τη μάχη.',
      errcode = 'P0001', hint = 'player_not_playing';
  end if;

  -- Stale (or future) round: converge on the fresh state, no error.
  if p_round <> v_battle.current_round then
    return public.spot_battle_state_json(v_battle.id)
      || jsonb_build_object('claimed', false);
  end if;

  if now() < v_battle.round_starts_at then
    raise exception using
      message = 'Ο γύρος δεν έχει ξεκινήσει ακόμη.',
      errcode = 'P0001', hint = 'round_not_started';
  end if;

  insert into public.spot_claims (
    battle_id, family_id, round, difference_index, profile_id)
  values (
    v_battle.id, v_battle.family_id,
    p_round::smallint, p_difference_index::smallint, v_profile.id)
  on conflict (battle_id, round, difference_index) do nothing;
  -- Capture found immediately, before the count query below overwrites it.
  v_claimed := found;

  if v_claimed then
    update public.spot_players sp
    set score = sp.score + 1, status = 'playing'
    where sp.battle_id = v_battle.id and sp.profile_id = v_profile.id;

    select count(*) into v_round_claims
    from public.spot_claims sc
    where sc.battle_id = v_battle.id and sc.round = v_battle.current_round;

    if v_round_claims >= 5 then
      if v_battle.current_round < 3 then
        update public.spot_battles sb
        set current_round = sb.current_round + 1,
            round_starts_at = now() + interval '4 seconds'
        where sb.id = v_battle.id;
      else
        perform public.finalize_spot_battle(v_battle.id);
      end if;
    end if;
  end if;

  return public.spot_battle_state_json(v_battle.id)
    || jsonb_build_object('claimed', v_claimed);
end;
$$;

-- Leaving the lobby removes the player row; if the host leaves, host
-- passes to the lowest remaining slot instead of cancelling the lobby,
-- and if the remaining players are all ready (and at least two) the
-- countdown starts. Leaving during countdown/play marks the player
-- 'left' (their claims and score stand); if nobody active remains, the
-- battle is finalized by score when claims exist, else cancelled.
-- A countdown that has not started yet drops back to 'waiting' when
-- fewer than two active players remain, so nobody plays alone.
create or replace function public.leave_spot_battle(p_battle_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
  v_battle public.spot_battles;
  v_me public.spot_players;
  v_found boolean;
  v_players integer;
  v_ready_players integer;
  v_new_host uuid;
  v_has_claims boolean;
begin
  v_battle := public.lock_spot_battle(p_battle_id);
  if v_battle.id is null or v_battle.family_id <> v_profile.family_id then
    raise exception using
      message = 'Δεν βρέθηκε η μάχη.',
      errcode = 'P0002', hint = 'battle_not_found';
  end if;

  perform 1
  from public.spot_players sp
  where sp.battle_id = v_battle.id
  order by sp.slot
  for update;

  select sp.* into v_me
  from public.spot_players sp
  where sp.battle_id = v_battle.id and sp.profile_id = v_profile.id;
  v_found := found;
  if not v_found then
    raise exception using
      message = 'Δεν συμμετέχεις σε αυτή τη μάχη.',
      errcode = '42501', hint = 'not_a_player';
  end if;
  if v_battle.status in ('finished', 'cancelled', 'expired')
     or v_me.status = 'left' then
    return public.spot_battle_state_json(v_battle.id);
  end if;

  if v_battle.status = 'waiting' then
    delete from public.spot_players sp
    where sp.battle_id = v_battle.id and sp.profile_id = v_profile.id;

    select sp.profile_id into v_new_host
    from public.spot_players sp
    where sp.battle_id = v_battle.id and sp.status <> 'left'
    order by sp.slot
    limit 1;

    if v_new_host is null then
      update public.spot_battles sb
      set status = 'cancelled', starts_at = null, round_starts_at = null
      where sb.id = v_battle.id;
      return public.spot_battle_state_json(v_battle.id);
    end if;

    if v_me.is_host then
      update public.spot_players sp
      set is_host = true
      where sp.battle_id = v_battle.id and sp.profile_id = v_new_host;
      update public.spot_battles sb
      set created_by = v_new_host
      where sb.id = v_battle.id;
    end if;

    select count(*), count(*) filter (where sp.ready)
    into v_players, v_ready_players
    from public.spot_players sp
    where sp.battle_id = v_battle.id and sp.status <> 'left';

    if v_players >= 2 and v_ready_players = v_players then
      update public.spot_players sp
      set status = 'ready'
      where sp.battle_id = v_battle.id and sp.status <> 'left';
      update public.spot_battles sb
      set status = 'countdown',
          starts_at = now() + interval '5 seconds',
          round_starts_at = now() + interval '5 seconds',
          current_round = 1,
          expires_at = now() + interval '30 minutes'
      where sb.id = v_battle.id;
    else
      update public.spot_battles sb
      set status = 'waiting', starts_at = null, round_starts_at = null,
          expires_at = now() + interval '30 minutes'
      where sb.id = v_battle.id;
    end if;

    return public.spot_battle_state_json(v_battle.id);
  end if;

  -- Countdown or playing: mark left; claims and score stand.
  update public.spot_players sp
  set status = 'left', ready = false, is_host = false
  where sp.battle_id = v_battle.id and sp.profile_id = v_profile.id;

  select count(*) into v_players
  from public.spot_players sp
  where sp.battle_id = v_battle.id and sp.status <> 'left';

  if v_players = 0 then
    select exists (
      select 1 from public.spot_claims sc
      where sc.battle_id = v_battle.id
    ) into v_has_claims;
    if v_has_claims then
      perform public.finalize_spot_battle(v_battle.id);
    else
      update public.spot_battles sb
      set status = 'cancelled', starts_at = null, round_starts_at = null
      where sb.id = v_battle.id;
    end if;
    return public.spot_battle_state_json(v_battle.id);
  end if;

  if v_me.is_host then
    select sp.profile_id into v_new_host
    from public.spot_players sp
    where sp.battle_id = v_battle.id and sp.status <> 'left'
    order by sp.slot
    limit 1;
    update public.spot_players sp
    set is_host = true
    where sp.battle_id = v_battle.id and sp.profile_id = v_new_host;
    update public.spot_battles sb
    set created_by = v_new_host
    where sb.id = v_battle.id;
  end if;

  -- Countdown not started yet and too few players left to play: back to
  -- the lobby (the remaining player keeps their ready flag). With two
  -- or more active players the countdown simply continues without the
  -- player who left; during play the rest play on, even solo, until
  -- the last round ends or everyone leaves.
  if v_battle.status = 'countdown' and now() < v_battle.starts_at
     and v_players < 2 then
    update public.spot_battles sb
    set status = 'waiting', starts_at = null, round_starts_at = null,
        expires_at = now() + interval '30 minutes'
    where sb.id = v_battle.id;
  end if;

  return public.spot_battle_state_json(v_battle.id);
end;
$$;

-- Rematch of a finished battle: every previous participant who did not
-- leave (and is not currently in another active battle, either game) is
-- pre-joined, caller as host in slot 1, nobody ready. If a live rematch
-- already exists, it is returned instead of creating another one.
create or replace function public.rematch_spot_battle(p_battle_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
  v_old public.spot_battles;
  v_new public.spot_battles;
  v_existing_id uuid;
  v_attempt integer;
  v_constraint text;
  v_participant uuid;
begin
  v_old := public.lock_spot_battle(p_battle_id);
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
    select 1 from public.spot_players sp
    where sp.battle_id = v_old.id
      and sp.profile_id = v_profile.id
      and sp.status <> 'left'
  ) then
    raise exception using
      message = 'Δεν συμμετείχες σε αυτή τη μάχη.',
      errcode = '42501', hint = 'not_a_player';
  end if;

  select sb.id into v_existing_id
  from public.spot_battles sb
  where sb.rematch_of = v_old.id
    and sb.status in ('waiting', 'countdown', 'playing')
  limit 1;
  if v_existing_id is not null then
    return public.spot_battle_state_json(v_existing_id);
  end if;

  for v_participant in
    select sp.profile_id
    from public.spot_players sp
    where sp.battle_id = v_old.id and sp.status <> 'left'
  loop
    perform public.expire_stale_spot_battles_for_profile(v_participant);
    perform public.expire_stale_battles_for_profile(v_participant);
  end loop;
  perform public.assert_not_in_active_spot_battle(v_profile.id);

  for v_attempt in 1 .. 10 loop
    begin
      insert into public.spot_battles (
        family_id, code, seeds, created_by, rematch_of)
      values (
        v_old.family_id,
        public.generate_battle_code(),
        array[
          public.generate_battle_seed(),
          public.generate_battle_seed(),
          public.generate_battle_seed()
        ],
        v_profile.id,
        v_old.id
      )
      returning * into v_new;
      exit;
    exception when unique_violation then
      get stacked diagnostics v_constraint = constraint_name;
      if v_constraint = 'spot_battles_rematch_active_unique' then
        select sb.id into v_existing_id
        from public.spot_battles sb
        where sb.rematch_of = v_old.id
          and sb.status in ('waiting', 'countdown', 'playing')
        limit 1;
        if v_existing_id is not null then
          return public.spot_battle_state_json(v_existing_id);
        end if;
        raise;
      elsif v_constraint <> 'spot_battles_code_active_unique'
            or v_attempt = 10 then
        raise;
      end if;
    end;
  end loop;

  insert into public.spot_players (battle_id, profile_id, family_id, slot, is_host)
  select
    v_new.id,
    participant.profile_id,
    v_old.family_id,
    participant.new_slot,
    participant.profile_id = v_profile.id
  from (
    select
      sp.profile_id,
      row_number() over (
        order by case when sp.profile_id = v_profile.id then 0 else 1 end,
                 sp.slot
      )::smallint as new_slot
    from public.spot_players sp
    where sp.battle_id = v_old.id
      and sp.status <> 'left'
      and not exists (
        select 1
        from public.spot_players other_sp
        join public.spot_battles other_sb
          on other_sb.id = other_sp.battle_id
        where other_sp.profile_id = sp.profile_id
          and other_sp.status in ('joined', 'ready', 'playing')
          and other_sb.status in ('waiting', 'countdown', 'playing')
      )
      and not exists (
        select 1
        from public.battle_players other_bp
        join public.battles other_b
          on other_b.id = other_bp.battle_id
        where other_bp.profile_id = sp.profile_id
          and other_bp.status in ('joined', 'ready', 'playing')
          and other_b.status in ('waiting', 'ready', 'countdown', 'playing')
      )
  ) participant;

  return public.spot_battle_state_json(v_new.id);
end;
$$;

-- Lets a participant force lazy expiry/finalization (for example when
-- reopening a battle screen) and read back the resulting state.
create or replace function public.expire_spot_battle(p_battle_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
  v_battle public.spot_battles;
begin
  v_battle := public.lock_spot_battle(p_battle_id);
  if v_battle.id is null or v_battle.family_id <> v_profile.family_id then
    raise exception using
      message = 'Δεν βρέθηκε η μάχη.',
      errcode = 'P0002', hint = 'battle_not_found';
  end if;
  if not exists (
    select 1 from public.spot_players sp
    where sp.battle_id = v_battle.id and sp.profile_id = v_profile.id
  ) then
    raise exception using
      message = 'Δεν συμμετέχεις σε αυτή τη μάχη.',
      errcode = '42501', hint = 'not_a_player';
  end if;
  return public.spot_battle_state_json(v_battle.id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Row Level Security: read-only for clients, own family only; every
-- write goes through the RPCs above.
-- ---------------------------------------------------------------------------

alter table public.spot_battles enable row level security;
alter table public.spot_players enable row level security;
alter table public.spot_claims enable row level security;

drop policy if exists spot_battles_select_family on public.spot_battles;
create policy spot_battles_select_family on public.spot_battles
  for select to authenticated
  using (family_id = public.current_family_id());

drop policy if exists spot_players_select_family on public.spot_players;
create policy spot_players_select_family on public.spot_players
  for select to authenticated
  using (family_id = public.current_family_id());

drop policy if exists spot_claims_select_family on public.spot_claims;
create policy spot_claims_select_family on public.spot_claims
  for select to authenticated
  using (family_id = public.current_family_id());

-- ---------------------------------------------------------------------------
-- Grants. Start from nothing for clients, then add exactly what the
-- policies above need.
-- ---------------------------------------------------------------------------

revoke all on table
  public.spot_battles, public.spot_players, public.spot_claims
from public, anon, authenticated;

grant select on public.spot_battles to authenticated;
grant select on public.spot_players to authenticated;
grant select on public.spot_claims to authenticated;

-- The Edge Function uses the service role, which bypasses RLS.
grant all on table
  public.spot_battles, public.spot_players, public.spot_claims
to service_role;

revoke execute on function
  public.derive_family_from_spot_battle(),
  public.spot_battle_state_json(uuid),
  public.finalize_spot_battle(uuid),
  public.lock_spot_battle(uuid),
  public.expire_stale_spot_battles_for_profile(uuid),
  public.assert_not_in_active_spot_battle(uuid, uuid),
  public.assert_not_in_active_battle(uuid, uuid),
  public.create_spot_battle(),
  public.join_spot_battle(text),
  public.set_spot_ready(uuid, boolean),
  public.claim_spot_difference(uuid, integer, integer),
  public.leave_spot_battle(uuid),
  public.rematch_spot_battle(uuid),
  public.expire_spot_battle(uuid)
from public, anon, authenticated;

grant execute on function
  public.create_spot_battle(),
  public.join_spot_battle(text),
  public.set_spot_ready(uuid, boolean),
  public.claim_spot_difference(uuid, integer, integer),
  public.leave_spot_battle(uuid),
  public.rematch_spot_battle(uuid),
  public.expire_spot_battle(uuid)
to authenticated;

-- ---------------------------------------------------------------------------
-- Realtime: publish the family-visible tables (RLS still applies to
-- subscribers). Replica identity full gives subscribers the old row on
-- updates/deletes.
-- ---------------------------------------------------------------------------

alter table public.spot_battles replica identity full;
alter table public.spot_players replica identity full;
alter table public.spot_claims replica identity full;

do $$
declare
  v_table text;
begin
  if exists (
    select 1 from pg_catalog.pg_publication
    where pubname = 'supabase_realtime'
  ) then
    foreach v_table in array array[
      'spot_battles', 'spot_players', 'spot_claims'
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
