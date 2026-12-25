-- «Lingo» variants + hard mode.
--
-- Three variants, host-chosen at creation and applied to everyone:
--   classic     — no help, no clock (the original game);
--   first-timed — first letter given/locked, 2:00 total clock from
--                 starts_at; at the deadline a still-playing player
--                 is finished unsolved (server-enforced in
--                 advance_lingo_battle, checked on every state
--                 fetch and guess submit);
--   first       — first letter given/locked, no clock.
-- The given first letter is an intended reveal: state payloads carry
-- first_letter for the first-letter variants once the battle has
-- started (same gating as the kids category emoji), never in
-- classic. The word itself stays secret until the battle finishes.
--
-- Hard mode (🔥): every guess must use revealed hints — green
-- letters fixed in position, yellow/green letters present at least
-- as many times as the most copies revealed in one earlier guess.
-- Violations are rejected with a specific Greek message and consume
-- no attempt, mirroring hardModeViolation() in src/lingo/engine.ts.
--
-- Backward compatibility: create_lingo_battle gains p_variant /
-- p_hard_mode with defaults, so old clients calling with only
-- p_difficulty keep working (classic, no hard mode). The old
-- one-argument function is dropped first so named-argument calls
-- cannot become ambiguous between overloads.

alter table public.lingo_battles
  add column variant text not null default 'classic'
    check (variant in ('classic', 'first-timed', 'first')),
  add column hard_mode boolean not null default false,
  add column time_limit_seconds integer
    check (time_limit_seconds is null
           or time_limit_seconds between 30 and 600);

create or replace function public.lingo_variant_time_limit(p_variant text)
returns integer
language sql
immutable
set search_path = ''
as $$
  select case when p_variant = 'first-timed' then 120 end;
$$;

