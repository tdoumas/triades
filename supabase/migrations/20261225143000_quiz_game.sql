-- «❓ Κουίζ» (quiz): family battle for 2-4 players.
-- Original game: everyone answers the same 10 Greek questions
-- simultaneously, 4 options each, points for correctness + speed.
--
-- Builds on the previous migrations; reuses require_current_profile(),
-- generate_battle_code(), generate_battle_seed(), set_updated_at() and
-- current_family_id() from there.
--
-- Game model:
--   * Host picks category (or 'all') and difficulty ('kids' 20s per
--     question, 'family'/'hard' 15s). When everyone is ready the
--     server secretly picks 10 questions without repeats from the
--     mirrored pool (quiz_pool_ids) using a fresh seed, shuffles each
--     question's option order, and stores them in quiz_questions.
--   * Question windows are server timestamps: question 1 starts at
--     the battle starts_at (after a 5-second countdown during which
--     the question is withheld from payloads), each question ends
--     after its duration or as soon as every active player answered,
--     then a 4-second reveal shows the correct answer, per-player
--     results and the scoreboard before the next question activates.
--     Advancement is lazy: get_quiz_battle_state / submit / leave
--     calls move the match forward (advance_quiz_battle).
--   * Scoring (server-side): correct = 100 + up to 100 speed bonus
--     scaled by time left; wrong/no answer = 0. Final ranking by
--     score, then correct count; ties share a rank; winner is the
--     sole top scorer with score > 0, else null (draw).
--   * The question bank lives in the client (src/quiz/questions.ts),
--     so a determined player could look an answer up in the bundle —
--     acceptable family trust, like the other games. What the server
--     guarantees: the seed, the upcoming questions and the correct
--     answer are never in a payload before reveal (quiz_questions /
--     quiz_answers have no client select), and timing/scoring are
--     arbitrated by server timestamps, not client reports.
--   * quiz_question_count() and quiz_correct_index() MIRROR
--     src/quiz/questions.ts (counts per category/difficulty and every
--     question's correct option index). Regenerate them whenever the
--     bank changes; ids are '<category>-<difficulty>-<nn>' by bank
--     order and stored battles reference them.
--   * Lazy expiry like the other games; a started battle with any
--     scored question/answer is finalized by score instead of
--     expiring.
--   * Mutual exclusion across all five games: the assert functions of
--     the tile/spot/draw/arrows games are redefined below to also
--     respect an active quiz battle, and
--     assert_not_in_active_quiz_battle() checks all five.
--
-- Security model mirrors the other battles: RLS restricts reads of
-- quiz_battles/quiz_players to the caller's family, clients get select
-- only there, quiz_questions/quiz_answers have RLS enabled with NO
-- select policy and no select grant (and are not in the realtime
-- publication), and every write goes through the security-definer
-- RPCs at the bottom of this file. The only read path for question
-- state is get_quiz_battle_state(), filtered per caller.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table if not exists public.quiz_battles (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families (id) on delete cascade,
  code text not null check (code ~ '^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$'),
  category text not null default 'all' check (category in (
    'all', 'animals', 'geography', 'sports', 'science',
    'history', 'food', 'stories'
  )),
  difficulty text not null default 'family' check (difficulty in (
    'kids', 'family', 'hard'
  )),
  status text not null default 'waiting' check (status in (
    'waiting', 'countdown', 'playing',
    'finished', 'cancelled', 'expired'
  )),
  current_question smallint not null default 1
    check (current_question between 1 and 10),
  questions_total smallint not null default 10
    check (questions_total between 1 and 10),
  created_by uuid not null references public.profiles (id) on delete cascade,
  starts_at timestamptz,
  finished_at timestamptz,
  winner_profile_id uuid references public.profiles (id) on delete set null,
  rematch_of uuid references public.quiz_battles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '30 minutes')
);

create unique index if not exists quiz_battles_code_active_unique
  on public.quiz_battles (code)
  where status in ('waiting', 'countdown', 'playing');

create unique index if not exists quiz_battles_rematch_active_unique
  on public.quiz_battles (rematch_of)
  where rematch_of is not null
    and status in ('waiting', 'countdown', 'playing');

create table if not exists public.quiz_players (
  battle_id uuid not null references public.quiz_battles (id) on delete cascade,
  profile_id uuid not null references public.profiles (id) on delete cascade,
  family_id uuid not null references public.families (id) on delete cascade,
  slot smallint not null check (slot between 1 and 4),
  is_host boolean not null default false,
  ready boolean not null default false,
  status text not null default 'joined' check (status in (
    'joined', 'ready', 'playing', 'finished', 'left'
  )),
  score integer not null default 0 check (score >= 0),
  correct_count smallint not null default 0 check (correct_count >= 0),
  rank smallint check (rank is null or rank between 1 and 4),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (battle_id, profile_id),
  unique (battle_id, slot)
);

create unique index if not exists quiz_players_one_host_unique
  on public.quiz_players (battle_id)
  where is_host;

-- One row per question, created secretly at match start. question_id,
-- option_order and correct_display_index must never reach clients
-- before the question is revealed (see anti-leak note above);
-- starts_at/ends_at are set when the question activates.
create table if not exists public.quiz_questions (
  battle_id uuid not null references public.quiz_battles (id) on delete cascade,
  question_no smallint not null check (question_no between 1 and 10),
  family_id uuid not null references public.families (id) on delete cascade,
  question_id text not null,
  -- Display order: indices into the bank question's options array.
  option_order jsonb not null,
  correct_display_index smallint not null
    check (correct_display_index between 0 and 3),
  starts_at timestamptz,
  ends_at timestamptz,
  reveal_until timestamptz,
  scored boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (battle_id, question_no)
);

create table if not exists public.quiz_answers (
  battle_id uuid not null references public.quiz_battles (id) on delete cascade,
  question_no smallint not null check (question_no between 1 and 10),
  profile_id uuid not null references public.profiles (id) on delete cascade,
  family_id uuid not null references public.families (id) on delete cascade,
  display_index smallint not null check (display_index between 0 and 3),
  answered_at timestamptz not null default now(),
  is_correct boolean,
  points integer check (points is null or points >= 0),
  primary key (battle_id, question_no, profile_id)
);

create index if not exists quiz_battles_family_status_idx
  on public.quiz_battles (family_id, status, created_at desc);
create index if not exists quiz_players_profile_idx
  on public.quiz_players (profile_id);

-- ---------------------------------------------------------------------------
-- Triggers: timestamps and family consistency
-- ---------------------------------------------------------------------------

create or replace function public.derive_family_from_quiz_battle()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_battle_family_id uuid;
  v_profile_family_id uuid;
begin
  select qb.family_id into v_battle_family_id
  from public.quiz_battles qb
  where qb.id = new.battle_id;
  if tg_table_name = 'quiz_players' or tg_table_name = 'quiz_answers' then
    select p.family_id into v_profile_family_id
    from public.profiles p
    where p.id = new.profile_id;
    if v_profile_family_id is null
       or v_battle_family_id is distinct from v_profile_family_id then
      raise exception using
        message = 'Ο παίκτης δεν ανήκει στην οικογένεια της μάχης.',
        errcode = '42501', hint = 'family_mismatch';
    end if;
  end if;
  if v_battle_family_id is null then
    raise exception using
      message = 'Η οικογένεια δεν ταιριάζει με τη μάχη.',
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

drop trigger if exists quiz_battles_set_updated_at on public.quiz_battles;
create trigger quiz_battles_set_updated_at
  before update on public.quiz_battles
  for each row execute function public.set_updated_at();

drop trigger if exists quiz_players_derive_family on public.quiz_players;
create trigger quiz_players_derive_family
  before insert or update on public.quiz_players
  for each row execute function public.derive_family_from_quiz_battle();

