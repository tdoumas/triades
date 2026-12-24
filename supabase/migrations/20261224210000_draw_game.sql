-- «Σκίτσο-Μάντεψε» (draw-and-guess): family battle for 2-4 players.
-- Original game: the drawer secretly gets a Ποιος / Πού / Τι combo of
-- picture cards and draws it; guessers pick from 4 picture options per
-- category. No commercial game's name, cards or artwork are used.
--
-- Builds on the previous migrations; reuses require_current_profile(),
-- generate_battle_code(), generate_battle_seed(), set_updated_at() and
-- current_family_id().
--
-- Game model:
--   * Rounds = number of players when the battle starts; the drawer
--     rotates by slot order so everyone draws once. 90 seconds per round
--     (server-side ends_at), 6-second reveal between rounds.
--   * The server picks the combo + 3 distractors per category from a
--     per-round seed and stores them in draw_rounds. Card ids are
--     who_NN / where_NN / what_NN; counts mirror src/draw/cards.ts.
--   * Scoring at round end: guesser +10 per correct element; drawer +5
--     per element at least one guesser got right (max +15). Final
--     ranking by score, ties share a rank; winner is the sole top
--     scorer with score > 0, else null (draw).
--   * Live strokes travel over a Supabase Realtime Broadcast channel
--     (ephemeral, client-to-client) and are also persisted in batches
--     to draw_strokes via append_draw_strokes(), so a reconnecting or
--     late guesser can reconstruct the drawing. Coordinates 0-1000.
--   * Lazy expiry like the other games; a started battle with any
--     finished round/guess is finalized by score instead of expiring.
--   * Mutual exclusion: a player cannot be in two active battles across
--     tile / spot / draw games (assert functions redefined below).
--
-- Anti-leak model: draw_rounds / draw_guesses / draw_strokes have RLS
-- enabled with NO select policy and no select grant for clients, and
-- they are NOT in the realtime publication. The only read path is
-- get_draw_battle_state(), which includes the secret combo only for the
-- drawer (or after the round finished) and never sends the seed, so
-- guessers cannot derive the answer from the payload. They do receive
-- the 4 options per category (the answer is one of them, by design).
-- Other players' guesses are only revealed after the round ends.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table if not exists public.draw_battles (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families (id) on delete cascade,
  code text not null check (code ~ '^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$'),
  status text not null default 'waiting' check (status in (
    'waiting', 'countdown', 'playing',
    'finished', 'cancelled', 'expired'
  )),
  -- Rounds = players at start (everyone draws once); 0 until started.
  rounds_total smallint not null default 0 check (rounds_total between 0 and 4),
  current_round smallint not null default 1 check (current_round between 1 and 4),
  created_by uuid not null references public.profiles (id) on delete cascade,
  starts_at timestamptz,
  finished_at timestamptz,
  winner_profile_id uuid references public.profiles (id) on delete set null,
  rematch_of uuid references public.draw_battles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '45 minutes')
);

create unique index if not exists draw_battles_code_active_unique
  on public.draw_battles (code)
  where status in ('waiting', 'countdown', 'playing');

create unique index if not exists draw_battles_rematch_active_unique
  on public.draw_battles (rematch_of)
  where rematch_of is not null
    and status in ('waiting', 'countdown', 'playing');

create table if not exists public.draw_players (
  battle_id uuid not null references public.draw_battles (id) on delete cascade,
  profile_id uuid not null references public.profiles (id) on delete cascade,
  family_id uuid not null references public.families (id) on delete cascade,
  slot smallint not null check (slot between 1 and 4),
  is_host boolean not null default false,
  ready boolean not null default false,
  status text not null default 'joined' check (status in (
    'joined', 'ready', 'playing', 'finished', 'left'
  )),
  score integer not null default 0 check (score >= 0),
  rank smallint check (rank is null or rank between 1 and 4),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (battle_id, profile_id),
  unique (battle_id, slot)
);

create unique index if not exists draw_players_one_host_unique
  on public.draw_players (battle_id)
  where is_host;

-- One row per round. combo_* and seed are secret until the round ends
-- (see anti-leak note above); options is the 4 card ids per category
-- shown to guessers, stored shuffled.
create table if not exists public.draw_rounds (
  battle_id uuid not null references public.draw_battles (id) on delete cascade,
  round smallint not null check (round between 1 and 4),
  family_id uuid not null references public.families (id) on delete cascade,
  drawer_profile_id uuid not null references public.profiles (id) on delete cascade,
  seed bigint not null,
  combo_who text not null,
  combo_where text not null,
  combo_what text not null,
  options jsonb not null,
  status text not null default 'playing' check (status in ('playing', 'finished')),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (battle_id, round)
);

create table if not exists public.draw_guesses (
  battle_id uuid not null references public.draw_battles (id) on delete cascade,
  round smallint not null check (round between 1 and 4),
  profile_id uuid not null references public.profiles (id) on delete cascade,
  family_id uuid not null references public.families (id) on delete cascade,
  category text not null check (category in ('who', 'where', 'what')),
  card_id text not null,
  updated_at timestamptz not null default now(),
  primary key (battle_id, round, profile_id, category)
);

-- Persisted stroke batches (append-only). events is a JSON array of
-- {t:'stroke',id,color,width,points:[[x,y],...]} / {t:'undo'} /
-- {t:'clear'} with coordinates normalized to 0-1000.
create table if not exists public.draw_strokes (
  id bigint generated always as identity primary key,
  battle_id uuid not null references public.draw_battles (id) on delete cascade,
  round smallint not null check (round between 1 and 4),
  family_id uuid not null references public.families (id) on delete cascade,
  events jsonb not null,
  created_at timestamptz not null default now()
);

create index if not exists draw_battles_family_status_idx
  on public.draw_battles (family_id, status, created_at desc);
create index if not exists draw_players_profile_idx
  on public.draw_players (profile_id);
create index if not exists draw_strokes_battle_round_idx
  on public.draw_strokes (battle_id, round, id);

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------

create or replace function public.derive_family_from_draw_battle()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_battle_family_id uuid;
begin
  select db.family_id into v_battle_family_id
  from public.draw_battles db
  where db.id = new.battle_id;
  if v_battle_family_id is null then
    raise exception using
      message = 'Δεν βρέθηκε η μάχη.',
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

drop trigger if exists draw_battles_set_updated_at on public.draw_battles;
create trigger draw_battles_set_updated_at
  before update on public.draw_battles
  for each row execute function public.set_updated_at();

