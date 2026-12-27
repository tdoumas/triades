-- «Βρες τη Διαφορά» difficulty levels: 🟢 kids 5, 🟡 family 8,
-- 🔴 hard 12 differences per round, chosen by the battle host at
-- creation and kept on rematch. Old clients calling create_spot_battle()
-- with no arguments get the default 5 (kids), exactly as before.
-- Scene generation is client-side from the shared seed + this count, so
-- every player renders the identical scene; the server only arbitrates
-- claims, now bounded by the battle's own difference_count.

alter table public.spot_battles
  add column if not exists difference_count smallint not null default 5
  check (difference_count in (5, 8, 12));

alter table public.spot_claims
  drop constraint if exists spot_claims_difference_index_check;
alter table public.spot_claims
  add constraint spot_claims_difference_index_check
  check (difference_index between 0 and 11);

-- Replace the no-arg creator with a defaulted parameter. Dropping first
-- avoids an ambiguous overload for no-arg calls from old clients.
drop function if exists public.create_spot_battle();

create function public.create_spot_battle(p_difference_count integer default 5)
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
  if p_difference_count is null or p_difference_count not in (5, 8, 12) then
    raise exception using
      message = 'Μη έγκυρη δυσκολία.',
      errcode = '22023', hint = 'invalid_difficulty';
  end if;

  perform public.expire_stale_spot_battles_for_profile(v_profile.id);
  perform public.expire_stale_battles_for_profile(v_profile.id);
  perform public.assert_not_in_active_spot_battle(v_profile.id);

  for v_attempt in 1 .. 10 loop
    begin
      insert into public.spot_battles (family_id, code, seeds, created_by, difference_count)
      values (
        v_profile.family_id,
        public.generate_battle_code(),
        array[
          public.generate_battle_seed(),
          public.generate_battle_seed(),
          public.generate_battle_seed()
        ],
        v_profile.id,
        p_difference_count::smallint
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
     or p_difference_index < 0 or p_difference_index > 11 then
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

  -- The index must exist in this battle's difficulty (5/8/12).
  if p_difference_index >= v_battle.difference_count then
    raise exception using
      message = 'Μη έγκυρη διαφορά.',
      errcode = '22023', hint = 'invalid_claim';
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

    if v_round_claims >= v_battle.difference_count then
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
        family_id, code, seeds, created_by, rematch_of, difference_count)
      values (
        v_old.family_id,
        public.generate_battle_code(),
        array[
          public.generate_battle_seed(),
          public.generate_battle_seed(),
          public.generate_battle_seed()
        ],
        v_profile.id,
        v_old.id,
        v_old.difference_count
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

revoke execute on function public.create_spot_battle(integer)
  from public, anon, authenticated;
grant execute on function public.create_spot_battle(integer)
  to authenticated;
