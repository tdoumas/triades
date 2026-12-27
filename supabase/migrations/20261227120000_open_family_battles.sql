-- Open family battles discovery («⚔️ Διαθέσιμες μάχες»).
--
-- Until now joining a battle required the 6-character code (or invite
-- link). get_open_family_battles() lists the caller's family battles
-- that are still in the lobby (waiting — plus 'ready' for Τριάδες),
-- not full, not expired and created within the last 2 hours, across
-- all seven games, so family members can join with one tap. The code
-- is still returned (the client joins through the existing per-game
-- join-by-code flow) and code/link entry remains as fallback.
--
-- No secrets are exposed: no seeds, quiz questions, lingo word, draw
-- combo or blocks seed — only game, code, host name/avatar, joined
-- player count and public settings (level/difficulty/detail).
-- is_mine marks battles the caller already joined (the UI shows a
-- resume action instead of join for those).
--
-- Security mirrors the other RPCs: security definer, own family check
-- via require_current_profile(), execute granted to authenticated only.

create or replace function public.get_open_family_battles()
returns table (
  game text,
  battle_id uuid,
  code text,
  host_profile_id uuid,
  host_name text,
  host_avatar text,
  players_joined integer,
  max_players integer,
  difficulty text,
  level integer,
  detail text,
  is_mine boolean,
  created_at timestamptz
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
  select *
  from (
    select
      'triades'::text as game,
      b.id as battle_id,
      b.code,
      b.created_by as host_profile_id,
      h.display_name as host_name,
      h.avatar as host_avatar,
      (select count(*)::integer from public.battle_players p
        where p.battle_id = b.id and p.status in ('joined', 'ready'))
        as players_joined,
      4 as max_players,
      null::text as difficulty,
      b.level,
      null::text as detail,
      exists (select 1 from public.battle_players p
        where p.battle_id = b.id and p.profile_id = v_profile.id
          and p.status in ('joined', 'ready')) as is_mine,
      b.created_at
    from public.battles b
    join public.profiles h on h.id = b.created_by
    where b.family_id = v_profile.family_id
      and b.status in ('waiting', 'ready')
      and b.expires_at > now()
      and b.created_at > now() - interval '2 hours'

    union all

    select
      'spot', b.id, b.code, b.created_by, h.display_name, h.avatar,
      (select count(*)::integer from public.spot_players p
        where p.battle_id = b.id and p.status in ('joined', 'ready')),
      4,
      case b.difference_count
        when 5 then 'kids' when 8 then 'family' else 'hard' end,
      null,
      b.difference_count::text || ' διαφορές',
      exists (select 1 from public.spot_players p
        where p.battle_id = b.id and p.profile_id = v_profile.id
          and p.status in ('joined', 'ready')),
      b.created_at
    from public.spot_battles b
    join public.profiles h on h.id = b.created_by
    where b.family_id = v_profile.family_id
      and b.status = 'waiting'
      and b.expires_at > now()
      and b.created_at > now() - interval '2 hours'

    union all

    select
      'draw', b.id, b.code, b.created_by, h.display_name, h.avatar,
      (select count(*)::integer from public.draw_players p
        where p.battle_id = b.id and p.status in ('joined', 'ready')),
      4,
      b.difficulty,
      null,
      null,
      exists (select 1 from public.draw_players p
        where p.battle_id = b.id and p.profile_id = v_profile.id
          and p.status in ('joined', 'ready')),
      b.created_at
    from public.draw_battles b
    join public.profiles h on h.id = b.created_by
    where b.family_id = v_profile.family_id
      and b.status = 'waiting'
      and b.expires_at > now()
      and b.created_at > now() - interval '2 hours'

    union all

    select
      'arrows', b.id, b.code, b.created_by, h.display_name, h.avatar,
      (select count(*)::integer from public.arrows_players p
        where p.battle_id = b.id and p.status in ('joined', 'ready')),
      4,
      null,
      b.level::integer,
      null,
      exists (select 1 from public.arrows_players p
        where p.battle_id = b.id and p.profile_id = v_profile.id
          and p.status in ('joined', 'ready')),
      b.created_at
    from public.arrows_battles b
    join public.profiles h on h.id = b.created_by
    where b.family_id = v_profile.family_id
      and b.status = 'waiting'
      and b.expires_at > now()
      and b.created_at > now() - interval '2 hours'

    union all

    select
      'quiz', b.id, b.code, b.created_by, h.display_name, h.avatar,
      (select count(*)::integer from public.quiz_players p
        where p.battle_id = b.id and p.status in ('joined', 'ready')),
      4,
      b.difficulty,
      null,
      b.category,
      exists (select 1 from public.quiz_players p
        where p.battle_id = b.id and p.profile_id = v_profile.id
          and p.status in ('joined', 'ready')),
      b.created_at
    from public.quiz_battles b
    join public.profiles h on h.id = b.created_by
    where b.family_id = v_profile.family_id
      and b.status = 'waiting'
      and b.expires_at > now()
      and b.created_at > now() - interval '2 hours'

    union all

    select
      'lingo', b.id, b.code, b.host_profile_id, h.display_name, h.avatar,
      (select count(*)::integer from public.lingo_players p
        where p.battle_id = b.id and p.status in ('joined', 'ready')),
      4,
      b.difficulty,
      null,
      b.variant,
      exists (select 1 from public.lingo_players p
        where p.battle_id = b.id and p.profile_id = v_profile.id
          and p.status in ('joined', 'ready')),
      b.created_at
    from public.lingo_battles b
    join public.profiles h on h.id = b.host_profile_id
    where b.family_id = v_profile.family_id
      and b.status = 'waiting'
      and b.expires_at > now()
      and b.created_at > now() - interval '2 hours'

    union all

    select
      'blocks', b.id, b.code, b.created_by, h.display_name, h.avatar,
      (select count(*)::integer from public.blocks_players p
        where p.battle_id = b.id and p.status in ('joined', 'ready')),
      4,
      b.difficulty,
      null,
      null,
      exists (select 1 from public.blocks_players p
        where p.battle_id = b.id and p.profile_id = v_profile.id
          and p.status in ('joined', 'ready')),
      b.created_at
    from public.blocks_battles b
    join public.profiles h on h.id = b.created_by
    where b.family_id = v_profile.family_id
      and b.status = 'waiting'
      and b.expires_at > now()
      and b.created_at > now() - interval '2 hours'
  ) open_battles
  where open_battles.players_joined < open_battles.max_players
  order by open_battles.created_at desc
  limit 20;
end;
$$;

revoke execute on function public.get_open_family_battles()
  from public, anon, authenticated;

grant execute on function public.get_open_family_battles()
  to authenticated;