drop trigger if exists draw_players_derive_family on public.draw_players;
create trigger draw_players_derive_family
  before insert or update on public.draw_players
  for each row execute function public.derive_family_from_draw_battle();

drop trigger if exists draw_players_set_updated_at on public.draw_players;
create trigger draw_players_set_updated_at
  before update on public.draw_players
  for each row execute function public.set_updated_at();

drop trigger if exists draw_rounds_derive_family on public.draw_rounds;
create trigger draw_rounds_derive_family
  before insert or update on public.draw_rounds
  for each row execute function public.derive_family_from_draw_battle();

drop trigger if exists draw_guesses_derive_family on public.draw_guesses;
create trigger draw_guesses_derive_family
  before insert or update on public.draw_guesses
  for each row execute function public.derive_family_from_draw_battle();

drop trigger if exists draw_strokes_derive_family on public.draw_strokes;
create trigger draw_strokes_derive_family
  before insert or update on public.draw_strokes
  for each row execute function public.derive_family_from_draw_battle();

-- ---------------------------------------------------------------------------
-- Internal helpers (not granted to clients)
-- ---------------------------------------------------------------------------

-- Card counts per category; MUST mirror src/draw/cards.ts.
create or replace function public.draw_card_count(p_category text)
returns integer
language sql
immutable
set search_path = ''
as $$
  select case p_category
    when 'who' then 48
    when 'where' then 36
    when 'what' then 48
    else 0
  end
$$;

-- Deterministic 1..p_count pick from a seed + salt.
create or replace function public.draw_pick_index(
  p_seed bigint,
  p_salt text,
  p_count integer
)
returns integer
language sql
immutable
set search_path = ''
as $$
  select 1 + (
    ('x' || substr(md5(p_seed::text || ':' || p_salt), 1, 7))::bit(28)::integer
    % p_count
  )
$$;

create or replace function public.draw_card_id(p_category text, p_index integer)
returns text
language sql
immutable
set search_path = ''
as $$
  select p_category || '_' || lpad(p_index::text, 2, '0')
$$;

