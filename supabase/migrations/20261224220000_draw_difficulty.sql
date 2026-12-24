-- Draw difficulty levels + Ποιος/Τι/Πού order (2026-12-24).
--
-- Battles carry a difficulty ('easy' default, so existing battles and
-- old clients keep working). Round creation picks the secret combo and
-- the 3 distractors per category ONLY from that difficulty's card pool.
-- Pool id lists mirror src/draw/cards.ts (difficulty tags); card ids
-- were never renumbered, new easy cards were appended with fresh ids.
-- Anti-leak model unchanged: combo/seed stay server-side, guessers
-- only receive the 4 options per category.

alter table public.draw_battles
  add column if not exists difficulty text not null default 'easy'
    check (difficulty in ('easy', 'medium', 'hard'));

-- Card id pools per category + difficulty; MUST mirror cards.ts.
create or replace function public.draw_pool_ids(
  p_category text,
  p_difficulty text
)
returns integer[]
language sql
immutable
set search_path = ''
as $$
  select case
    when p_category = 'who' and p_difficulty = 'easy' then array[1,2,3,4,5,6,7,8,10,13,14,18,19,20,34,36,46,47,49,50,51,52,53,54,55,56,57,58]
    when p_category = 'who' and p_difficulty = 'medium' then array[9,11,12,15,16,17,21,22,23,26,27,28,30,31,32,33,39,42,44,48]
    when p_category = 'who' and p_difficulty = 'hard' then array[24,25,29,35,37,38,40,41,43,45,59,60,61,62]
    when p_category = 'what' and p_difficulty = 'easy' then array[2,3,4,6,8,9,11,12,17,19,20,47,49,50,51,52,53,54]
    when p_category = 'what' and p_difficulty = 'medium' then array[1,5,7,10,13,14,15,16,18,21,22,23,24,26,27,28,29,30,33,34,35,42,48]
    when p_category = 'what' and p_difficulty = 'hard' then array[25,31,32,36,37,38,39,40,41,43,44,45,46,55]
    when p_category = 'where' and p_difficulty = 'easy' then array[1,2,6,11,12,14,15,16,23,26,33,35,36,37,38,39,40,41,42]
    when p_category = 'where' and p_difficulty = 'medium' then array[3,7,9,10,13,17,18,20,21,22,24,25,27,28,29,34]
    when p_category = 'where' and p_difficulty = 'hard' then array[4,5,8,19,30,31,32,43,44,45,46,47]
    else array[]::integer[]
  end
$$;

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
  v_difficulty text;
  v_pool integer[];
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
  select db.family_id, db.difficulty into v_family_id, v_difficulty
  from public.draw_battles db
  where db.id = p_battle_id;

  foreach v_category in array array['who', 'what', 'where'] loop
    v_pool := public.draw_pool_ids(v_category, v_difficulty);
    v_count := cardinality(v_pool);
    v_answer := v_pool[public.draw_pick_index(
      v_seed, v_category || ':answer', v_count)];
    v_picks := array[v_answer];
    v_try := 0;
    while cardinality(v_picks) < 4 loop
      v_try := v_try + 1;
      declare
        v_candidate integer := v_pool[public.draw_pick_index(
          v_seed, v_category || ':distractor:' || v_try::text, v_count)];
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

-- Replace the no-arg create with a difficulty-aware one (default keeps
-- old clients working through PostgREST named/default arguments).
drop function if exists public.create_draw_battle();

create or replace function public.create_draw_battle(
  p_difficulty text default 'easy'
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
  v_attempt integer;
  v_constraint text;
begin
  if p_difficulty is null
     or p_difficulty not in ('easy', 'medium', 'hard') then
    raise exception using
      message = 'Μη έγκυρη δυσκολία.',
      errcode = '22023', hint = 'invalid_difficulty';
  end if;
  perform public.expire_stale_draw_battles_for_profile(v_profile.id);
  perform public.expire_stale_spot_battles_for_profile(v_profile.id);
  perform public.expire_stale_battles_for_profile(v_profile.id);
  perform public.assert_not_in_active_draw_battle(v_profile.id);

  for v_attempt in 1 .. 10 loop
    begin
      insert into public.draw_battles (family_id, code, created_by, difficulty)
      values (
        v_profile.family_id,
        public.generate_battle_code(),
        v_profile.id,
        p_difficulty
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
        family_id, code, created_by, rematch_of, difficulty)
      values (
        v_old.family_id,
        public.generate_battle_code(),
        v_profile.id,
        v_old.id,
        v_old.difficulty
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

revoke execute on function
  public.draw_pool_ids(text, text),
  public.create_draw_round(uuid, integer, uuid, timestamptz),
  public.create_draw_battle(text),
  public.rematch_draw_battle(uuid)
from public, anon, authenticated;

grant execute on function
  public.create_draw_battle(text),
  public.rematch_draw_battle(uuid)
to authenticated;
