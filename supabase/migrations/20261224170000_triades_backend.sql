-- Backend schema for the family profiles, progress, leaderboard and
-- two-player battle features.
--
-- Security model:
--   * Clients authenticate as a profile (one auth user per profile).
--   * Row Level Security restricts reads to the caller's own family.
--   * Battle state changes only through the RPC functions below.
--   * Internal tables (secrets, login attempts, health state) have RLS
--     enabled, no policies and no grants for anon/authenticated; only the
--     service role (used by the Edge Function) and security-definer
--     functions can reach them.
--   * The family-code hash is never granted to clients (column grants).

-- pgcrypto is used once, to seed the internal pepper. On hosted projects
-- extensions live in the "extensions" schema; fall back to public locally.
do $$
begin
  if exists (select 1 from pg_catalog.pg_namespace where nspname = 'extensions') then
    execute 'create extension if not exists pgcrypto with schema extensions';
  else
    execute 'create extension if not exists pgcrypto';
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table if not exists public.families (
  id uuid primary key default gen_random_uuid(),
  -- HMAC-SHA256 (hex) of the normalized family code, keyed with the
  -- internal pepper. The plain code is shown to the family exactly once
  -- (at creation / regeneration) and is never stored.
  family_code_hash text not null unique
    check (family_code_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.profiles (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families (id) on delete cascade,
  auth_user_id uuid not null unique references auth.users (id) on delete cascade,
  role text not null check (role in ('parent', 'child')),
  display_name text not null
    check (char_length(btrim(display_name)) between 1 and 24),
  avatar text not null default '🙂' check (avatar in (
    '🙂', '😀', '🦊', '🐼', '🦁', '🐸', '🦉', '🐢',
    '🚀', '⭐', '🌈', '⚽', '🎨', '🎵', '🍀', '🔥'
  )),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.progress (
  profile_id uuid primary key references public.profiles (id) on delete cascade,
  -- Filled in by trigger from the profile when omitted; a mismatched
  -- value is rejected by the same trigger.
  family_id uuid not null references public.families (id) on delete cascade,
  current_level integer not null default 1 check (current_level between 1 and 10000),
  unlocked_level integer not null default 1 check (unlocked_level between 1 and 10000),
  -- Maps of level (as text) to best score / best time in milliseconds.
  best_scores jsonb not null default '{}'::jsonb
    check (jsonb_typeof(best_scores) = 'object'),
  best_times_ms jsonb not null default '{}'::jsonb
    check (jsonb_typeof(best_times_ms) = 'object'),
  theme text not null default 'classic'
    check (theme in ('classic', 'wizard', 'forest')),
  sound boolean not null default true,
  vibration boolean not null default true,
  version bigint not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.score_events (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles (id) on delete cascade,
  family_id uuid not null references public.families (id) on delete cascade,
  level integer not null check (level between 1 and 10000),
  score integer not null check (score >= 0),
  elapsed_ms bigint not null check (elapsed_ms >= 0),
  moves integer not null check (moves >= 0),
  -- Client-generated idempotency key, unique per profile.
  client_event_id text not null check (char_length(client_event_id) between 1 and 128),
  created_at timestamptz not null default now(),
  unique (profile_id, client_event_id)
);

create table if not exists public.battles (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families (id) on delete cascade,
  -- Short join code, unique among battles that are still active
  -- (partial unique index below); codes may be reused after a battle ends.
  code text not null check (code ~ '^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$'),
  level integer not null check (level between 1 and 30),
  -- Non-negative 31-bit seed so the client can use it directly as a
  -- JavaScript number for its seeded board generator.
  seed bigint not null check (seed between 0 and 2147483647),
  status text not null default 'waiting' check (status in (
    'waiting', 'ready', 'countdown', 'playing',
    'finished', 'cancelled', 'expired'
  )),
  created_by uuid not null references public.profiles (id) on delete cascade,
  starts_at timestamptz,
  finished_at timestamptz,
  winner_profile_id uuid references public.profiles (id) on delete set null,
  rematch_of uuid references public.battles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '15 minutes')
);

create unique index if not exists battles_code_active_unique
  on public.battles (code)
  where status in ('waiting', 'ready', 'countdown', 'playing');

-- At most one live rematch per finished battle, so double taps and races
-- converge on the same new battle.
create unique index if not exists battles_rematch_active_unique
  on public.battles (rematch_of)
  where rematch_of is not null
    and status in ('waiting', 'ready', 'countdown', 'playing');

create table if not exists public.battle_players (
  battle_id uuid not null references public.battles (id) on delete cascade,
  profile_id uuid not null references public.profiles (id) on delete cascade,
  family_id uuid not null references public.families (id) on delete cascade,
  slot smallint not null check (slot in (1, 2)),
  is_host boolean not null default false check (is_host = (slot = 1)),
  ready boolean not null default false,
  status text not null default 'joined' check (status in (
    'joined', 'ready', 'playing', 'finished', 'failed', 'left'
  )),
  tiles_cleared integer not null default 0 check (tiles_cleared >= 0),
  tiles_remaining integer not null default 0 check (tiles_remaining >= 0),
  score integer not null default 0 check (score >= 0),
  moves integer not null default 0 check (moves >= 0),
  -- Server-measured from battles.starts_at when the player finishes/fails.
  elapsed_ms bigint check (elapsed_ms is null or elapsed_ms >= 0),
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (battle_id, profile_id),
  unique (battle_id, slot)
);

-- Internal only: no client grants, no RLS policies.
create table if not exists public.internal_secrets (
  id integer primary key check (id = 1),
  pepper text not null check (char_length(pepper) >= 64),
  created_at timestamptz not null default now()
);

-- Internal only: hashed identifiers for Edge Function rate limiting.
create table if not exists public.login_attempts (
  id bigint generated always as identity primary key,
  identifier_hash text not null,
  ip_hash text,
  action text not null,
  success boolean not null default false,
  created_at timestamptz not null default now()
);

-- Internal only: singleton row touched by health_check() at most hourly.
create table if not exists public.health_check (
  id integer primary key check (id = 1),
  last_checked_at timestamptz not null default now(),
  check_count bigint not null default 0 check (check_count >= 0)
);

create index if not exists profiles_family_idx
  on public.profiles (family_id, created_at);
create index if not exists progress_family_idx
  on public.progress (family_id);
create index if not exists score_events_family_created_idx
  on public.score_events (family_id, created_at desc);
create index if not exists score_events_profile_created_idx
  on public.score_events (profile_id, created_at desc);
create index if not exists battles_family_status_idx
  on public.battles (family_id, status, created_at desc);
create index if not exists battle_players_profile_idx
  on public.battle_players (profile_id);
create index if not exists login_attempts_identifier_idx
  on public.login_attempts (identifier_hash, created_at desc);
create index if not exists login_attempts_ip_idx
  on public.login_attempts (ip_hash, created_at desc);

-- Seed the pepper exactly once; re-running this migration keeps it, so
-- family codes and derived passwords stay valid.
do $$
begin
  perform set_config('search_path', 'public, extensions, pg_temp', true);
  execute $seed$
    insert into public.internal_secrets (id, pepper)
    values (1, encode(gen_random_bytes(48), 'hex'))
    on conflict (id) do nothing
  $seed$;
end
$$;

insert into public.health_check (id) values (1)
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Triggers: timestamps, profile guard, family consistency, progress version
-- ---------------------------------------------------------------------------

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- A signed-in profile may only change its own display name and avatar.
-- Role, family and the auth link are immutable for clients; the service
-- role (auth.uid() is null) is exempt so the Edge Function can administer.
create or replace function public.guard_profile_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if auth.uid() is not null and (
    new.id is distinct from old.id
    or new.family_id is distinct from old.family_id
    or new.auth_user_id is distinct from old.auth_user_id
    or new.role is distinct from old.role
    or new.created_at is distinct from old.created_at
  ) then
    raise exception using
      message = 'Δεν επιτρέπεται η αλλαγή αυτών των στοιχείων του προφίλ.',
      errcode = '42501', hint = 'profile_field_locked';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

-- progress/score_events: derive family_id from the profile and reject a
-- mismatched value supplied by the client.
create or replace function public.derive_family_from_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_family_id uuid;
begin
  select p.family_id into v_family_id
  from public.profiles p
  where p.id = new.profile_id;
  if v_family_id is null then
    raise exception using
      message = 'Δεν βρέθηκε το προφίλ.',
      errcode = '23503', hint = 'profile_not_found';
  end if;
  if new.family_id is not null and new.family_id is distinct from v_family_id then
    raise exception using
      message = 'Η οικογένεια δεν ταιριάζει με το προφίλ.',
      errcode = '42501', hint = 'family_mismatch';
  end if;
  new.family_id := v_family_id;
  return new;
end;
$$;

-- battle_players: derive family_id from the battle and require the
-- profile to belong to the same family.
create or replace function public.derive_family_from_battle()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_battle_family_id uuid;
  v_profile_family_id uuid;
begin
  select b.family_id into v_battle_family_id
  from public.battles b
  where b.id = new.battle_id;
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
  new.updated_at := now();
  return new;
end;
$$;

create or replace function public.bump_progress_version()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.version := old.version + 1;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists families_set_updated_at on public.families;
create trigger families_set_updated_at
  before update on public.families
  for each row execute function public.set_updated_at();

drop trigger if exists profiles_guard_update on public.profiles;
create trigger profiles_guard_update
  before update on public.profiles
  for each row execute function public.guard_profile_update();

drop trigger if exists progress_derive_family on public.progress;
create trigger progress_derive_family
  before insert or update on public.progress
  for each row execute function public.derive_family_from_profile();

drop trigger if exists progress_bump_version on public.progress;
create trigger progress_bump_version
  before update on public.progress
  for each row execute function public.bump_progress_version();

drop trigger if exists score_events_derive_family on public.score_events;
create trigger score_events_derive_family
  before insert or update on public.score_events
  for each row execute function public.derive_family_from_profile();

drop trigger if exists battles_set_updated_at on public.battles;
create trigger battles_set_updated_at
  before update on public.battles
  for each row execute function public.set_updated_at();

drop trigger if exists battle_players_derive_family on public.battle_players;
create trigger battle_players_derive_family
  before insert or update on public.battle_players
  for each row execute function public.derive_family_from_battle();

-- ---------------------------------------------------------------------------
-- Identity helpers (used by RLS policies and RPCs)
-- ---------------------------------------------------------------------------

create or replace function public.current_profile_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select p.id
  from public.profiles p
  where p.auth_user_id = auth.uid()
$$;

create or replace function public.current_family_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select p.family_id
  from public.profiles p
  where p.auth_user_id = auth.uid()
$$;

create or replace function public.is_parent()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles p
    where p.auth_user_id = auth.uid() and p.role = 'parent'
  )
$$;

-- Internal: the caller's profile row, or a Greek error. Not granted to
-- clients; security-definer RPCs call it as the function owner.
create or replace function public.require_current_profile()
returns public.profiles
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles;
begin
  select p.* into v_profile
  from public.profiles p
  where p.auth_user_id = auth.uid();
  if not found then
    raise exception using
      message = 'Χρειάζεται σύνδεση με προφίλ για αυτή την ενέργεια.',
      errcode = '42501', hint = 'profile_required';
  end if;
  return v_profile;
end;
$$;

-- ---------------------------------------------------------------------------
-- Battle internals
-- ---------------------------------------------------------------------------

-- Six-character join code from an unambiguous alphabet (no 0/1/I/L/O).
-- Randomness comes from gen_random_uuid(); its version/variant bytes are
-- skipped, and bytes >= 248 are rejected so modulo 31 stays unbiased.
create or replace function public.generate_battle_code()
returns text
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_alphabet constant text := '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  v_code text := '';
  v_bytes bytea;
  v_i integer;
  v_byte integer;
begin
  while char_length(v_code) < 6 loop
    v_bytes := decode(replace(gen_random_uuid()::text, '-', ''), 'hex');
    for v_i in 0 .. 15 loop
      exit when char_length(v_code) >= 6;
      continue when v_i in (6, 8);
      v_byte := get_byte(v_bytes, v_i);
      continue when v_byte >= 248;
      v_code := v_code || substr(v_alphabet, (v_byte % 31) + 1, 1);
    end loop;
  end loop;
  return v_code;
end;
$$;

create or replace function public.generate_battle_seed()
returns bigint
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_bytes bytea := decode(replace(gen_random_uuid()::text, '-', ''), 'hex');
begin
  return (
    (get_byte(v_bytes, 0)::bigint << 24)
    | (get_byte(v_bytes, 1)::bigint << 16)
    | (get_byte(v_bytes, 2)::bigint << 8)
    | get_byte(v_bytes, 3)::bigint
  ) & 2147483647;
end;
$$;

-- Uniform battle payload for every battle RPC:
--   { "battle": {...row...}, "players": [{...row...}, ...] }
create or replace function public.battle_state_json(p_battle_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'battle', to_jsonb(b),
    'players', coalesce((
      select jsonb_agg(to_jsonb(bp) order by bp.slot)
      from public.battle_players bp
      where bp.battle_id = b.id
    ), '[]'::jsonb)
  )
  from public.battles b
  where b.id = p_battle_id
$$;

-- Locks the battle row and lazily expires it when its deadline has passed.
-- Returns null when the battle does not exist. Callers then lock player
-- rows (in slot order) to keep a consistent lock ordering.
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
    update public.battles b
    set status = 'expired'
    where b.id = v_battle.id
    returning b.* into v_battle;
    update public.battle_players bp
    set ready = false
    where bp.battle_id = v_battle.id;
  end if;
  return v_battle;
end;
$$;

-- Expires stale active battles of one profile so an abandoned battle does
-- not block creating or joining a new one forever.
create or replace function public.expire_stale_battles_for_profile(p_profile_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  update public.battles b
  set status = 'expired'
  where b.status in ('waiting', 'ready', 'countdown', 'playing')
    and b.expires_at <= now()
    and exists (
      select 1
      from public.battle_players bp
      where bp.battle_id = b.id and bp.profile_id = p_profile_id
    );
end;
$$;

-- Raises when the profile is already in another active battle.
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
      and bp.status <> 'left'
      and b.status in ('waiting', 'ready', 'countdown', 'playing')
      and (p_except_battle_id is null or b.id <> p_except_battle_id)
  ) then
    raise exception using
      message = 'Είσαι ήδη σε μια ενεργή μάχη. Βγες από αυτήν πρώτα.',
      errcode = 'P0001', hint = 'already_in_battle';
  end if;
end;
$$;

-- Shared validation for progress/finish/fail payloads.
create or replace function public.assert_battle_stats(
  p_tiles_cleared integer,
  p_tiles_remaining integer,
  p_score integer,
  p_moves integer
)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_tiles_cleared is null or p_tiles_remaining is null
     or p_score is null or p_moves is null
     or p_tiles_cleared < 0 or p_tiles_remaining < 0
     or p_score < 0 or p_moves < 0
     or p_tiles_cleared > 10000 or p_tiles_remaining > 10000
     or p_score > 10000000 or p_moves > 100000 then
    raise exception using
      message = 'Μη έγκυρα στοιχεία μάχης.',
      errcode = '22023', hint = 'invalid_battle_stats';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Battle RPCs. All return battle_state_json(). Errors carry a Greek
-- message and a stable machine-readable hint.
-- ---------------------------------------------------------------------------

create or replace function public.create_battle(p_level integer)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
  v_battle public.battles;
  v_attempt integer;
  v_constraint text;
begin
  if p_level is null or p_level < 1 or p_level > 30 then
    raise exception using
      message = 'Το επίπεδο της μάχης πρέπει να είναι από 1 έως 30.',
      errcode = '22023', hint = 'invalid_level';
  end if;
  perform public.expire_stale_battles_for_profile(v_profile.id);
  perform public.assert_not_in_active_battle(v_profile.id);

  for v_attempt in 1 .. 10 loop
    begin
      insert into public.battles (family_id, code, level, seed, created_by)
      values (
        v_profile.family_id,
        public.generate_battle_code(),
        p_level,
        public.generate_battle_seed(),
        v_profile.id
      )
      returning * into v_battle;
      exit;
    exception when unique_violation then
      get stacked diagnostics v_constraint = constraint_name;
      if v_constraint <> 'battles_code_active_unique' or v_attempt = 10 then
        raise;
      end if;
    end;
  end loop;

  insert into public.battle_players (battle_id, profile_id, family_id, slot, is_host)
  values (v_battle.id, v_profile.id, v_profile.family_id, 1, true);

  return public.battle_state_json(v_battle.id);
end;
$$;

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

  select bp.* into v_me
  from public.battle_players bp
  where bp.battle_id = v_battle.id and bp.profile_id = v_profile.id
  for update;

  if found then
    if v_me.status = 'left' then
      select count(*) into v_active_players
      from public.battle_players bp
      where bp.battle_id = v_battle.id and bp.status <> 'left';
      if v_active_players >= 2 then
        raise exception using
          message = 'Η μάχη έχει ήδη δύο παίκτες.',
          errcode = 'P0001', hint = 'battle_full';
      end if;
      -- Rejoining a battle you left before it started, same slot.
      update public.battle_players bp
      set status = 'joined', ready = false
      where bp.battle_id = v_battle.id and bp.profile_id = v_profile.id;
    end if;
    return public.battle_state_json(v_battle.id);
  end if;

  select count(*) into v_active_players
  from public.battle_players bp
  where bp.battle_id = v_battle.id and bp.status <> 'left';
  if v_active_players >= 2 then
    raise exception using
      message = 'Η μάχη έχει ήδη δύο παίκτες.',
      errcode = 'P0001', hint = 'battle_full';
  end if;

  -- Slot 2 is free here in practice (the host holds slot 1); if the host
  -- left, the battle was cancelled, so this insert cannot collide.
  insert into public.battle_players (battle_id, profile_id, family_id, slot, is_host)
  values (v_battle.id, v_profile.id, v_profile.family_id, 2, false);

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

-- ready=true for both players starts a 5-second countdown
-- (status 'countdown', starts_at = now() + 5s). Un-readying during the
-- countdown, before starts_at, cancels the countdown.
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

  -- Lock all player rows in slot order before mutating any of them.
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

  if v_players = 2 and v_ready_players = 2 then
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

-- Live progress during play. Values are stored monotonically (greatest
-- seen) so out-of-order or retried calls cannot rewind a player. Calling
-- this after the battle has ended is a no-op that returns current state,
-- which keeps client retries after a race harmless.
create or replace function public.update_battle_progress(
  p_battle_id uuid,
  p_tiles_cleared integer,
  p_tiles_remaining integer,
  p_score integer,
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
  v_battle public.battles;
begin
  perform public.assert_battle_stats(
    p_tiles_cleared, p_tiles_remaining, p_score, p_moves);
  v_battle := public.lock_battle(p_battle_id);
  if v_battle.id is null or v_battle.family_id <> v_profile.family_id then
    raise exception using
      message = 'Δεν βρέθηκε η μάχη.',
      errcode = 'P0002', hint = 'battle_not_found';
  end if;
  if not exists (
    select 1 from public.battle_players bp
    where bp.battle_id = v_battle.id and bp.profile_id = v_profile.id
  ) then
    raise exception using
      message = 'Δεν συμμετέχεις σε αυτή τη μάχη.',
      errcode = '42501', hint = 'not_a_player';
  end if;

  if v_battle.status in ('finished', 'cancelled', 'expired') then
    return public.battle_state_json(v_battle.id);
  end if;
  if v_battle.status not in ('countdown', 'playing')
     or now() < v_battle.starts_at then
    raise exception using
      message = 'Η μάχη δεν έχει ξεκινήσει ακόμη.',
      errcode = 'P0001', hint = 'battle_not_started';
  end if;

  if v_battle.status = 'countdown' then
    update public.battles b set status = 'playing' where b.id = v_battle.id;
  end if;

  update public.battle_players bp
  set status = 'playing',
      tiles_cleared = greatest(bp.tiles_cleared, p_tiles_cleared),
      tiles_remaining = p_tiles_remaining,
      score = greatest(bp.score, p_score),
      moves = greatest(bp.moves, p_moves)
  where bp.battle_id = v_battle.id
    and bp.profile_id = v_profile.id
    and bp.status in ('ready', 'playing');

  return public.battle_state_json(v_battle.id);
end;
$$;

-- First solver wins immediately. If the opponent had already failed, the
-- solver still wins. A second solve arriving shortly after the battle
-- ended (before the client saw the result) is recorded on that player's
-- row without changing the winner.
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
    if v_me.status in ('ready', 'playing')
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

  update public.battle_players bp
  set status = 'finished', ready = false,
      tiles_cleared = greatest(bp.tiles_cleared, p_tiles_cleared),
      tiles_remaining = 0,
      score = greatest(bp.score, p_score),
      moves = greatest(bp.moves, p_moves),
      elapsed_ms = v_elapsed_ms,
      finished_at = now()
  where bp.battle_id = v_battle.id and bp.profile_id = v_profile.id;

  update public.battles b
  set status = 'finished',
      winner_profile_id = v_profile.id,
      finished_at = now()
  where b.id = v_battle.id;

  return public.battle_state_json(v_battle.id);
end;
$$;

-- A failed player waits: if the opponent then solves, the opponent wins;
-- if the opponent also fails (or has left), the battle is a draw.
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
  v_opponent public.battle_players;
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

  select bp.* into v_opponent
  from public.battle_players bp
  where bp.battle_id = v_battle.id and bp.profile_id <> v_profile.id;

  if not found or v_opponent.status in ('failed', 'left') then
    update public.battles b
    set status = 'finished', winner_profile_id = null, finished_at = now()
    where b.id = v_battle.id;
  end if;

  return public.battle_state_json(v_battle.id);
end;
$$;

-- Leaving before the start: a guest's player row is removed (freeing the
-- slot and resetting the host's readiness); the host leaving cancels the
-- battle. Leaving during play is a forfeit: the opponent wins, even if
-- the opponent had already failed.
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
  v_opponent public.battle_players;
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
     or v_me.status = 'left' then
    return public.battle_state_json(v_battle.id);
  end if;

  select bp.* into v_opponent
  from public.battle_players bp
  where bp.battle_id = v_battle.id and bp.profile_id <> v_profile.id;

  if v_battle.status in ('waiting', 'ready')
     or (v_battle.status = 'countdown' and now() < v_battle.starts_at) then
    if v_me.is_host then
      update public.battle_players bp
      set status = 'left', ready = false
      where bp.battle_id = v_battle.id and bp.profile_id = v_profile.id;
      update public.battle_players bp
      set ready = false,
          status = case when bp.status = 'ready' then 'joined' else bp.status end
      where bp.battle_id = v_battle.id and bp.profile_id <> v_profile.id;
      update public.battles b
      set status = 'cancelled', starts_at = null
      where b.id = v_battle.id;
    else
      delete from public.battle_players bp
      where bp.battle_id = v_battle.id and bp.profile_id = v_profile.id;
      update public.battle_players bp
      set ready = false,
          status = case when bp.status = 'ready' then 'joined' else bp.status end
      where bp.battle_id = v_battle.id;
      update public.battles b
      set status = 'waiting', starts_at = null,
          expires_at = now() + interval '15 minutes'
      where b.id = v_battle.id;
    end if;
    return public.battle_state_json(v_battle.id);
  end if;

  -- Countdown has elapsed or the battle is playing: forfeit.
  update public.battle_players bp
  set status = 'left', ready = false,
      elapsed_ms = coalesce(bp.elapsed_ms, greatest(0,
        floor(extract(epoch from (now() - v_battle.starts_at)) * 1000)::bigint)),
      finished_at = coalesce(bp.finished_at, now())
  where bp.battle_id = v_battle.id and bp.profile_id = v_profile.id;

  update public.battles b
  set status = 'finished',
      winner_profile_id = v_opponent.profile_id,
      finished_at = now()
  where b.id = v_battle.id;

  return public.battle_state_json(v_battle.id);
end;
$$;

-- Host-only cancellation before the battle starts. During play the host
-- must use leave_battle (a forfeit) instead.
create or replace function public.cancel_battle(p_battle_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
  v_battle public.battles;
begin
  v_battle := public.lock_battle(p_battle_id);
  if v_battle.id is null or v_battle.family_id <> v_profile.family_id then
    raise exception using
      message = 'Δεν βρέθηκε η μάχη.',
      errcode = 'P0002', hint = 'battle_not_found';
  end if;
  if v_battle.created_by <> v_profile.id then
    raise exception using
      message = 'Μόνο αυτός που δημιούργησε τη μάχη μπορεί να την ακυρώσει.',
      errcode = '42501', hint = 'not_host';
  end if;
  if v_battle.status in ('cancelled', 'expired') then
    return public.battle_state_json(v_battle.id);
  end if;
  if v_battle.status not in ('waiting', 'ready')
     and not (v_battle.status = 'countdown' and now() < v_battle.starts_at) then
    raise exception using
      message = 'Η μάχη έχει ήδη ξεκινήσει και δεν ακυρώνεται.',
      errcode = 'P0001', hint = 'battle_already_started';
  end if;

  update public.battle_players bp
  set ready = false,
      status = case when bp.status = 'ready' then 'joined' else bp.status end
  where bp.battle_id = v_battle.id;
  update public.battles b
  set status = 'cancelled', starts_at = null
  where b.id = v_battle.id;

  return public.battle_state_json(v_battle.id);
end;
$$;

-- Rematch of a finished battle: creates a new waiting battle at the same
-- level with a fresh seed and code. The requester is the host (slot 1)
-- and the other player is pre-joined in slot 2; neither is ready, so
-- both still confirm with set_battle_ready. If a live rematch already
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
  v_opponent_id uuid;
  v_existing_id uuid;
  v_attempt integer;
  v_constraint text;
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

  select bp.profile_id into v_opponent_id
  from public.battle_players bp
  where bp.battle_id = v_old.id and bp.profile_id <> v_profile.id;
  if not exists (
    select 1 from public.battle_players bp
    where bp.battle_id = v_old.id and bp.profile_id = v_profile.id
  ) or v_opponent_id is null then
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

  perform public.expire_stale_battles_for_profile(v_profile.id);
  perform public.expire_stale_battles_for_profile(v_opponent_id);
  perform public.assert_not_in_active_battle(v_profile.id);
  perform public.assert_not_in_active_battle(v_opponent_id);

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
        -- A concurrent rematch won the race; return that battle.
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
  values
    (v_new.id, v_profile.id, v_old.family_id, 1, true),
    (v_new.id, v_opponent_id, v_old.family_id, 2, false);

  return public.battle_state_json(v_new.id);
end;
$$;

-- Lets a client force lazy expiry (for example when reopening a battle
-- screen) and read back the resulting state.
create or replace function public.expire_battle(p_battle_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
  v_battle public.battles;
begin
  v_battle := public.lock_battle(p_battle_id);
  if v_battle.id is null or v_battle.family_id <> v_profile.family_id then
    raise exception using
      message = 'Δεν βρέθηκε η μάχη.',
      errcode = 'P0002', hint = 'battle_not_found';
  end if;
  return public.battle_state_json(v_battle.id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Leaderboard and health check
-- ---------------------------------------------------------------------------

-- Family leaderboard. total_score is the sum of solo best scores per
-- level; battle record counts finished battles only (a forfeit counts as
-- a loss for the player who left and a win for the opponent).
create or replace function public.get_family_leaderboard()
returns table (
  profile_id uuid,
  display_name text,
  avatar text,
  role text,
  total_score bigint,
  current_level integer,
  unlocked_level integer,
  best_scores jsonb,
  best_times_ms jsonb,
  battle_wins bigint,
  battle_losses bigint,
  battle_draws bigint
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
  select
    p.id,
    p.display_name,
    p.avatar,
    p.role,
    coalesce(scores.total, 0)::bigint,
    coalesce(pr.current_level, 1),
    coalesce(pr.unlocked_level, 1),
    coalesce(pr.best_scores, '{}'::jsonb),
    coalesce(pr.best_times_ms, '{}'::jsonb),
    coalesce(stats.wins, 0),
    coalesce(stats.losses, 0),
    coalesce(stats.draws, 0)
  from public.profiles p
  left join public.progress pr on pr.profile_id = p.id
  left join lateral (
    select sum(
      case when e.value ~ '^[0-9]+$' then e.value::bigint else 0 end
    ) as total
    from jsonb_each_text(coalesce(pr.best_scores, '{}'::jsonb)) e
  ) scores on true
  left join lateral (
    select
      count(*) filter (where b.winner_profile_id = p.id) as wins,
      count(*) filter (
        where b.winner_profile_id is not null
          and b.winner_profile_id <> p.id
      ) as losses,
      count(*) filter (where b.winner_profile_id is null) as draws
    from public.battle_players bp
    join public.battles b on b.id = bp.battle_id
    where bp.profile_id = p.id and b.status = 'finished'
  ) stats on true
  where p.family_id = v_profile.family_id
  order by coalesce(scores.total, 0) desc, p.created_at asc;
end;
$$;

-- Keep-alive probe: performs a real database write, throttled to at most
-- one update per hour, so frequent calls stay cheap. Callable by anon.
create or replace function public.health_check()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_row public.health_check;
  v_updated boolean := false;
begin
  insert into public.health_check (id, last_checked_at, check_count)
  values (1, now(), 1)
  on conflict (id) do nothing
  returning * into v_row;
  if found then
    v_updated := true;
  else
    update public.health_check h
    set last_checked_at = now(), check_count = h.check_count + 1
    where h.id = 1
      and h.last_checked_at <= now() - interval '1 hour'
    returning h.* into v_row;
    if found then
      v_updated := true;
    else
      select h.* into v_row
      from public.health_check h
      where h.id = 1;
    end if;
  end if;
  return jsonb_build_object(
    'ok', true,
    'checked_at', v_row.last_checked_at,
    'check_count', v_row.check_count,
    'throttled', not v_updated
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------

alter table public.families enable row level security;
alter table public.profiles enable row level security;
alter table public.progress enable row level security;
alter table public.score_events enable row level security;
alter table public.battles enable row level security;
alter table public.battle_players enable row level security;
alter table public.internal_secrets enable row level security;
alter table public.login_attempts enable row level security;
alter table public.health_check enable row level security;

drop policy if exists families_select_own on public.families;
create policy families_select_own on public.families
  for select to authenticated
  using (id = public.current_family_id());

drop policy if exists profiles_select_family on public.profiles;
create policy profiles_select_family on public.profiles
  for select to authenticated
  using (family_id = public.current_family_id());

-- Own row only; the guard trigger additionally locks role/family/auth.
drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own on public.profiles
  for update to authenticated
  using (id = public.current_profile_id())
  with check (id = public.current_profile_id());

drop policy if exists progress_select_family on public.progress;
create policy progress_select_family on public.progress
  for select to authenticated
  using (family_id = public.current_family_id());

drop policy if exists progress_insert_own on public.progress;
create policy progress_insert_own on public.progress
  for insert to authenticated
  with check (
    profile_id = public.current_profile_id()
    and family_id = public.current_family_id()
  );

drop policy if exists progress_update_own on public.progress;
create policy progress_update_own on public.progress
  for update to authenticated
  using (profile_id = public.current_profile_id())
  with check (
    profile_id = public.current_profile_id()
    and family_id = public.current_family_id()
  );

drop policy if exists score_events_select_family on public.score_events;
create policy score_events_select_family on public.score_events
  for select to authenticated
  using (family_id = public.current_family_id());

drop policy if exists score_events_insert_own on public.score_events;
create policy score_events_insert_own on public.score_events
  for insert to authenticated
  with check (
    profile_id = public.current_profile_id()
    and family_id = public.current_family_id()
  );

-- Battles are read-only for clients; every write goes through an RPC.
drop policy if exists battles_select_family on public.battles;
create policy battles_select_family on public.battles
  for select to authenticated
  using (family_id = public.current_family_id());

drop policy if exists battle_players_select_family on public.battle_players;
create policy battle_players_select_family on public.battle_players
  for select to authenticated
  using (family_id = public.current_family_id());

-- internal_secrets, login_attempts and health_check intentionally have
-- no policies: with RLS enabled and no grants, clients cannot reach them.

-- ---------------------------------------------------------------------------
-- Grants. Start from nothing for clients, then add exactly what the
-- policies above need. A column grant keeps family_code_hash out of
-- client reach; clients must select explicit columns from families
-- instead of *.
-- ---------------------------------------------------------------------------

revoke all on table
  public.families, public.profiles, public.progress, public.score_events,
  public.battles, public.battle_players, public.internal_secrets,
  public.login_attempts, public.health_check
from public, anon, authenticated;

grant select (id, created_at, updated_at)
  on public.families to authenticated;
grant select on public.profiles to authenticated;
grant update (display_name, avatar)
  on public.profiles to authenticated;
grant select, insert, update on public.progress to authenticated;
grant select, insert on public.score_events to authenticated;
grant select on public.battles to authenticated;
grant select on public.battle_players to authenticated;

-- The Edge Function uses the service role, which bypasses RLS.
grant all on table
  public.families, public.profiles, public.progress, public.score_events,
  public.battles, public.battle_players, public.internal_secrets,
  public.login_attempts, public.health_check
to service_role;
grant usage, select on all sequences in schema public to service_role;

revoke execute on function
  public.set_updated_at(),
  public.guard_profile_update(),
  public.derive_family_from_profile(),
  public.derive_family_from_battle(),
  public.bump_progress_version(),
  public.current_profile_id(),
  public.current_family_id(),
  public.is_parent(),
  public.require_current_profile(),
  public.generate_battle_code(),
  public.generate_battle_seed(),
  public.battle_state_json(uuid),
  public.lock_battle(uuid),
  public.expire_stale_battles_for_profile(uuid),
  public.assert_not_in_active_battle(uuid, uuid),
  public.assert_battle_stats(integer, integer, integer, integer),
  public.create_battle(integer),
  public.join_battle(text),
  public.set_battle_ready(uuid, boolean),
  public.update_battle_progress(uuid, integer, integer, integer, integer),
  public.finish_battle(uuid, integer, integer, integer, integer),
  public.fail_battle(uuid, integer, integer, integer, integer),
  public.leave_battle(uuid),
  public.cancel_battle(uuid),
  public.rematch_battle(uuid),
  public.expire_battle(uuid),
  public.get_family_leaderboard(),
  public.health_check()
from public, anon, authenticated;

-- Identity helpers must be executable by authenticated so RLS policy
-- expressions can call them.
grant execute on function
  public.current_profile_id(),
  public.current_family_id(),
  public.is_parent(),
  public.create_battle(integer),
  public.join_battle(text),
  public.set_battle_ready(uuid, boolean),
  public.update_battle_progress(uuid, integer, integer, integer, integer),
  public.finish_battle(uuid, integer, integer, integer, integer),
  public.fail_battle(uuid, integer, integer, integer, integer),
  public.leave_battle(uuid),
  public.cancel_battle(uuid),
  public.rematch_battle(uuid),
  public.expire_battle(uuid),
  public.get_family_leaderboard()
to authenticated;

-- Anonymous keep-alive may only run the throttled health check.
grant execute on function public.health_check() to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Realtime: publish family-visible tables (RLS still applies to
-- subscribers). Replica identity full gives subscribers the old row on
-- updates/deletes.
-- ---------------------------------------------------------------------------

alter table public.profiles replica identity full;
alter table public.progress replica identity full;
alter table public.score_events replica identity full;
alter table public.battles replica identity full;
alter table public.battle_players replica identity full;

do $$
declare
  v_table text;
begin
  if exists (
    select 1 from pg_catalog.pg_publication
    where pubname = 'supabase_realtime'
  ) then
    foreach v_table in array array[
      'profiles', 'progress', 'score_events', 'battles', 'battle_players'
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