drop trigger if exists quiz_players_set_updated_at on public.quiz_players;
create trigger quiz_players_set_updated_at
  before update on public.quiz_players
  for each row execute function public.set_updated_at();

drop trigger if exists quiz_questions_derive_family on public.quiz_questions;
create trigger quiz_questions_derive_family
  before insert or update on public.quiz_questions
  for each row execute function public.derive_family_from_quiz_battle();

drop trigger if exists quiz_answers_derive_family on public.quiz_answers;
create trigger quiz_answers_derive_family
  before insert or update on public.quiz_answers
  for each row execute function public.derive_family_from_quiz_battle();

-- ---------------------------------------------------------------------------
-- Internal helpers (not granted to clients)
-- ---------------------------------------------------------------------------

-- Question counts per category/difficulty; MUST mirror
-- src/quiz/questions.ts. Generated — do not edit by hand.
create or replace function public.quiz_question_count(
  p_category text,
  p_difficulty text
)
returns integer
language sql
immutable
set search_path = ''
as $$
  select case p_category || '-' || p_difficulty
    when 'animals-kids' then 12
    when 'animals-family' then 12
    when 'animals-hard' then 12
    when 'geography-kids' then 12
    when 'geography-family' then 12
    when 'geography-hard' then 12
    when 'sports-kids' then 12
    when 'sports-family' then 12
    when 'sports-hard' then 12
    when 'science-kids' then 12
    when 'science-family' then 12
    when 'science-hard' then 12
    when 'history-kids' then 12
    when 'history-family' then 12
    when 'history-hard' then 12
    when 'food-kids' then 12
    when 'food-family' then 12
    when 'food-hard' then 12
    when 'stories-kids' then 12
    when 'stories-family' then 12
    when 'stories-hard' then 12
    else 0
  end
$$;

-- Correct option index (into the bank options array) per question id;
-- MUST mirror src/quiz/questions.ts. Generated — do not edit by hand.
create or replace function public.quiz_correct_index(p_question_id text)
returns integer
language sql
immutable
set search_path = ''
as $$
  select case p_question_id
    when 'animals-kids-01' then 0
    when 'animals-kids-02' then 1
    when 'animals-kids-03' then 2
    when 'animals-kids-04' then 3
    when 'animals-kids-05' then 0
    when 'animals-kids-06' then 1
    when 'animals-kids-07' then 2
    when 'animals-kids-08' then 3
    when 'animals-kids-09' then 0
    when 'animals-kids-10' then 1
    when 'animals-kids-11' then 2
    when 'animals-kids-12' then 3
    when 'animals-family-01' then 0
    when 'animals-family-02' then 1
    when 'animals-family-03' then 2
    when 'animals-family-04' then 3
    when 'animals-family-05' then 0
    when 'animals-family-06' then 1
    when 'animals-family-07' then 2
    when 'animals-family-08' then 3
    when 'animals-family-09' then 0
    when 'animals-family-10' then 1
    when 'animals-family-11' then 2
    when 'animals-family-12' then 3
    when 'animals-hard-01' then 0
    when 'animals-hard-02' then 1
    when 'animals-hard-03' then 2
    when 'animals-hard-04' then 3
    when 'animals-hard-05' then 0
    when 'animals-hard-06' then 1
    when 'animals-hard-07' then 2
    when 'animals-hard-08' then 3
    when 'animals-hard-09' then 0
    when 'animals-hard-10' then 1
    when 'animals-hard-11' then 2
    when 'animals-hard-12' then 3
    when 'geography-kids-01' then 0
    when 'geography-kids-02' then 1
    when 'geography-kids-03' then 2
    when 'geography-kids-04' then 3
    when 'geography-kids-05' then 0
    when 'geography-kids-06' then 1
    when 'geography-kids-07' then 2
    when 'geography-kids-08' then 3
    when 'geography-kids-09' then 0
    when 'geography-kids-10' then 1
    when 'geography-kids-11' then 2
    when 'geography-kids-12' then 3
    when 'geography-family-01' then 0
    when 'geography-family-02' then 1
    when 'geography-family-03' then 2
    when 'geography-family-04' then 3
    when 'geography-family-05' then 0
    when 'geography-family-06' then 1
    when 'geography-family-07' then 2
    when 'geography-family-08' then 3
    when 'geography-family-09' then 0
    when 'geography-family-10' then 1
    when 'geography-family-11' then 2
    when 'geography-family-12' then 3
    when 'geography-hard-01' then 0
    when 'geography-hard-02' then 1
    when 'geography-hard-03' then 2
    when 'geography-hard-04' then 3
    when 'geography-hard-05' then 0
    when 'geography-hard-06' then 1
    when 'geography-hard-07' then 2
    when 'geography-hard-08' then 3
    when 'geography-hard-09' then 0
    when 'geography-hard-10' then 1
    when 'geography-hard-11' then 2
    when 'geography-hard-12' then 3
    when 'sports-kids-01' then 0
    when 'sports-kids-02' then 1
    when 'sports-kids-03' then 2
    when 'sports-kids-04' then 3
    when 'sports-kids-05' then 0
    when 'sports-kids-06' then 1
    when 'sports-kids-07' then 2
    when 'sports-kids-08' then 3
    when 'sports-kids-09' then 0
    when 'sports-kids-10' then 1
    when 'sports-kids-11' then 2
    when 'sports-kids-12' then 3
    when 'sports-family-01' then 0
    when 'sports-family-02' then 1
    when 'sports-family-03' then 2
    when 'sports-family-04' then 3
    when 'sports-family-05' then 0
    when 'sports-family-06' then 1
    when 'sports-family-07' then 2
    when 'sports-family-08' then 3
    when 'sports-family-09' then 0
    when 'sports-family-10' then 1
    when 'sports-family-11' then 2
    when 'sports-family-12' then 3
    when 'sports-hard-01' then 0
    when 'sports-hard-02' then 1
    when 'sports-hard-03' then 2
    when 'sports-hard-04' then 3
    when 'sports-hard-05' then 0
    when 'sports-hard-06' then 1
    when 'sports-hard-07' then 2
    when 'sports-hard-08' then 3
    when 'sports-hard-09' then 0
    when 'sports-hard-10' then 1
    when 'sports-hard-11' then 2
    when 'sports-hard-12' then 3
    when 'science-kids-01' then 0
    when 'science-kids-02' then 1
    when 'science-kids-03' then 2
    when 'science-kids-04' then 3
    when 'science-kids-05' then 0
    when 'science-kids-06' then 1
    when 'science-kids-07' then 2
    when 'science-kids-08' then 3
    when 'science-kids-09' then 0
    when 'science-kids-10' then 1
    when 'science-kids-11' then 2
    when 'science-kids-12' then 3
    when 'science-family-01' then 0
    when 'science-family-02' then 1
    when 'science-family-03' then 2
    when 'science-family-04' then 3
    when 'science-family-05' then 0
    when 'science-family-06' then 1
    when 'science-family-07' then 2
    when 'science-family-08' then 3
    when 'science-family-09' then 0
    when 'science-family-10' then 1
    when 'science-family-11' then 2
    when 'science-family-12' then 3
    when 'science-hard-01' then 0
    when 'science-hard-02' then 1
    when 'science-hard-03' then 2
    when 'science-hard-04' then 3
    when 'science-hard-05' then 0
    when 'science-hard-06' then 1
    when 'science-hard-07' then 2
    when 'science-hard-08' then 3
    when 'science-hard-09' then 0
    when 'science-hard-10' then 1
    when 'science-hard-11' then 2
    when 'science-hard-12' then 3
    when 'history-kids-01' then 0
    when 'history-kids-02' then 1
    when 'history-kids-03' then 2
    when 'history-kids-04' then 3
    when 'history-kids-05' then 0
    when 'history-kids-06' then 1
    when 'history-kids-07' then 2
    when 'history-kids-08' then 3
    when 'history-kids-09' then 0
    when 'history-kids-10' then 1
    when 'history-kids-11' then 2
    when 'history-kids-12' then 3
    when 'history-family-01' then 0
    when 'history-family-02' then 1
    when 'history-family-03' then 2
    when 'history-family-04' then 3
    when 'history-family-05' then 0
    when 'history-family-06' then 1
    when 'history-family-07' then 2
    when 'history-family-08' then 3
    when 'history-family-09' then 0
    when 'history-family-10' then 1
    when 'history-family-11' then 2
    when 'history-family-12' then 3
    when 'history-hard-01' then 0
    when 'history-hard-02' then 1
    when 'history-hard-03' then 2
    when 'history-hard-04' then 3
    when 'history-hard-05' then 0
    when 'history-hard-06' then 1
    when 'history-hard-07' then 2
    when 'history-hard-08' then 3
    when 'history-hard-09' then 0
    when 'history-hard-10' then 1
    when 'history-hard-11' then 2
    when 'history-hard-12' then 3
    when 'food-kids-01' then 0
    when 'food-kids-02' then 1
    when 'food-kids-03' then 2
    when 'food-kids-04' then 3
    when 'food-kids-05' then 0
    when 'food-kids-06' then 1
    when 'food-kids-07' then 2
    when 'food-kids-08' then 3
    when 'food-kids-09' then 0
    when 'food-kids-10' then 1
    when 'food-kids-11' then 2
    when 'food-kids-12' then 3
    when 'food-family-01' then 0
    when 'food-family-02' then 1
    when 'food-family-03' then 2
    when 'food-family-04' then 3
    when 'food-family-05' then 0
    when 'food-family-06' then 1
    when 'food-family-07' then 2
    when 'food-family-08' then 3
    when 'food-family-09' then 0
    when 'food-family-10' then 1
    when 'food-family-11' then 2
    when 'food-family-12' then 3
    when 'food-hard-01' then 0
    when 'food-hard-02' then 1
    when 'food-hard-03' then 2
    when 'food-hard-04' then 3
    when 'food-hard-05' then 0
    when 'food-hard-06' then 1
    when 'food-hard-07' then 2
    when 'food-hard-08' then 3
    when 'food-hard-09' then 0
    when 'food-hard-10' then 1
    when 'food-hard-11' then 2
    when 'food-hard-12' then 3
    when 'stories-kids-01' then 0
    when 'stories-kids-02' then 1
    when 'stories-kids-03' then 2
    when 'stories-kids-04' then 3
    when 'stories-kids-05' then 0
    when 'stories-kids-06' then 1
    when 'stories-kids-07' then 2
    when 'stories-kids-08' then 3
    when 'stories-kids-09' then 0
    when 'stories-kids-10' then 1
    when 'stories-kids-11' then 2
    when 'stories-kids-12' then 3
    when 'stories-family-01' then 0
    when 'stories-family-02' then 1
    when 'stories-family-03' then 2
    when 'stories-family-04' then 3
    when 'stories-family-05' then 0
    when 'stories-family-06' then 1
    when 'stories-family-07' then 2
    when 'stories-family-08' then 3
    when 'stories-family-09' then 0
    when 'stories-family-10' then 1
    when 'stories-family-11' then 2
    when 'stories-family-12' then 3
    when 'stories-hard-01' then 0
    when 'stories-hard-02' then 1
    when 'stories-hard-03' then 2
    when 'stories-hard-04' then 3
    when 'stories-hard-05' then 0
    when 'stories-hard-06' then 1
    when 'stories-hard-07' then 2
    when 'stories-hard-08' then 3
    when 'stories-hard-09' then 0
    when 'stories-hard-10' then 1
    when 'stories-hard-11' then 2
    when 'stories-hard-12' then 3
    else null
  end