-- Creates a round row: combo + shuffled options derived from a fresh
-- seed. Callers hold the battle lock.
create or replace function public.create_draw_round(
  p_battle_id uuid,
  p_round integer,
  p_drawer_profile_id uuid,
  p_starts_at timestamptz
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_family_id uuid;
  v_seed bigint := public.generate_battle_seed();
  v_category text;
  v_count integer;
  v_answer integer;
  v_picks integer[];
  v_try integer;
  v_options jsonb := '{}'::jsonb;
  v_combo jsonb := '{}'::jsonb;
  v_shuffled text[];
begin
  select db.family_id into v_family_id
  from public.draw_battles db
  where db.id = p_battle_id;

  foreach v_category in array array['who', 'where', 'what'] loop
    v_count := public.draw_card_count(v_category);
    v_answer := public.draw_pick_index(v_seed, v_category || ':answer', v_count);
    v_picks := array[v_answer];
    v_try := 0;
    while cardinality(v_picks) < 4 loop
      v_try := v_try + 1;
      declare
        v_candidate integer := public.draw_pick_index(
          v_seed, v_category || ':distractor:' || v_try::text, v_count);
      begin
        if not (v_candidate = any (v_picks)) then
          v_picks := v_picks || v_candidate;
        end if;
      end;
    end loop;
    select array_agg(card_id order by md5(v_seed::text || ':' || v_category || ':' || card_id))
      into v_shuffled
    from (
      select public.draw_card_id(v_category, pick) as card_id
      from unnest(v_picks) as pick
    ) picked;
    v_combo := v_combo || jsonb_build_object(
      v_category, public.draw_card_id(v_category, v_answer));
    v_options := v_options || jsonb_build_object(
      v_category, to_jsonb(v_shuffled));
  end loop;

  insert into public.draw_rounds (
    battle_id, round, family_id, drawer_profile_id, seed,
    combo_who, combo_where, combo_what, options, starts_at, ends_at)
  values (
    p_battle_id, p_round::smallint, v_family_id, p_drawer_profile_id, v_seed,
    v_combo ->> 'who', v_combo ->> 'where', v_combo ->> 'what', v_options,
    p_starts_at, p_starts_at + interval '90 seconds')
  on conflict (battle_id, round) do nothing;
end;
$$;

-- Drawer of round p_round: p_round-th player in slot order (the set of
-- players at start; lobby leavers were deleted, mid-game leavers keep
-- their row so rotation stays stable).
create or replace function public.draw_drawer_for_round(
  p_battle_id uuid,
  p_round integer
)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select dp.profile_id
  from public.draw_players dp
  where dp.battle_id = p_battle_id
  order by dp.slot
  offset greatest(p_round - 1, 0)
  limit 1
$$;

-- Filtered state payload for one caller. The secret combo is included
-- only for the drawer or after the round finished; the seed is never
-- included. Other players' guesses appear only in the reveal of the
-- most recent finished round.
create or replace function public.draw_battle_state_json(
  p_battle_id uuid,
  p_caller_profile_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_battle public.draw_battles;
  v_round public.draw_rounds;
  v_reveal public.draw_rounds;
  v_found boolean;
begin
  select db.* into v_battle
  from public.draw_battles db
  where db.id = p_battle_id;
  v_found := found;
  if not v_found then
    return null;
  end if;

  select dr.* into v_round
  from public.draw_rounds dr
  where dr.battle_id = p_battle_id
    and dr.round = v_battle.current_round;

  select dr.* into v_reveal
  from public.draw_rounds dr
  where dr.battle_id = p_battle_id
    and dr.status = 'finished'
  order by dr.round desc
  limit 1;

  return jsonb_build_object(
    'battle', to_jsonb(v_battle),
    'players', coalesce((
      select jsonb_agg(to_jsonb(dp) order by dp.slot)
      from public.draw_players dp
      where dp.battle_id = p_battle_id
    ), '[]'::jsonb),
    'round', case
      when v_round.battle_id is null then null
      else jsonb_build_object(
        'round', v_round.round,
        'drawer_profile_id', v_round.drawer_profile_id,
        'status', v_round.status,
        'starts_at', v_round.starts_at,
        'ends_at', v_round.ends_at,
        'options', v_round.options,
        'combo', case
          when v_round.drawer_profile_id = p_caller_profile_id
            or v_round.status = 'finished'
            or v_battle.status = 'finished'
          then jsonb_build_object(
            'who', v_round.combo_who,
            'where', v_round.combo_where,
            'what', v_round.combo_what)
          else null
        end,
        'my_guesses', coalesce((
          select jsonb_object_agg(dg.category, dg.card_id)
          from public.draw_guesses dg
          where dg.battle_id = p_battle_id
            and dg.round = v_round.round
            and dg.profile_id = p_caller_profile_id
        ), '{}'::jsonb)
      )
    end,
    'reveal', case
      when v_reveal.battle_id is null then null
      else jsonb_build_object(
        'round', v_reveal.round,
        'drawer_profile_id', v_reveal.drawer_profile_id,
        'combo', jsonb_build_object(
          'who', v_reveal.combo_who,
          'where', v_reveal.combo_where,
          'what', v_reveal.combo_what),
        'guesses', coalesce((
          select jsonb_object_agg(per_player.profile_id, per_player.picks)
          from (
            select dg.profile_id,
                   jsonb_object_agg(dg.category, dg.card_id) as picks
            from public.draw_guesses dg
            where dg.battle_id = p_battle_id
              and dg.round = v_reveal.round
            group by dg.profile_id
          ) per_player
        ), '{}'::jsonb)
      )
    end
  );
end;
$$;

-- Finalizes the battle by current scores. Callers hold the battle lock.
create or replace function public.finalize_draw_battle(p_battle_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_battle public.draw_battles;
  v_found boolean;
  v_top_score integer;
  v_top_count integer;
  v_winner uuid;
begin
  select db.* into v_battle
  from public.draw_battles db
  where db.id = p_battle_id
  for update;
  v_found := found;
  if not v_found or v_battle.status = 'finished' then
    return;
  end if;

  perform 1
  from public.draw_players dp
  where dp.battle_id = v_battle.id
  order by dp.slot
  for update;

  with ranked as (
    select
      dp.profile_id,
      (rank() over (order by dp.score desc))::smallint as computed_rank
    from public.draw_players dp
    where dp.battle_id = v_battle.id
  )
  update public.draw_players dp
  set rank = ranked.computed_rank
  from ranked
  where dp.battle_id = v_battle.id
    and dp.profile_id = ranked.profile_id;

  select max(dp.score) into v_top_score
  from public.draw_players dp
  where dp.battle_id = v_battle.id;

  if v_top_score is not null and v_top_score > 0 then
    select count(*) into v_top_count
    from public.draw_players dp
    where dp.battle_id = v_battle.id and dp.score = v_top_score;
    if v_top_count = 1 then
      select dp.profile_id into v_winner
      from public.draw_players dp
      where dp.battle_id = v_battle.id and dp.score = v_top_score;
    end if;
  end if;

  update public.draw_players dp
  set status = 'finished', ready = false
  where dp.battle_id = v_battle.id and dp.status <> 'left';

  update public.draw_battles db
  set status = 'finished',
      winner_profile_id = v_winner,
      finished_at = coalesce(db.finished_at, now())
  where db.id = v_battle.id;
end;
$$;

-- Scores and closes the current round, then either creates the next
-- round (6-second reveal first; rounds whose drawer left are skipped)
-- or finalizes the battle. p_force_end ends the battle after scoring
-- regardless of remaining rounds. Callers hold the battle lock.
-- Idempotent for an already-finished round.
create or replace function public.finalize_draw_round(
  p_battle_id uuid,
  p_force_end boolean default false
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_battle public.draw_battles;
  v_round public.draw_rounds;
  v_found boolean;
  v_active integer;
  v_next integer;
  v_drawer uuid;
  v_drawer_status text;
begin
  select db.* into v_battle
  from public.draw_battles db
  where db.id = p_battle_id
  for update;
  v_found := found;
  if not v_found or v_battle.status in ('finished', 'cancelled', 'expired') then
    return;
  end if;

  select dr.* into v_round
  from public.draw_rounds dr
  where dr.battle_id = p_battle_id
    and dr.round = v_battle.current_round
  for update;
  v_found := found;

  if v_found and v_round.status = 'playing' then
    perform 1
    from public.draw_players dp
    where dp.battle_id = v_battle.id
    order by dp.slot
    for update;

    -- Guesser points: +10 per correct element.
    update public.draw_players dp
    set score = dp.score + coalesce((
      select count(*) * 10
      from public.draw_guesses dg
      where dg.battle_id = v_battle.id
        and dg.round = v_round.round
        and dg.profile_id = dp.profile_id
        and (
          (dg.category = 'who' and dg.card_id = v_round.combo_who)
          or (dg.category = 'where' and dg.card_id = v_round.combo_where)
          or (dg.category = 'what' and dg.card_id = v_round.combo_what)
        )
    ), 0)
    where dp.battle_id = v_battle.id
      and dp.profile_id <> v_round.drawer_profile_id;

    -- Drawer points: +5 per element guessed by at least one guesser.
    update public.draw_players dp
    set score = dp.score + 5 * (
      (case when exists (
        select 1 from public.draw_guesses dg
        where dg.battle_id = v_battle.id and dg.round = v_round.round
          and dg.category = 'who' and dg.card_id = v_round.combo_who
          and dg.profile_id <> v_round.drawer_profile_id
      ) then 1 else 0 end)
      + (case when exists (
        select 1 from public.draw_guesses dg
        where dg.battle_id = v_battle.id and dg.round = v_round.round
          and dg.category = 'where' and dg.card_id = v_round.combo_where
          and dg.profile_id <> v_round.drawer_profile_id
      ) then 1 else 0 end)
      + (case when exists (
        select 1 from public.draw_guesses dg
        where dg.battle_id = v_battle.id and dg.round = v_round.round
          and dg.category = 'what' and dg.card_id = v_round.combo_what
          and dg.profile_id <> v_round.drawer_profile_id
      ) then 1 else 0 end)
    )
    where dp.battle_id = v_battle.id
      and dp.profile_id = v_round.drawer_profile_id;

    update public.draw_rounds dr
    set status = 'finished', finished_at = now()
    where dr.battle_id = v_battle.id and dr.round = v_round.round;
  end if;

  select count(*) into v_active
  from public.draw_players dp
  where dp.battle_id = v_battle.id and dp.status <> 'left';

  if p_force_end or v_active < 2 then
    perform public.finalize_draw_battle(v_battle.id);
    return;
  end if;

  v_next := v_battle.current_round + 1;
  while v_next <= v_battle.rounds_total loop
    v_drawer := public.draw_drawer_for_round(v_battle.id, v_next);
    select dp.status into v_drawer_status
    from public.draw_players dp
    where dp.battle_id = v_battle.id and dp.profile_id = v_drawer;
    exit when v_drawer is not null and v_drawer_status <> 'left';
    v_next := v_next + 1;
  end loop;

  if v_next > v_battle.rounds_total then
    perform public.finalize_draw_battle(v_battle.id);
    return;
  end if;

  update public.draw_battles db
  set status = 'playing',
      current_round = v_next::smallint,
      expires_at = now() + interval '45 minutes'
  where db.id = v_battle.id;

  perform public.create_draw_round(
    v_battle.id, v_next, v_drawer, now() + interval '6 seconds');
end;
$$;

-- Locks the battle and lazily expires/finalizes it past its deadline.
create or replace function public.lock_draw_battle(p_battle_id uuid)
returns public.draw_battles
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_battle public.draw_battles;
  v_found boolean;
  v_has_progress boolean;
begin
  select db.* into v_battle
  from public.draw_battles db
  where db.id = p_battle_id
  for update;
  v_found := found;
  if not v_found then
    return null;
  end if;
  if v_battle.status in ('waiting', 'countdown', 'playing')
     and v_battle.expires_at <= now() then
    select exists (
      select 1 from public.draw_rounds dr
      where dr.battle_id = v_battle.id and dr.status = 'finished'
    ) or exists (
      select 1 from public.draw_guesses dg
      where dg.battle_id = v_battle.id
    ) into v_has_progress;
    if v_battle.status in ('countdown', 'playing') and v_has_progress then
      perform public.finalize_draw_round(v_battle.id, true);
    else
      update public.draw_battles db
      set status = 'expired'
      where db.id = v_battle.id;
      update public.draw_players dp
      set ready = false
      where dp.battle_id = v_battle.id;
    end if;
    select db.* into v_battle
    from public.draw_battles db
    where db.id = p_battle_id;
  end if;
  return v_battle;
end;
$$;

create or replace function public.expire_stale_draw_battles_for_profile(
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
    select db.id
    from public.draw_battles db
    where db.status in ('waiting', 'countdown', 'playing')
      and db.expires_at <= now()
      and exists (
        select 1
        from public.draw_players dp
        where dp.battle_id = db.id and dp.profile_id = p_profile_id
      )
    order by db.id
  loop
    perform public.lock_draw_battle(v_battle_id);
  end loop;
end;
$$;

-- Mutual exclusion across all three games. Cross-game checks ignore
-- battles past expiry (they finalize/expire on next touch), matching
-- the spot migration's approach.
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
  ) then
    raise exception using
      message = 'Είσαι ήδη σε μια ενεργή μάχη. Βγες από αυτήν πρώτα.',
      errcode = 'P0001', hint = 'already_in_battle';
  end if;
end;
$$;

-- Redefined so tile and spot games also respect an active draw battle.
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
  ) then
    raise exception using
      message = 'Είσαι ήδη σε μια ενεργή μάχη. Βγες από αυτήν πρώτα.',
      errcode = 'P0001', hint = 'already_in_battle';
  end if;
end;
$$;

-- Starts the match once everyone is ready: rounds = players, round 1
-- drawer is the lowest slot, drawing starts after a 5-second countdown
-- (the drawer sees the combo during the countdown).
create or replace function public.start_draw_battle(p_battle_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_players integer;
  v_drawer uuid;
begin
  select count(*) into v_players
  from public.draw_players dp
  where dp.battle_id = p_battle_id and dp.status <> 'left';

  update public.draw_players dp
  set status = 'ready'
  where dp.battle_id = p_battle_id and dp.status <> 'left';

  update public.draw_battles db
  set status = 'countdown',
      rounds_total = v_players::smallint,
      current_round = 1,
      starts_at = now() + interval '5 seconds',
      expires_at = now() + interval '45 minutes'
  where db.id = p_battle_id;

  v_drawer := public.draw_drawer_for_round(p_battle_id, 1);
  perform public.create_draw_round(
    p_battle_id, 1, v_drawer, now() + interval '5 seconds');
end;
$$;

-- ---------------------------------------------------------------------------
-- RPCs. All return draw_battle_state_json() filtered for the caller
-- (append/get strokes return small payloads). Greek error messages with
-- stable hints, like the other games.
-- ---------------------------------------------------------------------------

create or replace function public.create_draw_battle()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
  v_battle public.draw_battles;
  v_attempt integer;
  v_constraint text;
begin
  perform public.expire_stale_draw_battles_for_profile(v_profile.id);
  perform public.expire_stale_spot_battles_for_profile(v_profile.id);
  perform public.expire_stale_battles_for_profile(v_profile.id);
  perform public.assert_not_in_active_draw_battle(v_profile.id);

  for v_attempt in 1 .. 10 loop
    begin
      insert into public.draw_battles (family_id, code, created_by)
      values (
        v_profile.family_id,
        public.generate_battle_code(),
        v_profile.id
      )
      returning * into v_battle;
      exit;
    exception when unique_violation then
      get stacked diagnostics v_constraint = constraint_name;
      if v_constraint <> 'draw_battles_code_active_unique'
         or v_attempt = 10 then
        raise;
      end if;
    end;
  end loop;

  insert into public.draw_players (battle_id, profile_id, family_id, slot, is_host)
  values (v_battle.id, v_profile.id, v_profile.family_id, 1, true);

  return public.draw_battle_state_json(v_battle.id, v_profile.id);
end;
$$;

create or replace function public.join_draw_battle(p_code text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
  v_code text := upper(regexp_replace(coalesce(p_code, ''), '[\s-]', '', 'g'));
  v_battle public.draw_battles;
  v_battle_id uuid;
  v_me public.draw_players;
  v_found boolean;
  v_active_players integer;
  v_slot smallint;
begin
  if v_code !~ '^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$' then
    raise exception using
      message = 'Μη έγκυρος κωδικός μάχης.',
      errcode = '22023', hint = 'invalid_battle_code';
  end if;

  select db.id into v_battle_id
  from public.draw_battles db
  where db.code = v_code
    and db.family_id = v_profile.family_id
    and db.status in ('waiting', 'countdown', 'playing')
  order by db.created_at desc
  limit 1;
  if v_battle_id is null then
    raise exception using
      message = 'Δεν βρέθηκε ενεργή μάχη με αυτόν τον κωδικό.',
      errcode = 'P0002', hint = 'battle_not_found';
  end if;

  v_battle := public.lock_draw_battle(v_battle_id);

  perform public.expire_stale_draw_battles_for_profile(v_profile.id);
  perform public.expire_stale_spot_battles_for_profile(v_profile.id);
  perform public.expire_stale_battles_for_profile(v_profile.id);
  perform public.assert_not_in_active_draw_battle(v_profile.id, v_battle.id);

  perform 1
  from public.draw_players dp
  where dp.battle_id = v_battle.id
  order by dp.slot
  for update;

  select dp.* into v_me
  from public.draw_players dp
  where dp.battle_id = v_battle.id and dp.profile_id = v_profile.id;
  v_found := found;

  if v_found and v_me.status <> 'left' then
    return public.draw_battle_state_json(v_battle.id, v_profile.id);
  end if;

  if v_battle.status <> 'waiting' then
    raise exception using
      message = 'Η μάχη δεν δέχεται πλέον παίκτες.',
      errcode = 'P0001', hint = 'battle_not_joinable';
  end if;

  select count(*) into v_active_players
  from public.draw_players dp
  where dp.battle_id = v_battle.id and dp.status <> 'left';
  if v_active_players >= 4 then
    raise exception using
      message = 'Η μάχη έχει ήδη τέσσερις παίκτες.',
      errcode = 'P0001', hint = 'battle_full';
  end if;

  if v_found then
    update public.draw_players dp
    set status = 'joined', ready = false, is_host = false, rank = null
    where dp.battle_id = v_battle.id and dp.profile_id = v_profile.id;
  else
    delete from public.draw_players dp
    where dp.battle_id = v_battle.id and dp.status = 'left';

    select min(candidate.slot)::smallint into v_slot
    from generate_series(1, 4) as candidate(slot)
    where not exists (
      select 1 from public.draw_players dp
      where dp.battle_id = v_battle.id and dp.slot = candidate.slot
    );
    if v_slot is null then
      raise exception using
        message = 'Η μάχη έχει ήδη τέσσερις παίκτες.',
        errcode = 'P0001', hint = 'battle_full';
    end if;

    insert into public.draw_players (battle_id, profile_id, family_id, slot, is_host)
    values (v_battle.id, v_profile.id, v_profile.family_id, v_slot, false);
  end if;

  update public.draw_battles db
  set expires_at = now() + interval '45 minutes'
  where db.id = v_battle.id;

  return public.draw_battle_state_json(v_battle.id, v_profile.id);
end;
$$;

create or replace function public.set_draw_ready(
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
  v_battle public.draw_battles;
  v_players integer;
  v_ready_players integer;
begin
  v_battle := public.lock_draw_battle(p_battle_id);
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
    select 1 from public.draw_players dp
    where dp.battle_id = v_battle.id
      and dp.profile_id = v_profile.id
      and dp.status in ('joined', 'ready')
  ) then
    raise exception using
      message = 'Δεν συμμετέχεις σε αυτή τη μάχη.',
      errcode = '42501', hint = 'not_a_player';
  end if;

  perform 1
  from public.draw_players dp
  where dp.battle_id = v_battle.id
  order by dp.slot
  for update;

  update public.draw_players dp
  set ready = p_ready,
      status = case when p_ready then 'ready' else 'joined' end
  where dp.battle_id = v_battle.id and dp.profile_id = v_profile.id;

  select count(*), count(*) filter (where dp.ready)
  into v_players, v_ready_players
  from public.draw_players dp
  where dp.battle_id = v_battle.id and dp.status <> 'left';

  if v_players >= 2 and v_ready_players = v_players then
    perform public.start_draw_battle(v_battle.id);
  else
    -- Back to the lobby; drop any round created for a cancelled start.
    delete from public.draw_rounds dr where dr.battle_id = v_battle.id;
    update public.draw_battles db
    set status = 'waiting', starts_at = null, rounds_total = 0,
        current_round = 1,
        expires_at = now() + interval '45 minutes'
    where db.id = v_battle.id;
  end if;

  return public.draw_battle_state_json(v_battle.id, v_profile.id);
end;
$$;

-- Read path for clients (polling + after broadcast pings). Also lazily
-- finalizes an overdue round so an idle drawer cannot stall the match:
-- any participant's poll after ends_at (+2s grace) closes the round.
create or replace function public.get_draw_battle_state(p_battle_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
  v_battle public.draw_battles;
  v_round public.draw_rounds;
begin
  v_battle := public.lock_draw_battle(p_battle_id);
  if v_battle.id is null or v_battle.family_id <> v_profile.family_id then
    raise exception using
      message = 'Δεν βρέθηκε η μάχη.',
      errcode = 'P0002', hint = 'battle_not_found';
  end if;
  if not exists (
    select 1 from public.draw_players dp
    where dp.battle_id = v_battle.id and dp.profile_id = v_profile.id
  ) then
    raise exception using
      message = 'Δεν συμμετέχεις σε αυτή τη μάχη.',
      errcode = '42501', hint = 'not_a_player';
  end if;

  if v_battle.status in ('countdown', 'playing') then
    select dr.* into v_round
    from public.draw_rounds dr
    where dr.battle_id = v_battle.id
      and dr.round = v_battle.current_round;
    if v_round.battle_id is not null
       and v_round.status = 'playing'
       and now() > v_round.ends_at + interval '2 seconds' then
      perform public.finalize_draw_round(v_battle.id);
    elsif v_battle.status = 'countdown'
       and v_battle.starts_at is not null
       and now() >= v_battle.starts_at then
      update public.draw_players dp
      set status = 'playing'
      where dp.battle_id = v_battle.id and dp.status = 'ready';
      update public.draw_battles db
      set status = 'playing'
      where db.id = v_battle.id;
    end if;
  end if;

  return public.draw_battle_state_json(v_battle.id, v_profile.id);
end;
$$;

create or replace function public.submit_draw_guess(
  p_battle_id uuid,
  p_round integer,
  p_category text,
  p_card_id text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
  v_battle public.draw_battles;
  v_round public.draw_rounds;
  v_me public.draw_players;
  v_found boolean;
begin
  if p_category is null or p_category not in ('who', 'where', 'what')
     or p_card_id is null or p_card_id !~ '^(who|where|what)_[0-9]{2}$' then
    raise exception using
      message = 'Μη έγκυρη απάντηση.',
      errcode = '22023', hint = 'invalid_guess';
  end if;

  v_battle := public.lock_draw_battle(p_battle_id);
  if v_battle.id is null or v_battle.family_id <> v_profile.family_id then
    raise exception using
      message = 'Δεν βρέθηκε η μάχη.',
      errcode = 'P0002', hint = 'battle_not_found';
  end if;

  select dp.* into v_me
  from public.draw_players dp
  where dp.battle_id = v_battle.id and dp.profile_id = v_profile.id;
  v_found := found;
  if not v_found or v_me.status = 'left' then
    raise exception using
      message = 'Δεν συμμετέχεις σε αυτή τη μάχη.',
      errcode = '42501', hint = 'not_a_player';
  end if;

  select dr.* into v_round
  from public.draw_rounds dr
  where dr.battle_id = v_battle.id
    and dr.round = v_battle.current_round
  for update;
  v_found := found;

  if v_battle.status not in ('countdown', 'playing')
     or not v_found
     or v_round.status <> 'playing'
     or p_round is distinct from v_battle.current_round then
    raise exception using
      message = 'Ο γύρος δεν παίζεται τώρα.',
      errcode = 'P0001', hint = 'round_not_playing';
  end if;
  if v_round.drawer_profile_id = v_profile.id then
    raise exception using
      message = 'Ο ζωγράφος δεν μαντεύει!',
      errcode = 'P0001', hint = 'drawer_cannot_guess';
  end if;
  if now() < v_round.starts_at then
    raise exception using
      message = 'Ο γύρος δεν έχει ξεκινήσει ακόμη.',
      errcode = 'P0001', hint = 'round_not_started';
  end if;
  if now() > v_round.ends_at + interval '2 seconds' then
    perform public.finalize_draw_round(v_battle.id);
    raise exception using
      message = 'Ο γύρος τελείωσε!',
      errcode = 'P0001', hint = 'round_over';
  end if;
  if not (v_round.options -> p_category @> to_jsonb(p_card_id)) then
    raise exception using
      message = 'Αυτή η κάρτα δεν είναι στις επιλογές.',
      errcode = '22023', hint = 'invalid_guess';
  end if;

  insert into public.draw_guesses (
    battle_id, round, profile_id, family_id, category, card_id)
  values (
    v_battle.id, v_round.round, v_profile.id, v_battle.family_id,
    p_category, p_card_id)
  on conflict (battle_id, round, profile_id, category)
  do update set card_id = excluded.card_id, updated_at = now();

  update public.draw_players dp
  set status = 'playing'
  where dp.battle_id = v_battle.id
    and dp.profile_id = v_profile.id
    and dp.status = 'ready';

  return public.draw_battle_state_json(v_battle.id, v_profile.id);
end;
$$;

-- Drawer ends the round early, or anyone finalizes after the timer.
-- Stale round numbers just return the fresh state.
create or replace function public.finish_draw_round(
  p_battle_id uuid,
  p_round integer
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
  v_battle public.draw_battles;
  v_round public.draw_rounds;
  v_found boolean;
  v_drawer_left boolean;
begin
  v_battle := public.lock_draw_battle(p_battle_id);
  if v_battle.id is null or v_battle.family_id <> v_profile.family_id then
    raise exception using
      message = 'Δεν βρέθηκε η μάχη.',
      errcode = 'P0002', hint = 'battle_not_found';
  end if;
  if not exists (
    select 1 from public.draw_players dp
    where dp.battle_id = v_battle.id and dp.profile_id = v_profile.id
  ) then
    raise exception using
      message = 'Δεν συμμετέχεις σε αυτή τη μάχη.',
      errcode = '42501', hint = 'not_a_player';
  end if;

  if v_battle.status in ('countdown', 'playing')
     and p_round = v_battle.current_round then
    select dr.* into v_round
    from public.draw_rounds dr
    where dr.battle_id = v_battle.id
      and dr.round = v_battle.current_round
    for update;
    v_found := found;
    if v_found and v_round.status = 'playing' then
      select exists (
        select 1 from public.draw_players dp
        where dp.battle_id = v_battle.id
          and dp.profile_id = v_round.drawer_profile_id
          and dp.status = 'left'
      ) into v_drawer_left;
      if (v_round.drawer_profile_id = v_profile.id
            and now() >= v_round.starts_at)
         or v_drawer_left
         or now() > v_round.ends_at + interval '2 seconds' then
        perform public.finalize_draw_round(v_battle.id);
      end if;
    end if;
  end if;

  return public.draw_battle_state_json(v_battle.id, v_profile.id);
end;
$$;

-- Persist a batch of stroke events (drawer only). Live delivery is via
-- Broadcast; this is the reconstruction log for reconnects.
create or replace function public.append_draw_strokes(
  p_battle_id uuid,
  p_round integer,
  p_events jsonb
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
  v_battle public.draw_battles;
  v_round public.draw_rounds;
  v_found boolean;
begin
  if p_events is null
     or jsonb_typeof(p_events) <> 'array'
     or jsonb_array_length(p_events) < 1
     or jsonb_array_length(p_events) > 50
     or pg_column_size(p_events) > 262144 then
    raise exception using
      message = 'Μη έγκυρες γραμμές ζωγραφικής.',
      errcode = '22023', hint = 'invalid_strokes';
  end if;

  v_battle := public.lock_draw_battle(p_battle_id);
  if v_battle.id is null or v_battle.family_id <> v_profile.family_id then
    raise exception using
      message = 'Δεν βρέθηκε η μάχη.',
      errcode = 'P0002', hint = 'battle_not_found';
  end if;

  select dr.* into v_round
  from public.draw_rounds dr
  where dr.battle_id = v_battle.id
    and dr.round = v_battle.current_round;
  v_found := found;
  if not v_found
     or p_round is distinct from v_battle.current_round
     or v_round.status <> 'playing'
     or v_battle.status not in ('countdown', 'playing') then
    raise exception using
      message = 'Ο γύρος δεν παίζεται τώρα.',
      errcode = 'P0001', hint = 'round_not_playing';
  end if;
  if v_round.drawer_profile_id <> v_profile.id then
    raise exception using
      message = 'Μόνο ο ζωγράφος ζωγραφίζει!',
      errcode = '42501', hint = 'not_drawer';
  end if;

  insert into public.draw_strokes (battle_id, round, family_id, events)
  values (v_battle.id, v_round.round, v_battle.family_id, p_events);

  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.get_draw_strokes(
  p_battle_id uuid,
  p_round integer
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
  v_battle public.draw_battles;
begin
  select db.* into v_battle
  from public.draw_battles db
  where db.id = p_battle_id;
  if v_battle.id is null or v_battle.family_id <> v_profile.family_id then
    raise exception using
      message = 'Δεν βρέθηκε η μάχη.',
      errcode = 'P0002', hint = 'battle_not_found';
  end if;
  if not exists (
    select 1 from public.draw_players dp
    where dp.battle_id = v_battle.id and dp.profile_id = v_profile.id
  ) then
    raise exception using
      message = 'Δεν συμμετέχεις σε αυτή τη μάχη.',
      errcode = '42501', hint = 'not_a_player';
  end if;

  return jsonb_build_object(
    'events', coalesce((
      select jsonb_agg(event order by ds.id, ordinality)
      from public.draw_strokes ds
      cross join lateral jsonb_array_elements(ds.events)
        with ordinality as item(event, ordinality)
      where ds.battle_id = p_battle_id
        and ds.round = p_round
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.leave_draw_battle(p_battle_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
  v_battle public.draw_battles;
  v_me public.draw_players;
  v_found boolean;
  v_players integer;
  v_ready_players integer;
  v_new_host uuid;
  v_round public.draw_rounds;
  v_was_drawer boolean;
begin
  v_battle := public.lock_draw_battle(p_battle_id);
  if v_battle.id is null or v_battle.family_id <> v_profile.family_id then
    raise exception using
      message = 'Δεν βρέθηκε η μάχη.',
      errcode = 'P0002', hint = 'battle_not_found';
  end if;

  perform 1
  from public.draw_players dp
  where dp.battle_id = v_battle.id
  order by dp.slot
  for update;

  select dp.* into v_me
  from public.draw_players dp
  where dp.battle_id = v_battle.id and dp.profile_id = v_profile.id;
  v_found := found;
  if not v_found then
    raise exception using
      message = 'Δεν συμμετέχεις σε αυτή τη μάχη.',
      errcode = '42501', hint = 'not_a_player';
  end if;
  if v_battle.status in ('finished', 'cancelled', 'expired')
     or v_me.status = 'left' then
    return public.draw_battle_state_json(v_battle.id, v_profile.id);
  end if;

  if v_battle.status = 'waiting' then
    delete from public.draw_players dp
    where dp.battle_id = v_battle.id and dp.profile_id = v_profile.id;

    select dp.profile_id into v_new_host
    from public.draw_players dp
    where dp.battle_id = v_battle.id and dp.status <> 'left'
    order by dp.slot
    limit 1;

    if v_new_host is null then
      update public.draw_battles db
      set status = 'cancelled', starts_at = null
      where db.id = v_battle.id;
      return public.draw_battle_state_json(v_battle.id, v_profile.id);
    end if;

    if v_me.is_host then
      update public.draw_players dp
      set is_host = true
      where dp.battle_id = v_battle.id and dp.profile_id = v_new_host;
      update public.draw_battles db
      set created_by = v_new_host
      where db.id = v_battle.id;
    end if;

    select count(*), count(*) filter (where dp.ready)
    into v_players, v_ready_players
    from public.draw_players dp
    where dp.battle_id = v_battle.id and dp.status <> 'left';

    if v_players >= 2 and v_ready_players = v_players then
      perform public.start_draw_battle(v_battle.id);
    end if;

    return public.draw_battle_state_json(v_battle.id, v_profile.id);
  end if;

  -- Countdown or playing.
  select dr.* into v_round
  from public.draw_rounds dr
  where dr.battle_id = v_battle.id
    and dr.round = v_battle.current_round;
  v_was_drawer := v_round.battle_id is not null
    and v_round.drawer_profile_id = v_profile.id
    and v_round.status = 'playing';

  update public.draw_players dp
  set status = 'left', ready = false, is_host = false
  where dp.battle_id = v_battle.id and dp.profile_id = v_profile.id;

  select count(*) into v_players
  from public.draw_players dp
  where dp.battle_id = v_battle.id and dp.status <> 'left';

  if v_me.is_host and v_players > 0 then
    select dp.profile_id into v_new_host
    from public.draw_players dp
    where dp.battle_id = v_battle.id and dp.status <> 'left'
    order by dp.slot
    limit 1;
    update public.draw_players dp
    set is_host = true
    where dp.battle_id = v_battle.id and dp.profile_id = v_new_host;
    update public.draw_battles db
    set created_by = v_new_host
    where db.id = v_battle.id;
  end if;

  if v_battle.status = 'countdown'
     and v_battle.starts_at is not null
     and now() < v_battle.starts_at
     and v_players < 2 then
    -- Not started yet and too few to play: back to the lobby.
    delete from public.draw_rounds dr where dr.battle_id = v_battle.id;
    update public.draw_battles db
    set status = 'waiting', starts_at = null, rounds_total = 0,
        current_round = 1,
        expires_at = now() + interval '45 minutes'
    where db.id = v_battle.id;
    return public.draw_battle_state_json(v_battle.id, v_profile.id);
  end if;

  if v_players < 2 then
    perform public.finalize_draw_round(v_battle.id, true);
  elsif v_was_drawer then
    -- Drawer left mid-round: score what was guessed and move on.
    perform public.finalize_draw_round(v_battle.id);
  end if;

  return public.draw_battle_state_json(v_battle.id, v_profile.id);
end;
$$;

create or replace function public.rematch_draw_battle(p_battle_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
  v_old public.draw_battles;
  v_new public.draw_battles;
  v_existing_id uuid;
  v_attempt integer;
  v_constraint text;
  v_participant uuid;
begin
  v_old := public.lock_draw_battle(p_battle_id);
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
    select 1 from public.draw_players dp
    where dp.battle_id = v_old.id
      and dp.profile_id = v_profile.id
      and dp.status <> 'left'
  ) then
    raise exception using
      message = 'Δεν συμμετείχες σε αυτή τη μάχη.',
      errcode = '42501', hint = 'not_a_player';
  end if;

  select db.id into v_existing_id
  from public.draw_battles db
  where db.rematch_of = v_old.id
    and db.status in ('waiting', 'countdown', 'playing')
  limit 1;
  if v_existing_id is not null then
    return public.draw_battle_state_json(v_existing_id, v_profile.id);
  end if;

  for v_participant in
    select dp.profile_id
    from public.draw_players dp
    where dp.battle_id = v_old.id and dp.status <> 'left'
  loop
    perform public.expire_stale_draw_battles_for_profile(v_participant);
    perform public.expire_stale_spot_battles_for_profile(v_participant);
    perform public.expire_stale_battles_for_profile(v_participant);
  end loop;
  perform public.assert_not_in_active_draw_battle(v_profile.id);

  for v_attempt in 1 .. 10 loop
    begin
      insert into public.draw_battles (
        family_id, code, created_by, rematch_of)
      values (
        v_old.family_id,
        public.generate_battle_code(),
        v_profile.id,
        v_old.id
      )
      returning * into v_new;
      exit;
    exception when unique_violation then
      get stacked diagnostics v_constraint = constraint_name;
      if v_constraint = 'draw_battles_rematch_active_unique' then
        select db.id into v_existing_id
        from public.draw_battles db
        where db.rematch_of = v_old.id
          and db.status in ('waiting', 'countdown', 'playing')
        limit 1;
        if v_existing_id is not null then
          return public.draw_battle_state_json(v_existing_id, v_profile.id);
        end if;
        raise;
      elsif v_constraint <> 'draw_battles_code_active_unique'
            or v_attempt = 10 then
        raise;
      end if;
    end;
  end loop;

  insert into public.draw_players (battle_id, profile_id, family_id, slot, is_host)
  select
    v_new.id,
    participant.profile_id,
    v_old.family_id,
    participant.new_slot,
    participant.profile_id = v_profile.id
  from (
    select
      dp.profile_id,
      row_number() over (
        order by case when dp.profile_id = v_profile.id then 0 else 1 end,
                 dp.slot
      )::smallint as new_slot
    from public.draw_players dp
    where dp.battle_id = v_old.id
      and dp.status <> 'left'
      and not exists (
        select 1
        from public.draw_players other_dp
        join public.draw_battles other_db
          on other_db.id = other_dp.battle_id
        where other_dp.profile_id = dp.profile_id
          and other_dp.status in ('joined', 'ready', 'playing')
          and other_db.status in ('waiting', 'countdown', 'playing')
      )
      and not exists (
        select 1
        from public.spot_players other_sp
        join public.spot_battles other_sb
          on other_sb.id = other_sp.battle_id
        where other_sp.profile_id = dp.profile_id
          and other_sp.status in ('joined', 'ready', 'playing')
          and other_sb.status in ('waiting', 'countdown', 'playing')
      )
      and not exists (
        select 1
        from public.battle_players other_bp
        join public.battles other_b
          on other_b.id = other_bp.battle_id
        where other_bp.profile_id = dp.profile_id
          and other_bp.status in ('joined', 'ready', 'playing')
          and other_b.status in ('waiting', 'ready', 'countdown', 'playing')
      )
  ) participant;

  return public.draw_battle_state_json(v_new.id, v_profile.id);
end;
$$;

create or replace function public.expire_draw_battle(p_battle_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
  v_battle public.draw_battles;
begin
  v_battle := public.lock_draw_battle(p_battle_id);
  if v_battle.id is null or v_battle.family_id <> v_profile.family_id then
    raise exception using
      message = 'Δεν βρέθηκε η μάχη.',
      errcode = 'P0002', hint = 'battle_not_found';
  end if;
  if not exists (
    select 1 from public.draw_players dp
    where dp.battle_id = v_battle.id and dp.profile_id = v_profile.id
  ) then
    raise exception using
      message = 'Δεν συμμετέχεις σε αυτή τη μάχη.',
      errcode = '42501', hint = 'not_a_player';
  end if;
  return public.draw_battle_state_json(v_battle.id, v_profile.id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Row Level Security. Battles/players are family-readable like the other
-- games. Rounds/guesses/strokes get NO client select at all: the secret
-- combo and other players' guesses must only flow through the filtered
-- RPC state. Writes go through the RPCs above.
-- ---------------------------------------------------------------------------

alter table public.draw_battles enable row level security;
alter table public.draw_players enable row level security;
alter table public.draw_rounds enable row level security;
alter table public.draw_guesses enable row level security;
alter table public.draw_strokes enable row level security;

drop policy if exists draw_battles_select_family on public.draw_battles;
create policy draw_battles_select_family on public.draw_battles
  for select to authenticated
  using (family_id = public.current_family_id());

drop policy if exists draw_players_select_family on public.draw_players;
create policy draw_players_select_family on public.draw_players
  for select to authenticated
  using (family_id = public.current_family_id());

revoke all on table
  public.draw_battles, public.draw_players, public.draw_rounds,
  public.draw_guesses, public.draw_strokes
from public, anon, authenticated;

grant select on public.draw_battles to authenticated;
grant select on public.draw_players to authenticated;
-- Intentionally no select on draw_rounds / draw_guesses / draw_strokes.

grant all on table
  public.draw_battles, public.draw_players, public.draw_rounds,
  public.draw_guesses, public.draw_strokes
to service_role;

revoke execute on function
  public.derive_family_from_draw_battle(),
  public.draw_card_count(text),
  public.draw_pick_index(bigint, text, integer),
  public.draw_card_id(text, integer),
  public.create_draw_round(uuid, integer, uuid, timestamptz),
  public.draw_drawer_for_round(uuid, integer),
  public.draw_battle_state_json(uuid, uuid),
  public.finalize_draw_battle(uuid),
  public.finalize_draw_round(uuid, boolean),
  public.lock_draw_battle(uuid),
  public.expire_stale_draw_battles_for_profile(uuid),
  public.assert_not_in_active_draw_battle(uuid, uuid),
  public.assert_not_in_active_battle(uuid, uuid),
  public.assert_not_in_active_spot_battle(uuid, uuid),
  public.start_draw_battle(uuid),
  public.create_draw_battle(),
  public.join_draw_battle(text),
  public.set_draw_ready(uuid, boolean),
  public.get_draw_battle_state(uuid),
  public.submit_draw_guess(uuid, integer, text, text),
  public.finish_draw_round(uuid, integer),
  public.append_draw_strokes(uuid, integer, jsonb),
  public.get_draw_strokes(uuid, integer),
  public.leave_draw_battle(uuid),
  public.rematch_draw_battle(uuid),
  public.expire_draw_battle(uuid)
from public, anon, authenticated;

grant execute on function
  public.create_draw_battle(),
  public.join_draw_battle(text),
  public.set_draw_ready(uuid, boolean),
  public.get_draw_battle_state(uuid),
  public.submit_draw_guess(uuid, integer, text, text),
  public.finish_draw_round(uuid, integer),
  public.append_draw_strokes(uuid, integer, jsonb),
  public.get_draw_strokes(uuid, integer),
  public.leave_draw_battle(uuid),
  public.rematch_draw_battle(uuid),
  public.expire_draw_battle(uuid)
to authenticated;

-- ---------------------------------------------------------------------------
-- Realtime publication: ONLY battles/players. Publishing draw_rounds
-- would broadcast the secret combo to every subscriber. Live strokes
-- use a Broadcast channel instead (no table involved).
-- ---------------------------------------------------------------------------

alter table public.draw_battles replica identity full;
alter table public.draw_players replica identity full;

do $$
declare
  v_table text;
begin
  if exists (
    select 1 from pg_catalog.pg_publication
    where pubname = 'supabase_realtime'
  ) then
    foreach v_table in array array['draw_battles', 'draw_players'] loop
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
