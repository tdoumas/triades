-- «Το Κολιέ της Νεράιδας»: solo maths-and-logic practice game.
--
-- Ninth game, deliberately solo-only: no battle tables, no game_scores
-- entry, no leaderboard. The whole game state (half-finished necklace,
-- completed collection, per-category adaptive levels and parent stats,
-- parent-chosen mission focus) lives in one jsonb column on the existing
-- progress row, so it inherits local storage, the offline sync queue and
-- cross-device progress merging. Older clients never send the column, so
-- their upserts leave it untouched; the column defaults to an empty
-- object, which clients normalize to a fresh state.
--
-- Progress rows are family-readable but own-profile updatable, so a
-- parent setting the focus on a child profile goes through the
-- security-definer RPC below. It touches only the focus fields of the
-- necklace state and only for a child profile in the caller's family.

alter table public.progress
  add column if not exists necklace jsonb not null default '{}'::jsonb
    check (jsonb_typeof(necklace) = 'object');

create or replace function public.set_necklace_focus(
  p_profile_id uuid,
  p_focus text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_family_id uuid := public.current_family_id();
  v_focus jsonb;
begin
  if v_family_id is null or not public.is_parent() then
    raise exception using
      message = 'Μόνο προφίλ γονέα μπορεί να αλλάξει την έμφαση.',
      errcode = '42501', hint = 'parent_required';
  end if;
  if p_focus not in ('mixed', 'addsub', 'multiplication', 'logic') then
    raise exception using
      message = 'Μη έγκυρη έμφαση.',
      errcode = '22023', hint = 'invalid_focus';
  end if;
  if not exists (
    select 1
    from public.profiles p
    where p.id = p_profile_id
      and p.family_id = v_family_id
      and p.role = 'child'
  ) then
    raise exception using
      message = 'Δεν βρέθηκε το προφίλ παιδιού.',
      errcode = '23503', hint = 'profile_not_found';
  end if;

  v_focus := jsonb_build_object(
    'focus', p_focus,
    'focusUpdatedAt',
      floor(extract(epoch from clock_timestamp()) * 1000)::bigint
  );

  insert into public.progress (profile_id, family_id, necklace)
  values (p_profile_id, v_family_id, v_focus)
  on conflict (profile_id) do update
    set necklace = coalesce(public.progress.necklace, '{}'::jsonb) || v_focus,
        updated_at = now();

  return true;
end;
$$;

revoke execute on function public.set_necklace_focus(uuid, text)
  from public, anon;
grant execute on function public.set_necklace_focus(uuid, text)
  to authenticated;