$$;

create or replace function public.quiz_duration_seconds(p_difficulty text)
returns integer
language sql
immutable
set search_path = ''
as $$
  select case when p_difficulty = 'kids' then 20 else 15 end
$$;

-- All question ids in a category/difficulty pool ('all' = every
-- category at that difficulty), in bank order.
create or replace function public.quiz_pool_ids(
  p_category text,
  p_difficulty text
)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select coalesce(array_agg(pool.question_id order by pool.ord), array[]::text[])
  from (
    select
      cat || '-' || p_difficulty || '-' || lpad(n::text, 2, '0') as question_id,
      row_number() over () as ord
    from unnest(
      case when p_category = 'all'
        then array['animals', 'geography', 'sports', 'science',
                   'history', 'food', 'stories']
        else array[p_category]
      end
    ) as cat
    cross join lateral generate_series(
      1, public.quiz_question_count(cat, p_difficulty)) as n
  ) pool
$$;

-- Secretly picks the match questions (no repeats) and each question's
-- shuffled option order from a fresh seed. Callers hold the battle
-- lock; question 1 is activated by start_quiz_battle().
create or replace function public.create_quiz_questions(p_battle_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_battle public.quiz_battles;
  v_seed bigint := public.generate_battle_seed();
  v_picked text[];
  v_no integer;
  v_question_id text;
  v_order integer[];
  v_correct_display integer;
begin
  select qb.* into v_battle
  from public.quiz_battles qb
  where qb.id = p_battle_id;

  select array_agg(picked.question_id order by picked.ord)
  into v_picked
  from (
    select pool.question_id,
           row_number() over (
             order by md5(v_seed::text || ':pick:' || pool.question_id)
           ) as ord
    from unnest(public.quiz_pool_ids(v_battle.category, v_battle.difficulty))
      as pool(question_id)
    order by md5(v_seed::text || ':pick:' || pool.question_id)
    limit v_battle.questions_total
  ) picked;

  for v_no in 1 .. v_battle.questions_total loop
    v_question_id := v_picked[v_no];
    select array_agg(idx order by md5(
             v_seed::text || ':opt:' || v_no::text || ':' || idx::text))
    into v_order
    from generate_series(0, 3) as idx;
    v_correct_display :=
      array_position(v_order, public.quiz_correct_index(v_question_id)) - 1;
    insert into public.quiz_questions (
      battle_id, question_no, family_id, question_id,
      option_order, correct_display_index)
    values (
      p_battle_id, v_no::smallint, v_battle.family_id, v_question_id,
      to_jsonb(v_order), v_correct_display::smallint)
    on conflict (battle_id, question_no) do nothing;
  end loop;
end;
$$;

-- Filtered state payload for one caller. The current question is
-- withheld during the countdown, and correct_display_index / other
-- players' answers appear only once the question is scored (reveal).
create or replace function public.quiz_battle_state_json(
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
  v_battle public.quiz_battles;
  v_question public.quiz_questions;
  v_found boolean;
begin
  select qb.* into v_battle
  from public.quiz_battles qb
  where qb.id = p_battle_id;
  v_found := found;
  if not v_found then
    return null;
  end if;

  if v_battle.status in ('countdown', 'playing')
     and v_battle.starts_at is not null
     and now() >= v_battle.starts_at then
    select qq.* into v_question
    from public.quiz_questions qq
    where qq.battle_id = p_battle_id
      and qq.question_no = v_battle.current_question;
  end if;

  return jsonb_build_object(
    'battle', to_jsonb(v_battle),
    'players', coalesce((
      select jsonb_agg(to_jsonb(qp) order by qp.slot)
      from public.quiz_players qp
      where qp.battle_id = p_battle_id
    ), '[]'::jsonb),
    'question', case
      when v_question.battle_id is null then null
      else jsonb_build_object(
        'question_no', v_question.question_no,
        'question_id', v_question.question_id,
        'option_order', v_question.option_order,
        'phase', case when v_question.scored then 'reveal' else 'answering' end,
        'starts_at', v_question.starts_at,
        'ends_at', v_question.ends_at,
        'reveal_until', v_question.reveal_until,
        'my_answer', (
          select qa.display_index
          from public.quiz_answers qa
          where qa.battle_id = p_battle_id
            and qa.question_no = v_question.question_no
            and qa.profile_id = p_caller_profile_id
        ),
        'answered_count', (
          select count(*)
          from public.quiz_answers qa
          where qa.battle_id = p_battle_id
            and qa.question_no = v_question.question_no
        ),
        'correct_display_index', case
          when v_question.scored then v_question.correct_display_index
          else null
        end,
        'answers', case
          when v_question.scored then coalesce((
            select jsonb_agg(jsonb_build_object(
              'profile_id', qp.profile_id,
              'display_index', qa.display_index,
              'correct', coalesce(qa.is_correct, false),
              'points', coalesce(qa.points, 0)
            ) order by qp.slot)
            from public.quiz_players qp
            left join public.quiz_answers qa
              on qa.battle_id = qp.battle_id
             and qa.question_no = v_question.question_no
             and qa.profile_id = qp.profile_id
            where qp.battle_id = p_battle_id
          ), '[]'::jsonb)
          else '[]'::jsonb
        end
      )
    end
  );
end;
$$;

-- Scores the current question and opens the reveal window.
-- Callers hold the battle lock. Idempotent once scored.
create or replace function public.score_quiz_question(
  p_battle_id uuid,
  p_question_no integer
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_battle public.quiz_battles;
  v_question public.quiz_questions;
  v_duration_ms numeric;
begin
  select qb.* into v_battle
  from public.quiz_battles qb
  where qb.id = p_battle_id;
  select qq.* into v_question
  from public.quiz_questions qq
  where qq.battle_id = p_battle_id and qq.question_no = p_question_no
  for update;
  if v_question.battle_id is null or v_question.scored then
    return;
  end if;

  v_duration_ms := public.quiz_duration_seconds(v_battle.difficulty) * 1000;

  update public.quiz_answers qa
  set is_correct = qa.display_index = v_question.correct_display_index,
      points = case
        when qa.display_index = v_question.correct_display_index then
          100 + round(100 * least(1, greatest(0,
            extract(epoch from (v_question.ends_at - qa.answered_at))
              * 1000 / v_duration_ms)))::integer
        else 0
      end
  where qa.battle_id = p_battle_id
    and qa.question_no = p_question_no;

  perform 1
  from public.quiz_players qp
  where qp.battle_id = p_battle_id
  order by qp.slot
  for update;

  update public.quiz_players qp
  set score = qp.score + coalesce((
        select qa.points
        from public.quiz_answers qa
        where qa.battle_id = p_battle_id
          and qa.question_no = p_question_no
          and qa.profile_id = qp.profile_id
      ), 0),
      correct_count = qp.correct_count + coalesce((
        select case when qa.is_correct then 1 else 0 end
        from public.quiz_answers qa
        where qa.battle_id = p_battle_id
          and qa.question_no = p_question_no
          and qa.profile_id = qp.profile_id
      ), 0)
  where qp.battle_id = p_battle_id;

  update public.quiz_questions qq
  set scored = true,
      reveal_until = now() + interval '4 seconds'
  where qq.battle_id = p_battle_id and qq.question_no = p_question_no;
end;
$$;

-- Finalizes the battle by current scores. Callers hold the battle lock.
create or replace function public.finalize_quiz_battle(p_battle_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_battle public.quiz_battles;
  v_found boolean;
  v_top_score integer;
  v_top_count integer;
  v_winner uuid;
begin
  select qb.* into v_battle
  from public.quiz_battles qb
  where qb.id = p_battle_id
  for update;
  v_found := found;
  if not v_found or v_battle.status = 'finished' then
    return;
  end if;

  perform 1
  from public.quiz_players qp
  where qp.battle_id = v_battle.id
  order by qp.slot
  for update;

  with ranked as (
    select
      qp.profile_id,
      (rank() over (
        order by qp.score desc, qp.correct_count desc
      ))::smallint as computed_rank
    from public.quiz_players qp
    where qp.battle_id = v_battle.id
  )
  update public.quiz_players qp
  set rank = ranked.computed_rank
  from ranked
  where qp.battle_id = v_battle.id
    and qp.profile_id = ranked.profile_id;

  select max(qp.score) into v_top_score
  from public.quiz_players qp
  where qp.battle_id = v_battle.id;

  if v_top_score is not null and v_top_score > 0 then
    select count(*) into v_top_count
    from public.quiz_players qp
    where qp.battle_id = v_battle.id and qp.score = v_top_score;
    if v_top_count = 1 then
      select qp.profile_id into v_winner
      from public.quiz_players qp
      where qp.battle_id = v_battle.id and qp.score = v_top_score;
    end if;
  end if;

  update public.quiz_players qp
  set status = 'finished', ready = false
  where qp.battle_id = v_battle.id and qp.status <> 'left';

  update public.quiz_battles qb
  set status = 'finished',
      winner_profile_id = v_winner,
      finished_at = coalesce(qb.finished_at, now())
  where qb.id = v_battle.id;
end;
$$;

-- Lazy match progression: flips an elapsed countdown to 'playing',
-- scores a question whose window ended (or that everyone answered),
-- activates the next question after the reveal, and finalizes after
-- the last reveal. Callers hold the battle lock.
create or replace function public.advance_quiz_battle(p_battle_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_battle public.quiz_battles;
  v_question public.quiz_questions;
  v_active integer;
  v_answered integer;
  v_guard integer := 0;
begin
  loop
    v_guard := v_guard + 1;
    if v_guard > 25 then
      return;
    end if;

    select qb.* into v_battle
    from public.quiz_battles qb
    where qb.id = p_battle_id
    for update;
    if v_battle.id is null
       or v_battle.status not in ('countdown', 'playing') then
      return;
    end if;

    if v_battle.status = 'countdown' then
      if v_battle.starts_at is null or now() < v_battle.starts_at then
        return;
      end if;
      update public.quiz_players qp
      set status = 'playing'
      where qp.battle_id = v_battle.id and qp.status = 'ready';
      update public.quiz_battles qb
      set status = 'playing'
      where qb.id = v_battle.id;
      continue;
    end if;

    select qq.* into v_question
    from public.quiz_questions qq
    where qq.battle_id = v_battle.id
      and qq.question_no = v_battle.current_question;
    if v_question.battle_id is null then
      return;
    end if;

    select count(*) into v_active
    from public.quiz_players qp
    where qp.battle_id = v_battle.id and qp.status = 'playing';

    if not v_question.scored then
      select count(*) into v_answered
      from public.quiz_answers qa
      join public.quiz_players qp
        on qp.battle_id = qa.battle_id and qp.profile_id = qa.profile_id
      where qa.battle_id = v_battle.id
        and qa.question_no = v_question.question_no
        and qp.status = 'playing';
      if v_active = 0
         or now() >= v_question.ends_at
         or v_answered >= v_active then
        perform public.score_quiz_question(
          v_battle.id, v_question.question_no);
        continue;
      end if;
      return;
    end if;

    -- Scored: wait out the reveal, then move on.
    if v_question.reveal_until is not null
       and now() < v_question.reveal_until then
      return;
    end if;
    if v_question.question_no >= v_battle.questions_total or v_active = 0 then
      perform public.finalize_quiz_battle(v_battle.id);
      return;
    end if;

    update public.quiz_battles qb
    set current_question = (v_question.question_no + 1)::smallint,
        expires_at = now() + interval '30 minutes'
    where qb.id = v_battle.id;
    update public.quiz_questions qq
    set starts_at = now(),
        ends_at = now()
          + make_interval(secs => public.quiz_duration_seconds(v_battle.difficulty))
    where qq.battle_id = v_battle.id
      and qq.question_no = v_question.question_no + 1;
  end loop;
end;
$$;

-- Locks the battle and lazily expires/finalizes it past its deadline.
create or replace function public.lock_quiz_battle(p_battle_id uuid)
returns public.quiz_battles
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_battle public.quiz_battles;
  v_found boolean;
  v_has_progress boolean;
begin
  select qb.* into v_battle
  from public.quiz_battles qb
  where qb.id = p_battle_id
  for update;
  v_found := found;
  if not v_found then
    return null;
  end if;
  if v_battle.status in ('waiting', 'countdown', 'playing')
     and v_battle.expires_at <= now() then
    select exists (
      select 1 from public.quiz_questions qq
      where qq.battle_id = v_battle.id and qq.scored
    ) or exists (
      select 1 from public.quiz_answers qa
      where qa.battle_id = v_battle.id
    ) into v_has_progress;
    if v_battle.status in ('countdown', 'playing') and v_has_progress then
      perform public.score_quiz_question(
        v_battle.id, v_battle.current_question);
      perform public.finalize_quiz_battle(v_battle.id);
    else
      update public.quiz_battles qb
      set status = 'expired'
      where qb.id = v_battle.id;
      update public.quiz_players qp
      set ready = false
      where qp.battle_id = v_battle.id;
    end if;
    select qb.* into v_battle
    from public.quiz_battles qb
    where qb.id = p_battle_id;
  end if;
  return v_battle;
end;
$$;

create or replace function public.expire_stale_quiz_battles_for_profile(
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
    select qb.id
    from public.quiz_battles qb
    where qb.status in ('waiting', 'countdown', 'playing')
      and qb.expires_at <= now()
      and exists (
        select 1
        from public.quiz_players qp
        where qp.battle_id = qb.id and qp.profile_id = p_profile_id
      )
    order by qb.id
  loop
    perform public.lock_quiz_battle(v_battle_id);
  end loop;
end;
$$;

-- Mutual exclusion across all five games. Cross-game checks ignore
-- battles past expiry (they finalize/expire on next touch).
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
    from public.quiz_players qp
    join public.quiz_battles qb on qb.id = qp.battle_id
    where qp.profile_id = p_profile_id
      and qp.status in ('joined', 'ready', 'playing')
      and qb.status in ('waiting', 'countdown', 'playing')
      and (p_except_battle_id is null or qb.id <> p_except_battle_id)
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

-- Redefined so the tile/spot/draw/arrows games also respect an active
-- quiz battle (mutual exclusion in every direction).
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
  ) or exists (
    select 1
    from public.quiz_players qp
    join public.quiz_battles qb on qb.id = qp.battle_id
    where qp.profile_id = p_profile_id
      and qp.status in ('joined', 'ready', 'playing')
      and qb.status in ('waiting', 'countdown', 'playing')
      and qb.expires_at > now()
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
  ) or exists (
    select 1
    from public.quiz_players qp
    join public.quiz_battles qb on qb.id = qp.battle_id
    where qp.profile_id = p_profile_id
      and qp.status in ('joined', 'ready', 'playing')
      and qb.status in ('waiting', 'countdown', 'playing')
      and qb.expires_at > now()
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
  ) or exists (
    select 1
    from public.quiz_players qp
    join public.quiz_battles qb on qb.id = qp.battle_id
    where qp.profile_id = p_profile_id
      and qp.status in ('joined', 'ready', 'playing')
      and qb.status in ('waiting', 'countdown', 'playing')
      and qb.expires_at > now()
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
  ) or exists (
    select 1
    from public.quiz_players qp
    join public.quiz_battles qb on qb.id = qp.battle_id
    where qp.profile_id = p_profile_id
      and qp.status in ('joined', 'ready', 'playing')
      and qb.status in ('waiting', 'countdown', 'playing')
      and qb.expires_at > now()
  ) then
    raise exception using
      message = 'Είσαι ήδη σε μια ενεργή μάχη. Βγες από αυτήν πρώτα.',
      errcode = 'P0001', hint = 'already_in_battle';
  end if;
end;
$$;

-- Starts the match once everyone is ready: secret questions are
-- picked, question 1 activates after a 5-second countdown.
create or replace function public.start_quiz_battle(p_battle_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_battle public.quiz_battles;
begin
  select qb.* into v_battle
  from public.quiz_battles qb
  where qb.id = p_battle_id;

  update public.quiz_players qp
  set status = 'ready'
  where qp.battle_id = p_battle_id and qp.status <> 'left';

  update public.quiz_battles qb
  set status = 'countdown',
      current_question = 1,
      starts_at = now() + interval '5 seconds',
      expires_at = now() + interval '30 minutes'
  where qb.id = p_battle_id;

  perform public.create_quiz_questions(p_battle_id);

  update public.quiz_questions qq
  set starts_at = now() + interval '5 seconds',
      ends_at = now() + interval '5 seconds'
        + make_interval(secs => public.quiz_duration_seconds(v_battle.difficulty))
  where qq.battle_id = p_battle_id and qq.question_no = 1;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPCs. All return quiz_battle_state_json() filtered for the caller.
-- Greek error messages with stable hints, like the other games.
-- ---------------------------------------------------------------------------

create or replace function public.create_quiz_battle(
  p_category text default 'all',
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
  v_battle public.quiz_battles;
  v_attempt integer;
  v_constraint text;
begin
  if p_category is null or p_category not in (
       'all', 'animals', 'geography', 'sports', 'science',
       'history', 'food', 'stories')
     or p_difficulty is null
     or p_difficulty not in ('kids', 'family', 'hard') then
    raise exception using
      message = 'Μη έγκυρη κατηγορία ή δυσκολία.',
      errcode = '22023', hint = 'invalid_quiz_settings';
  end if;

  perform public.expire_stale_quiz_battles_for_profile(v_profile.id);
  perform public.expire_stale_arrows_battles_for_profile(v_profile.id);
  perform public.expire_stale_draw_battles_for_profile(v_profile.id);
  perform public.expire_stale_spot_battles_for_profile(v_profile.id);
  perform public.expire_stale_battles_for_profile(v_profile.id);
  perform public.assert_not_in_active_quiz_battle(v_profile.id);

  for v_attempt in 1 .. 10 loop
    begin
      insert into public.quiz_battles (
        family_id, code, category, difficulty, created_by)
      values (
        v_profile.family_id,
        public.generate_battle_code(),
        p_category,
        p_difficulty,
        v_profile.id
      )
      returning * into v_battle;
      exit;
    exception when unique_violation then
      get stacked diagnostics v_constraint = constraint_name;
      if v_constraint <> 'quiz_battles_code_active_unique'
         or v_attempt = 10 then
        raise;
      end if;
    end;
  end loop;

  insert into public.quiz_players (
    battle_id, profile_id, family_id, slot, is_host)
  values (
    v_battle.id, v_profile.id, v_profile.family_id, 1, true);

  return public.quiz_battle_state_json(v_battle.id, v_profile.id);
end;
$$;

create or replace function public.join_quiz_battle(p_code text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
  v_code text := upper(regexp_replace(coalesce(p_code, ''), '[\s-]', '', 'g'));
  v_battle public.quiz_battles;
  v_battle_id uuid;
  v_me public.quiz_players;
  v_found boolean;
  v_active_players integer;
  v_slot smallint;
begin
  if v_code !~ '^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$' then
    raise exception using
      message = 'Μη έγκυρος κωδικός μάχης.',
      errcode = '22023', hint = 'invalid_battle_code';
  end if;

  select qb.id into v_battle_id
  from public.quiz_battles qb
  where qb.code = v_code
    and qb.family_id = v_profile.family_id
    and qb.status in ('waiting', 'countdown', 'playing')
  order by qb.created_at desc
  limit 1;
  if v_battle_id is null then
    raise exception using
      message = 'Δεν βρέθηκε ενεργή μάχη με αυτόν τον κωδικό.',
      errcode = 'P0002', hint = 'battle_not_found';
  end if;

  v_battle := public.lock_quiz_battle(v_battle_id);

  perform public.expire_stale_quiz_battles_for_profile(v_profile.id);
  perform public.expire_stale_arrows_battles_for_profile(v_profile.id);
  perform public.expire_stale_draw_battles_for_profile(v_profile.id);
  perform public.expire_stale_spot_battles_for_profile(v_profile.id);
  perform public.expire_stale_battles_for_profile(v_profile.id);
  perform public.assert_not_in_active_quiz_battle(v_profile.id, v_battle.id);

  perform 1
  from public.quiz_players qp
  where qp.battle_id = v_battle.id
  order by qp.slot
  for update;

  select qp.* into v_me
  from public.quiz_players qp
  where qp.battle_id = v_battle.id and qp.profile_id = v_profile.id;
  v_found := found;

  if v_found and v_me.status <> 'left' then
    perform public.advance_quiz_battle(v_battle.id);
    return public.quiz_battle_state_json(v_battle.id, v_profile.id);
  end if;

  if v_battle.status <> 'waiting' then
    raise exception using
      message = 'Η μάχη δεν δέχεται πλέον παίκτες.',
      errcode = 'P0001', hint = 'battle_not_joinable';
  end if;

  select count(*) into v_active_players
  from public.quiz_players qp
  where qp.battle_id = v_battle.id and qp.status <> 'left';
  if v_active_players >= 4 then
    raise exception using
      message = 'Η μάχη έχει ήδη τέσσερις παίκτες.',
      errcode = 'P0001', hint = 'battle_full';
  end if;

  if v_found then
    update public.quiz_players qp
    set status = 'joined', ready = false, is_host = false, rank = null,
        score = 0, correct_count = 0
    where qp.battle_id = v_battle.id and qp.profile_id = v_profile.id;
  else
    delete from public.quiz_players qp
    where qp.battle_id = v_battle.id and qp.status = 'left';

    select min(candidate.slot)::smallint into v_slot
    from generate_series(1, 4) as candidate(slot)
    where not exists (
      select 1 from public.quiz_players qp
      where qp.battle_id = v_battle.id and qp.slot = candidate.slot
    );
    if v_slot is null then
      raise exception using
        message = 'Η μάχη έχει ήδη τέσσερις παίκτες.',
        errcode = 'P0001', hint = 'battle_full';
    end if;

    insert into public.quiz_players (
      battle_id, profile_id, family_id, slot, is_host)
    values (
      v_battle.id, v_profile.id, v_profile.family_id, v_slot, false);
  end if;

  update public.quiz_battles qb
  set expires_at = now() + interval '30 minutes'
  where qb.id = v_battle.id;

  return public.quiz_battle_state_json(v_battle.id, v_profile.id);
end;
$$;

-- Countdown starts when at least two players joined and all are ready.
create or replace function public.set_quiz_ready(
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
  v_battle public.quiz_battles;
  v_players integer;
  v_ready_players integer;
begin
  v_battle := public.lock_quiz_battle(p_battle_id);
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
    select 1 from public.quiz_players qp
    where qp.battle_id = v_battle.id
      and qp.profile_id = v_profile.id
      and qp.status in ('joined', 'ready')
  ) then
    raise exception using
      message = 'Δεν συμμετέχεις σε αυτή τη μάχη.',
      errcode = '42501', hint = 'not_a_player';
  end if;

  perform 1
  from public.quiz_players qp
  where qp.battle_id = v_battle.id
  order by qp.slot
  for update;

  update public.quiz_players qp
  set ready = p_ready,
      status = case when p_ready then 'ready' else 'joined' end
  where qp.battle_id = v_battle.id and qp.profile_id = v_profile.id;

  select count(*), count(*) filter (where qp.ready)
  into v_players, v_ready_players
  from public.quiz_players qp
  where qp.battle_id = v_battle.id and qp.status <> 'left';

  if v_players >= 2 and v_ready_players = v_players then
    perform public.start_quiz_battle(v_battle.id);
  else
    -- Back to the lobby; drop questions from a cancelled start.
    delete from public.quiz_questions qq where qq.battle_id = v_battle.id;
    delete from public.quiz_answers qa where qa.battle_id = v_battle.id;
    update public.quiz_battles qb
    set status = 'waiting', starts_at = null, current_question = 1,
        expires_at = now() + interval '30 minutes'
    where qb.id = v_battle.id;
  end if;

  return public.quiz_battle_state_json(v_battle.id, v_profile.id);
end;
$$;

-- Read path for clients (polling + realtime pings). Also lazily
-- advances the match so an idle player cannot stall it.
create or replace function public.get_quiz_battle_state(p_battle_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
  v_battle public.quiz_battles;
begin
  v_battle := public.lock_quiz_battle(p_battle_id);
  if v_battle.id is null or v_battle.family_id <> v_profile.family_id then
    raise exception using
      message = 'Δεν βρέθηκε η μάχη.',
      errcode = 'P0002', hint = 'battle_not_found';
  end if;
  if not exists (
    select 1 from public.quiz_players qp
    where qp.battle_id = v_battle.id and qp.profile_id = v_profile.id
  ) then
    raise exception using
      message = 'Δεν συμμετέχεις σε αυτή τη μάχη.',
      errcode = '42501', hint = 'not_a_player';
  end if;

  perform public.advance_quiz_battle(v_battle.id);

  return public.quiz_battle_state_json(v_battle.id, v_profile.id);
end;
$$;

-- First answer stands. Submitting also advances the match, so the
-- reveal appears as soon as everyone has answered.
create or replace function public.submit_quiz_answer(
  p_battle_id uuid,
  p_question_no integer,
  p_display_index integer
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
  v_battle public.quiz_battles;
  v_question public.quiz_questions;
  v_me public.quiz_players;
  v_found boolean;
begin
  if p_question_no is null or p_question_no < 1 or p_question_no > 10
     or p_display_index is null
     or p_display_index < 0 or p_display_index > 3 then
    raise exception using
      message = 'Μη έγκυρη απάντηση.',
      errcode = '22023', hint = 'invalid_answer';
  end if;

  v_battle := public.lock_quiz_battle(p_battle_id);
  if v_battle.id is null or v_battle.family_id <> v_profile.family_id then
    raise exception using
      message = 'Δεν βρέθηκε η μάχη.',
      errcode = 'P0002', hint = 'battle_not_found';
  end if;

  select qp.* into v_me
  from public.quiz_players qp
  where qp.battle_id = v_battle.id and qp.profile_id = v_profile.id;
  v_found := found;
  if not v_found or v_me.status = 'left' then
    raise exception using
      message = 'Δεν συμμετέχεις σε αυτή τη μάχη.',
      errcode = '42501', hint = 'not_a_player';
  end if;

  perform public.advance_quiz_battle(v_battle.id);
  select qb.* into v_battle
  from public.quiz_battles qb
  where qb.id = v_battle.id;

  select qq.* into v_question
  from public.quiz_questions qq
  where qq.battle_id = v_battle.id
    and qq.question_no = v_battle.current_question;
  v_found := found;

  if v_battle.status <> 'playing'
     or not v_found
     or v_question.scored
     or p_question_no is distinct from v_battle.current_question then
    raise exception using
      message = 'Η ερώτηση δεν παίζεται τώρα.',
      errcode = 'P0001', hint = 'question_not_playing';
  end if;
  if now() < v_question.starts_at then
    raise exception using
      message = 'Η ερώτηση δεν έχει ξεκινήσει ακόμη.',
      errcode = 'P0001', hint = 'question_not_started';
  end if;
  if now() > v_question.ends_at then
    raise exception using
      message = 'Τέλος χρόνου για αυτή την ερώτηση!',
      errcode = 'P0001', hint = 'question_over';
  end if;

  insert into public.quiz_answers (
    battle_id, question_no, profile_id, family_id, display_index)
  values (
    v_battle.id, v_question.question_no, v_profile.id,
    v_battle.family_id, p_display_index::smallint)
  on conflict (battle_id, question_no, profile_id) do nothing;

  update public.quiz_players qp
  set status = 'playing'
  where qp.battle_id = v_battle.id
    and qp.profile_id = v_profile.id
    and qp.status = 'ready';

  perform public.advance_quiz_battle(v_battle.id);

  return public.quiz_battle_state_json(v_battle.id, v_profile.id);
end;
$$;

-- Leaving the lobby deletes the row and passes host; leaving during
-- countdown/play marks 'left' (score stands, ranked at finalize).
create or replace function public.leave_quiz_battle(p_battle_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
  v_battle public.quiz_battles;
  v_me public.quiz_players;
  v_found boolean;
  v_players integer;
  v_ready_players integer;
  v_new_host uuid;
  v_has_progress boolean;
begin
  v_battle := public.lock_quiz_battle(p_battle_id);
  if v_battle.id is null or v_battle.family_id <> v_profile.family_id then
    raise exception using
      message = 'Δεν βρέθηκε η μάχη.',
      errcode = 'P0002', hint = 'battle_not_found';
  end if;

  perform 1
  from public.quiz_players qp
  where qp.battle_id = v_battle.id
  order by qp.slot
  for update;

  select qp.* into v_me
  from public.quiz_players qp
  where qp.battle_id = v_battle.id and qp.profile_id = v_profile.id;
  v_found := found;
  if not v_found then
    raise exception using
      message = 'Δεν συμμετέχεις σε αυτή τη μάχη.',
      errcode = '42501', hint = 'not_a_player';
  end if;
  if v_battle.status in ('finished', 'cancelled', 'expired')
     or v_me.status in ('left', 'finished') then
    return public.quiz_battle_state_json(v_battle.id, v_profile.id);
  end if;

  if v_battle.status = 'waiting' then
    delete from public.quiz_players qp
    where qp.battle_id = v_battle.id and qp.profile_id = v_profile.id;

    select qp.profile_id into v_new_host
    from public.quiz_players qp
    where qp.battle_id = v_battle.id and qp.status <> 'left'
    order by qp.slot
    limit 1;

    if v_new_host is null then
      update public.quiz_battles qb
      set status = 'cancelled', starts_at = null
      where qb.id = v_battle.id;
      return public.quiz_battle_state_json(v_battle.id, v_profile.id);
    end if;

    if v_me.is_host then
      update public.quiz_players qp
      set is_host = true
      where qp.battle_id = v_battle.id and qp.profile_id = v_new_host;
      update public.quiz_battles qb
      set created_by = v_new_host
      where qb.id = v_battle.id;
    end if;

    select count(*), count(*) filter (where qp.ready)
    into v_players, v_ready_players
    from public.quiz_players qp
    where qp.battle_id = v_battle.id and qp.status <> 'left';

    if v_players >= 2 and v_ready_players = v_players then
      perform public.start_quiz_battle(v_battle.id);
    else
      update public.quiz_battles qb
      set status = 'waiting', starts_at = null,
          expires_at = now() + interval '30 minutes'
      where qb.id = v_battle.id;
    end if;

    return public.quiz_battle_state_json(v_battle.id, v_profile.id);
  end if;

  -- Countdown or playing.
  update public.quiz_players qp
  set status = 'left', ready = false, is_host = false
  where qp.battle_id = v_battle.id and qp.profile_id = v_profile.id;

  select count(*) into v_players
  from public.quiz_players qp
  where qp.battle_id = v_battle.id and qp.status <> 'left';

  if v_players = 0 then
    select exists (
      select 1 from public.quiz_answers qa
      where qa.battle_id = v_battle.id
    ) into v_has_progress;
    if v_has_progress and v_battle.starts_at <= now() then
      perform public.score_quiz_question(
        v_battle.id, v_battle.current_question);
      perform public.finalize_quiz_battle(v_battle.id);
    else
      update public.quiz_battles qb
      set status = 'cancelled', starts_at = null
      where qb.id = v_battle.id;
    end if;
    return public.quiz_battle_state_json(v_battle.id, v_profile.id);
  end if;

  if v_me.is_host then
    select qp.profile_id into v_new_host
    from public.quiz_players qp
    where qp.battle_id = v_battle.id and qp.status <> 'left'
    order by qp.slot
    limit 1;
    update public.quiz_players qp
    set is_host = true
    where qp.battle_id = v_battle.id and qp.profile_id = v_new_host;
    update public.quiz_battles qb
    set created_by = v_new_host
    where qb.id = v_battle.id;
  end if;

  if v_battle.status = 'countdown' and now() < v_battle.starts_at
     and v_players < 2 then
    delete from public.quiz_questions qq where qq.battle_id = v_battle.id;
    update public.quiz_battles qb
    set status = 'waiting', starts_at = null, current_question = 1,
        expires_at = now() + interval '30 minutes'
    where qb.id = v_battle.id;
    return public.quiz_battle_state_json(v_battle.id, v_profile.id);
  end if;

  perform public.advance_quiz_battle(v_battle.id);

  return public.quiz_battle_state_json(v_battle.id, v_profile.id);
end;
$$;

-- Rematch: same category/difficulty, fresh secret questions/code,
-- previous non-left participants who are not in another active battle
-- pre-joined, caller host, nobody ready. Idempotent while a live
-- rematch exists.
create or replace function public.rematch_quiz_battle(p_battle_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
  v_old public.quiz_battles;
  v_new public.quiz_battles;
  v_existing_id uuid;
  v_attempt integer;
  v_constraint text;
  v_participant uuid;
begin
  v_old := public.lock_quiz_battle(p_battle_id);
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
    select 1 from public.quiz_players qp
    where qp.battle_id = v_old.id
      and qp.profile_id = v_profile.id
      and qp.status <> 'left'
  ) then
    raise exception using
      message = 'Δεν συμμετείχες σε αυτή τη μάχη.',
      errcode = '42501', hint = 'not_a_player';
  end if;

  select qb.id into v_existing_id
  from public.quiz_battles qb
  where qb.rematch_of = v_old.id
    and qb.status in ('waiting', 'countdown', 'playing')
  limit 1;
  if v_existing_id is not null then
    return public.quiz_battle_state_json(v_existing_id, v_profile.id);
  end if;

  for v_participant in
    select qp.profile_id
    from public.quiz_players qp
    where qp.battle_id = v_old.id and qp.status <> 'left'
  loop
    perform public.expire_stale_quiz_battles_for_profile(v_participant);
    perform public.expire_stale_arrows_battles_for_profile(v_participant);
    perform public.expire_stale_draw_battles_for_profile(v_participant);
    perform public.expire_stale_spot_battles_for_profile(v_participant);
    perform public.expire_stale_battles_for_profile(v_participant);
  end loop;
  perform public.assert_not_in_active_quiz_battle(v_profile.id);

  for v_attempt in 1 .. 10 loop
    begin
      insert into public.quiz_battles (
        family_id, code, category, difficulty, questions_total,
        created_by, rematch_of)
      values (
        v_old.family_id,
        public.generate_battle_code(),
        v_old.category,
        v_old.difficulty,
        v_old.questions_total,
        v_profile.id,
        v_old.id
      )
      returning * into v_new;
      exit;
    exception when unique_violation then
      get stacked diagnostics v_constraint = constraint_name;
      if v_constraint = 'quiz_battles_rematch_active_unique' then
        select qb.id into v_existing_id
        from public.quiz_battles qb
        where qb.rematch_of = v_old.id
          and qb.status in ('waiting', 'countdown', 'playing')
        limit 1;
        if v_existing_id is not null then
          return public.quiz_battle_state_json(v_existing_id, v_profile.id);
        end if;
        raise;
      elsif v_constraint <> 'quiz_battles_code_active_unique'
            or v_attempt = 10 then
        raise;
      end if;
    end;
  end loop;

  insert into public.quiz_players (
    battle_id, profile_id, family_id, slot, is_host)
  select
    v_new.id,
    participant.profile_id,
    v_old.family_id,
    participant.new_slot,
    participant.profile_id = v_profile.id
  from (
    select
      qp.profile_id,
      row_number() over (
        order by case when qp.profile_id = v_profile.id then 0 else 1 end,
                 qp.slot
      )::smallint as new_slot
    from public.quiz_players qp
    where qp.battle_id = v_old.id
      and qp.status <> 'left'
      and not exists (
        select 1
        from public.quiz_players other_qp
        join public.quiz_battles other_qb
          on other_qb.id = other_qp.battle_id
        where other_qp.profile_id = qp.profile_id
          and other_qp.status in ('joined', 'ready', 'playing')
          and other_qb.status in ('waiting', 'countdown', 'playing')
      )
      and not exists (
        select 1
        from public.battle_players other_bp
        join public.battles other_b
          on other_b.id = other_bp.battle_id
        where other_bp.profile_id = qp.profile_id
          and other_bp.status in ('joined', 'ready', 'playing')
          and other_b.status in ('waiting', 'ready', 'countdown', 'playing')
      )
      and not exists (
        select 1
        from public.spot_players other_sp
        join public.spot_battles other_sb
          on other_sb.id = other_sp.battle_id
        where other_sp.profile_id = qp.profile_id
          and other_sp.status in ('joined', 'ready', 'playing')
          and other_sb.status in ('waiting', 'countdown', 'playing')
      )
      and not exists (
        select 1
        from public.draw_players other_dp
        join public.draw_battles other_db
          on other_db.id = other_dp.battle_id
        where other_dp.profile_id = qp.profile_id
          and other_dp.status in ('joined', 'ready', 'playing')
          and other_db.status in ('waiting', 'countdown', 'playing')
      )
      and not exists (
        select 1
        from public.arrows_players other_ap
        join public.arrows_battles other_ab
          on other_ab.id = other_ap.battle_id
        where other_ap.profile_id = qp.profile_id
          and other_ap.status in ('joined', 'ready', 'playing')
          and other_ab.status in ('waiting', 'countdown', 'playing')
      )
  ) participant;

  return public.quiz_battle_state_json(v_new.id, v_profile.id);
end;
$$;

create or replace function public.expire_quiz_battle(p_battle_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles := public.require_current_profile();
  v_battle public.quiz_battles;
begin
  v_battle := public.lock_quiz_battle(p_battle_id);
  if v_battle.id is null or v_battle.family_id <> v_profile.family_id then
    raise exception using
      message = 'Δεν βρέθηκε η μάχη.',
      errcode = 'P0002', hint = 'battle_not_found';
  end if;
  if not exists (
    select 1 from public.quiz_players qp
    where qp.battle_id = v_battle.id and qp.profile_id = v_profile.id
  ) then
    raise exception using
      message = 'Δεν συμμετέχεις σε αυτή τη μάχη.',
      errcode = '42501', hint = 'not_a_player';
  end if;
  perform public.advance_quiz_battle(v_battle.id);
  return public.quiz_battle_state_json(v_battle.id, v_profile.id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Row Level Security: read-only for clients, own family only.
-- quiz_questions / quiz_answers intentionally get NO select policy.
-- ---------------------------------------------------------------------------

alter table public.quiz_battles enable row level security;
alter table public.quiz_players enable row level security;
alter table public.quiz_questions enable row level security;
alter table public.quiz_answers enable row level security;

drop policy if exists quiz_battles_select_family on public.quiz_battles;
create policy quiz_battles_select_family on public.quiz_battles
  for select to authenticated
  using (family_id = public.current_family_id());

drop policy if exists quiz_players_select_family on public.quiz_players;
create policy quiz_players_select_family on public.quiz_players
  for select to authenticated
  using (family_id = public.current_family_id());

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

revoke all on table
  public.quiz_battles, public.quiz_players,
  public.quiz_questions, public.quiz_answers
from public, anon, authenticated;

grant select on public.quiz_battles to authenticated;
grant select on public.quiz_players to authenticated;

grant all on table
  public.quiz_battles, public.quiz_players,
  public.quiz_questions, public.quiz_answers
to service_role;

revoke execute on function
  public.derive_family_from_quiz_battle(),
  public.quiz_question_count(text, text),
  public.quiz_correct_index(text),
  public.quiz_duration_seconds(text),
  public.quiz_pool_ids(text, text),
  public.create_quiz_questions(uuid),
  public.quiz_battle_state_json(uuid, uuid),
  public.score_quiz_question(uuid, integer),
  public.finalize_quiz_battle(uuid),
  public.advance_quiz_battle(uuid),
  public.lock_quiz_battle(uuid),
  public.expire_stale_quiz_battles_for_profile(uuid),
  public.assert_not_in_active_quiz_battle(uuid, uuid),
  public.assert_not_in_active_battle(uuid, uuid),
  public.assert_not_in_active_spot_battle(uuid, uuid),
  public.assert_not_in_active_draw_battle(uuid, uuid),
  public.assert_not_in_active_arrows_battle(uuid, uuid),
  public.start_quiz_battle(uuid),
  public.create_quiz_battle(text, text),
  public.join_quiz_battle(text),
  public.set_quiz_ready(uuid, boolean),
  public.get_quiz_battle_state(uuid),
  public.submit_quiz_answer(uuid, integer, integer),
  public.leave_quiz_battle(uuid),
  public.rematch_quiz_battle(uuid),
  public.expire_quiz_battle(uuid)
from public, anon, authenticated;

grant execute on function
  public.create_quiz_battle(text, text),
  public.join_quiz_battle(text),
  public.set_quiz_ready(uuid, boolean),
  public.get_quiz_battle_state(uuid),
  public.submit_quiz_answer(uuid, integer, integer),
  public.leave_quiz_battle(uuid),
  public.rematch_quiz_battle(uuid),
  public.expire_quiz_battle(uuid)
to authenticated;

-- ---------------------------------------------------------------------------
-- Realtime (secret tables are NOT published)
-- ---------------------------------------------------------------------------

alter table public.quiz_battles replica identity full;
alter table public.quiz_players replica identity full;

do $$
declare
  v_table text;
begin
  if exists (
    select 1 from pg_catalog.pg_publication
    where pubname = 'supabase_realtime'
  ) then
    foreach v_table in array array[
      'quiz_battles', 'quiz_players'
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