-- Hard-mode check against the player's own guess history. Returns a
-- Greek rejection message, or null when the guess is legal.
create or replace function public.lingo_hard_mode_violation(
  p_battle_id uuid,
  p_profile_id uuid,
  p_guess text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row record;
  v_i integer;
  v_letter text;
  v_required integer;
  v_have integer;
begin
  -- Green letters are fixed in their position.
  for v_row in
    select guess, pattern
    from public.lingo_guesses
    where battle_id = p_battle_id and profile_id = p_profile_id
    order by attempt_no
  loop
    for v_i in 1 .. char_length(v_row.guess) loop
      if substr(v_row.pattern, v_i, 1) = 'G'
         and substr(p_guess, v_i, 1) <> substr(v_row.guess, v_i, 1) then
        return format(
          'Πρέπει να χρησιμοποιήσεις το γράμμα %s στη θέση %s',
          substr(v_row.guess, v_i, 1), v_i
        );
      end if;
    end loop;
  end loop;

  -- Yellow/green letters must appear at least as many times as the
  -- most copies revealed in a single earlier guess.
  for v_letter, v_required in
    select letter, max(revealed)
    from (
      select
        substr(g.guess, pos, 1) as letter,
        count(*) filter (
          where substr(g.pattern, pos, 1) in ('G', 'Y')
        ) over (partition by g.id, substr(g.guess, pos, 1)) as revealed
      from public.lingo_guesses g
      cross join generate_series(1, char_length(g.guess)) as pos
      where g.battle_id = p_battle_id
        and g.profile_id = p_profile_id
        and substr(g.pattern, pos, 1) in ('G', 'Y')
    ) counts
    group by letter
  loop
    select count(*) into v_have
    from generate_series(1, char_length(p_guess)) as pos
    where substr(p_guess, pos, 1) = v_letter;
    if v_have < v_required then
      if v_required > 1 then
        return format(
          'Πρέπει να χρησιμοποιήσεις το γράμμα %s %s φορές',
          v_letter, v_required
        );
      end if;
      return format('Πρέπει να χρησιμοποιήσεις το γράμμα %s', v_letter);
    end if;
  end loop;

  return null;
end;
$$;

-- State payload: adds first_letter for the first-letter variants
-- once started. Battle rows already carry variant/hard_mode/
-- time_limit_seconds via to_jsonb.
create or replace function public.lingo_battle_state_json(
  p_battle_id uuid,
  p_profile_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_battle public.lingo_battles%rowtype;
  v_secret public.lingo_secrets%rowtype;
  v_started boolean;
begin
  select * into v_battle from public.lingo_battles where id = p_battle_id;
  select * into v_secret from public.lingo_secrets where battle_id = p_battle_id;
  v_started := v_battle.status in ('countdown', 'playing', 'finished')
    and v_battle.starts_at is not null
    and v_battle.starts_at <= now();
  return jsonb_build_object(
    'battle', to_jsonb(v_battle),
    'players', coalesce((
      select jsonb_agg(to_jsonb(p) order by p.slot)
      from public.lingo_players p
      where p.battle_id = p_battle_id
    ), '[]'::jsonb),
    'my_guesses', coalesce((
      select jsonb_agg(
        jsonb_build_object('guess', g.guess, 'pattern', g.pattern)
        order by g.attempt_no
      )
      from public.lingo_guesses g
      where g.battle_id = p_battle_id
        and g.profile_id = p_profile_id
    ), '[]'::jsonb),
    'category_emoji', case when v_started then v_secret.category_emoji end,
    'first_letter', case
      when v_started and v_battle.variant <> 'classic'
        then left(v_secret.word, 1)
    end,
    'word', case when v_battle.status = 'finished' then v_secret.word end
  );
end;
$$;

-- Countdown -> playing once starts_at passes; first-timed players
-- still guessing at the deadline finish unsolved there; finish once
-- nobody is still guessing.
create or replace function public.advance_lingo_battle(p_battle_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_battle public.lingo_battles%rowtype;
begin
  select * into v_battle
  from public.lingo_battles
  where id = p_battle_id
  for update;
  if not found then
    return;
  end if;

  if v_battle.status = 'countdown' and v_battle.starts_at <= now() then
    update public.lingo_players
    set status = 'playing'
    where battle_id = p_battle_id and status = 'ready';
    update public.lingo_battles
    set status = 'playing'
    where id = p_battle_id;
    v_battle.status := 'playing';
  end if;

  -- Timed variant: the 2:00 clock runs from starts_at for everyone.
  -- finished_at is pinned to the deadline so ranking stays fair and
  -- submit can tell a timeout apart from exhausted attempts.
  if v_battle.status = 'playing'
     and v_battle.time_limit_seconds is not null
     and v_battle.starts_at
         + make_interval(secs => v_battle.time_limit_seconds) <= now() then
    update public.lingo_players
    set status = 'finished',
        finished_at = v_battle.starts_at
          + make_interval(secs => v_battle.time_limit_seconds)
    where battle_id = p_battle_id and status = 'playing';
  end if;

  if v_battle.status = 'playing'
     and not exists (
       select 1 from public.lingo_players
       where battle_id = p_battle_id and status = 'playing'
     )
     and exists (
       select 1 from public.lingo_players
       where battle_id = p_battle_id and status <> 'left'
     ) then
    perform public.finalize_lingo_battle(p_battle_id);
  end if;
end;
$$;

drop function public.create_lingo_battle(text);

create or replace function public.create_lingo_battle(
  p_difficulty text,
  p_variant text default 'classic',
  p_hard_mode boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles%rowtype;
  v_battle public.lingo_battles%rowtype;
begin
  v_profile := public.require_current_profile();
  if p_difficulty not in ('kids', 'family', 'hard') then
    raise exception 'Διάλεξε επίπεδο δυσκολίας' using hint = 'invalid_difficulty';
  end if;
  if coalesce(p_variant, 'classic') not in ('classic', 'first-timed', 'first') then
    raise exception 'Διάλεξε παραλλαγή' using hint = 'invalid_variant';
  end if;
  perform public.expire_stale_battles_for_profile(v_profile.id);
  perform public.expire_stale_spot_battles_for_profile(v_profile.id);
  perform public.expire_stale_draw_battles_for_profile(v_profile.id);
  perform public.expire_stale_arrows_battles_for_profile(v_profile.id);
  perform public.expire_stale_quiz_battles_for_profile(v_profile.id);
  perform public.expire_stale_lingo_battles_for_profile(v_profile.id);
  perform public.assert_not_in_active_lingo_battle(v_profile.id);

  insert into public.lingo_battles (
    family_id, host_profile_id, code, difficulty, word_length,
    max_attempts, variant, hard_mode, time_limit_seconds
  )
  values (
    v_profile.family_id,
    v_profile.id,
    public.generate_battle_code(),
    p_difficulty,
    public.lingo_word_length(p_difficulty),
    public.lingo_max_attempts(p_difficulty),
    coalesce(p_variant, 'classic'),
    coalesce(p_hard_mode, false),
    public.lingo_variant_time_limit(coalesce(p_variant, 'classic'))
  )
  returning * into v_battle;

  insert into public.lingo_players (battle_id, family_id, profile_id, slot, is_host)
  values (v_battle.id, v_profile.family_id, v_profile.id, 1, true);

  return public.lingo_battle_state_json(v_battle.id, v_profile.id);
end;
$$;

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
  if not (v_guess = any (public.lingo_allowed_words(v_battle.difficulty))) then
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

-- Rematch keeps difficulty, variant and hard mode.
create or replace function public.rematch_lingo_battle(p_battle_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles%rowtype;
  v_battle public.lingo_battles%rowtype;
  v_new public.lingo_battles%rowtype;
  v_slot integer := 0;
  v_participant record;
begin
  v_profile := public.require_current_profile();
  v_battle := public.lock_lingo_battle(p_battle_id);
  if v_battle.family_id <> v_profile.family_id then
    raise exception 'Το παιχνίδι δεν βρέθηκε' using hint = 'battle_not_found';
  end if;
  if not exists (
    select 1 from public.lingo_players
    where battle_id = p_battle_id and profile_id = v_profile.id
      and status <> 'left'
  ) then
    raise exception 'Δεν συμμετέχεις σε αυτό το παιχνίδι'
      using hint = 'not_a_player';
  end if;

  -- Idempotent while a live rematch exists.
  select * into v_new
  from public.lingo_battles
  where rematch_of_battle_id = p_battle_id
    and status in ('waiting', 'countdown', 'playing')
  order by created_at desc
  limit 1;
  if found then
    if not exists (
      select 1 from public.lingo_players
      where battle_id = v_new.id and profile_id = v_profile.id
        and status <> 'left'
    ) then
      perform public.assert_not_in_active_lingo_battle(v_profile.id, v_new.id);
      select min(candidate) into v_slot
      from generate_series(1, 4) as candidate
      where not exists (
        select 1 from public.lingo_players
        where battle_id = v_new.id and slot = candidate
      );
      if v_slot is not null then
        insert into public.lingo_players (battle_id, family_id, profile_id, slot)
        values (v_new.id, v_profile.family_id, v_profile.id, v_slot)
        on conflict (battle_id, profile_id) do update
          set status = 'joined', ready = false, slot = excluded.slot;
      end if;
    end if;
    return public.lingo_battle_state_json(v_new.id, v_profile.id);
  end if;

  perform public.assert_not_in_active_lingo_battle(v_profile.id, p_battle_id);

  insert into public.lingo_battles (
    family_id, host_profile_id, code, difficulty, word_length,
    max_attempts, variant, hard_mode, time_limit_seconds,
    rematch_of_battle_id
  )
  values (
    v_battle.family_id,
    v_profile.id,
    public.generate_battle_code(),
    v_battle.difficulty,
    v_battle.word_length,
    v_battle.max_attempts,
    v_battle.variant,
    v_battle.hard_mode,
    v_battle.time_limit_seconds,
    p_battle_id
  )
  returning * into v_new;

  -- Pre-join previous participants who are not in another battle.
  for v_participant in
    select p.profile_id
    from public.lingo_players p
    where p.battle_id = p_battle_id and p.status <> 'left'
    order by (p.profile_id = v_profile.id) desc, p.slot
  loop
    begin
      perform public.assert_not_in_active_lingo_battle(
        v_participant.profile_id, p_battle_id
      );
    exception when others then
      continue;
    end;
    v_slot := v_slot + 1;
    if v_slot > 4 then
      exit;
    end if;
    insert into public.lingo_players (
      battle_id, family_id, profile_id, slot, is_host
    )
    values (
      v_new.id, v_battle.family_id, v_participant.profile_id, v_slot,
      v_participant.profile_id = v_profile.id
    );
  end loop;

  return public.lingo_battle_state_json(v_new.id, v_profile.id);
end;
$$;

revoke all on function public.lingo_variant_time_limit(text)
  from public, anon, authenticated;
revoke all on function public.lingo_hard_mode_violation(uuid, uuid, text)
  from public, anon, authenticated;

grant execute on function public.create_lingo_battle(text, text, boolean)
  to authenticated;
