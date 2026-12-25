-- Fix: guess validation timed out building giant allowed-word arrays
-- per call (22k words for hard). Allowed words now live in one
-- '|WORD|WORD|...' blob row per difficulty (kids 3014, family 9581,
-- hard 22138 words from src/lingo/dictionary.ts + curated lists),
-- loaded in chunks after this DDL; lingo_is_allowed does an exact
-- '|WORD|' substring lookup.
create table if not exists public.lingo_allowed_blob (
  difficulty text primary key,
  words text not null default ''
);
alter table public.lingo_allowed_blob enable row level security;
insert into public.lingo_allowed_blob (difficulty)
values ('kids'), ('family'), ('hard')
on conflict (difficulty) do nothing;

create or replace function public.lingo_is_allowed(p_difficulty text, p_guess text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.lingo_allowed_blob
    where difficulty = p_difficulty
      and position('|' || p_guess || '|' in words) > 0
  );
$$;
revoke all on function public.lingo_is_allowed(text, text) from public, anon, authenticated;

create or replace function public.submit_lingo_guess(
  p_battle_id uuid,
  p_guess text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles%rowtype;
  v_battle public.lingo_battles%rowtype;
  v_player public.lingo_players%rowtype;
  v_secret public.lingo_secrets%rowtype;
  v_guess text;
  v_pattern text;
  v_solved boolean;
  v_attempts integer;
  v_violation text;
begin
  v_profile := public.require_current_profile();
  v_battle := public.lock_lingo_battle(p_battle_id);
  if v_battle.family_id <> v_profile.family_id then
    raise exception 'Το παιχνίδι δεν βρέθηκε' using hint = 'battle_not_found';
  end if;
  -- Advance first: this enforces the timed variant's deadline, so a
  -- guess submitted after 2:00 can never count.
  perform public.advance_lingo_battle(p_battle_id);
  select * into v_battle from public.lingo_battles where id = p_battle_id;

  select * into v_player
  from public.lingo_players
  where battle_id = p_battle_id and profile_id = v_profile.id
  for update;
  if not found or v_player.status = 'left' then
    raise exception 'Δεν συμμετέχεις σε αυτό το παιχνίδι'
      using hint = 'not_a_player';
  end if;
  if v_battle.time_limit_seconds is not null
     and v_battle.starts_at is not null
     and v_battle.starts_at
         + make_interval(secs => v_battle.time_limit_seconds) <= now()
     and not v_player.solved
     and v_player.attempts_used < v_battle.max_attempts then
    raise exception 'Τελείωσε ο χρόνος!' using hint = 'time_up';
  end if;
  if v_battle.status <> 'playing' or v_player.status <> 'playing' then
    raise exception 'Το παιχνίδι δεν είναι σε εξέλιξη'
      using hint = 'battle_not_playing';
  end if;

  -- Normalise: uppercase, tonos/dialytika stripped, final sigma -> sigma.
  v_guess := translate(
    upper(trim(coalesce(p_guess, ''))),
    'ΆΈΉΊΌΎΏΪΫς',
    'ΑΕΗΙΟΥΩΙΥΣ'
  );
  if char_length(v_guess) <> v_battle.word_length
     or v_guess !~ '^[Α-Ω]+$' then
    raise exception 'Η λέξη πρέπει να έχει % γράμματα', v_battle.word_length
      using hint = 'invalid_guess';
  end if;
  if not public.lingo_is_allowed(v_battle.difficulty, v_guess) then
    -- No attempt is consumed for an unknown word.
    raise exception 'Δεν ξέρω αυτή τη λέξη' using hint = 'unknown_word';
  end if;

  select * into v_secret from public.lingo_secrets where battle_id = p_battle_id;
  if not found then
    raise exception 'Το παιχνίδι δεν είναι σε εξέλιξη'
      using hint = 'battle_not_playing';
  end if;

  if v_battle.variant <> 'classic'
     and left(v_guess, 1) <> left(v_secret.word, 1) then
    raise exception 'Η λέξη ξεκινάει από %', left(v_secret.word, 1)
      using hint = 'first_letter';
  end if;

  if v_battle.hard_mode then
    v_violation := public.lingo_hard_mode_violation(
      p_battle_id, v_profile.id, v_guess
    );
    if v_violation is not null then
      raise exception '%', v_violation using hint = 'hard_mode';
    end if;
  end if;

  v_pattern := public.lingo_pattern(v_guess, v_secret.word);
  v_solved := v_guess = v_secret.word;
  v_attempts := v_player.attempts_used + 1;

  insert into public.lingo_guesses (
    battle_id, family_id, profile_id, attempt_no, guess, pattern
  )
  values (
    p_battle_id, v_battle.family_id, v_profile.id,
    v_attempts, v_guess, v_pattern
  );

  update public.lingo_players
  set attempts_used = v_attempts,
      solved = v_solved,
      status = case
        when v_solved or v_attempts >= v_battle.max_attempts
          then 'finished'
        else 'playing'
      end,
      finished_at = case
        when v_solved or v_attempts >= v_battle.max_attempts
          then now()
        else finished_at
      end
  where id = v_player.id;

  perform public.advance_lingo_battle(p_battle_id);
  return public.lingo_battle_state_json(p_battle_id, v_profile.id);
end;
$$;
