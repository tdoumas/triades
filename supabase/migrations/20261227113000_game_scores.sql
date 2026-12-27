-- Per-game family leaderboard («Βαθμολογία οικογένειας» ανά παιχνίδι).
--
-- Until now the leaderboard only reflected Τριάδες (get_family_leaderboard
-- over progress.best_scores). This migration adds a generic score store:
--
--   game_scores(family_id, profile_id, game, difficulty,
--               best_score, plays, wins, updated_at)
--
-- One row per profile+game+difficulty. Clients submit one result per
-- finished solo run / battle through submit_game_score(); the RPC is
-- idempotent per (profile, client_event_id) via game_score_submissions,
-- so offline-queue retries and deterministic battle ids never
-- double-count. get_game_leaderboard(game) aggregates difficulties:
-- plays/wins are summed, best_score is the max — except Τριάδες, where
-- the solo total (sum of best per level, difficulty 'solo') wins over a
-- single battle score (difficulty 'battle') when both exist.
--
-- Score meaning per game (mirrored in src/cloud/gameScores.ts):
--   triades  solo total of best-per-level; battle = single battle score
--   spot     best round score; battle = points over 3 rounds
--   draw     best battle points (practice has no score)
--   arrows   highest level cleared (0 when failed)
--   quiz     best score over 10 questions
--   lingo    best word points (fewer attempts / no hints = more)
--   blocks   best game score
--
-- Existing Τριάδες data is migrated: solo totals from
-- progress.best_scores with plays/wins from score_events, plus a
-- 'battle' row from finished tile battles. The old
-- get_family_leaderboard() RPC is left in place, unused.
--
-- Security mirrors the battles: RLS family read on game_scores, no
-- client access at all to game_score_submissions, writes only through
-- the security-definer RPCs with require_current_profile() checks.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table if not exists public.game_scores (
  family_id uuid not null references public.families (id) on delete cascade,
  profile_id uuid not null references public.profiles (id) on delete cascade,
  game text not null check (game in (
    'triades', 'spot', 'draw', 'arrows', 'quiz', 'lingo', 'blocks'
  )),
  difficulty text not null check (difficulty ~ '^[a-z0-9-]{1,24}$'),
  best_score bigint not null default 0 check (best_score >= 0),
  plays integer not null default 0 check (plays >= 0),
  wins integer not null default 0 check (wins >= 0 and wins <= plays),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (family_id, profile_id, game, difficulty)
);

create index if not exists game_scores_family_game_idx
  on public.game_scores (family_id, game, best_score desc);

-- Idempotency ledger for submit_game_score: one row per counted
-- submission. No client policies/grants (see below).
create table if not exists public.game_score_submissions (
  profile_id uuid not null references public.profiles (id) on delete cascade,
  family_id uuid not null references public.families (id) on delete cascade,
  client_event_id text not null
    check (char_length(client_event_id) between 1 and 128),
  game text not null check (game in (
    'triades', 'spot', 'draw', 'arrows', 'quiz', 'lingo', 'blocks'
  )),
  created_at timestamptz not null default now(),
  primary key (profile_id, client_event_id)
);

drop trigger if exists game_scores_set_updated_at on public.game_scores;
create trigger game_scores_set_updated_at
  before update on public.game_scores
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- RPCs
-- ---------------------------------------------------------------------------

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
    'triades', 'spot', 'draw', 'arrows', 'quiz', 'lingo', 'blocks'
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
    'triades', 'spot', 'draw', 'arrows', 'quiz', 'lingo', 'blocks'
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

-- ---------------------------------------------------------------------------
-- Migrate existing Τριάδες totals (idempotent: greatest/sum-safe on
-- re-run because plays/wins only ever move up to the migrated counts
-- when the row is still at or below them).
-- ---------------------------------------------------------------------------

insert into public.game_scores
  (family_id, profile_id, game, difficulty, best_score, plays, wins)
select
  pr.family_id,
  pr.profile_id,
  'triades',
  'solo',
  coalesce(scores.total, 0),
  coalesce(events.plays, 0),
  coalesce(events.plays, 0)
from public.progress pr
left join lateral (
  select sum(
    case when e.value ~ '^[0-9]+$' then e.value::bigint else 0 end
  ) as total
  from jsonb_each_text(coalesce(pr.best_scores, '{}'::jsonb)) e
) scores on true
left join lateral (
  select count(*)::integer as plays
  from public.score_events se
  where se.profile_id = pr.profile_id
) events on true
where coalesce(scores.total, 0) > 0 or coalesce(events.plays, 0) > 0
on conflict (family_id, profile_id, game, difficulty) do update set
  best_score = greatest(public.game_scores.best_score, excluded.best_score),
  plays = greatest(public.game_scores.plays, excluded.plays),
  wins = greatest(public.game_scores.wins, excluded.wins),
  updated_at = now();

insert into public.game_scores
  (family_id, profile_id, game, difficulty, best_score, plays, wins)
select
  bp.family_id,
  bp.profile_id,
  'triades',
  'battle',
  coalesce(max(bp.score), 0),
  count(*)::integer,
  count(*) filter (where b.winner_profile_id = bp.profile_id)::integer
from public.battle_players bp
join public.battles b on b.id = bp.battle_id
where b.status = 'finished' and bp.status <> 'left'
group by bp.family_id, bp.profile_id
on conflict (family_id, profile_id, game, difficulty) do update set
  best_score = greatest(public.game_scores.best_score, excluded.best_score),
  plays = greatest(public.game_scores.plays, excluded.plays),
  wins = greatest(public.game_scores.wins, excluded.wins),
  updated_at = now();

-- ---------------------------------------------------------------------------
-- Row Level Security + grants
-- ---------------------------------------------------------------------------

alter table public.game_scores enable row level security;
alter table public.game_score_submissions enable row level security;

drop policy if exists game_scores_select_family on public.game_scores;
create policy game_scores_select_family on public.game_scores
  for select to authenticated
  using (family_id = public.current_family_id());

-- game_score_submissions: deliberately no client policies.

revoke all on table
  public.game_scores, public.game_score_submissions
from public, anon, authenticated;

grant select on public.game_scores to authenticated;
-- game_score_submissions: deliberately no client grant.

grant all on table
  public.game_scores, public.game_score_submissions
to service_role;

revoke execute on function
  public.submit_game_score(text, text, bigint, boolean, text),
  public.get_game_leaderboard(text)
from public, anon, authenticated;

grant execute on function
  public.submit_game_score(text, text, bigint, boolean, text),
  public.get_game_leaderboard(text)
to authenticated;
