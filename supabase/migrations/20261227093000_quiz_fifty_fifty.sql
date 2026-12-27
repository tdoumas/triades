-- «Κουίζ» battle 50:50 lifeline.
--
-- TV-stage redesign: solo gets four lifelines client-side; in battle
-- only 50:50 is offered, arbitrated here so the correct answer never
-- leaks. use_quiz_fifty_fifty picks two wrong display indices for the
-- caller only and stores them in quiz_lifelines (no client select;
-- the caller reads their own removals back through the state payload).
-- Uses per battle: kids difficulty 2, otherwise 1. Audience / phone /
-- swap stay solo-only (they would leak or desync the shared question).

create table if not exists public.quiz_lifelines (
  battle_id uuid not null references public.quiz_battles (id) on delete cascade,
  profile_id uuid not null references public.profiles (id) on delete cascade,
  family_id uuid not null references public.families (id) on delete cascade,
  question_no smallint not null check (question_no between 1 and 10),
  -- Two wrong display indices removed for this player on this question.
  removed jsonb not null,
  created_at timestamptz not null default now(),
  primary key (battle_id, profile_id, question_no)
);

alter table public.quiz_lifelines enable row level security;
-- No client policies: removals reveal which answers are wrong, so only
-- the owning player may see them, via quiz_battle_state_json.

revoke all on table public.quiz_lifelines from public, anon, authenticated;
grant all on table public.quiz_lifelines to service_role;

-- State payload gains my_removed / fifty_fifty_left (caller-scoped).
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
        -- Caller's own 50:50 removals for this question (never the
        -- correct index; only which wrong answers were removed).
        'my_removed', coalesce((
          select ql.removed
          from public.quiz_lifelines ql
          where ql.battle_id = p_battle_id
            and ql.profile_id = p_caller_profile_id
            and ql.question_no = v_question.question_no
        ), '[]'::jsonb),
        'fifty_fifty_left', greatest(0,
          (case when v_battle.difficulty = 'kids' then 2 else 1 end)
          - (
            select count(*)
            from public.quiz_lifelines ql
            where ql.battle_id = p_battle_id
              and ql.profile_id = p_caller_profile_id
          )),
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

-- Spend one 50:50 on the current question. Idempotent per question:
-- calling again returns the same removals without spending another use.
create or replace function public.use_quiz_fifty_fifty(
  p_battle_id uuid,
  p_question_no integer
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
  v_allowed integer;
  v_used integer;
  v_wrong integer[];
  v_removed integer[];
begin
  if p_question_no is null or p_question_no < 1 or p_question_no > 10 then
    raise exception using
      message = 'Μη έγκυρη ερώτηση.',
      errcode = '22023', hint = 'invalid_question';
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
  if now() < v_question.starts_at or now() > v_question.ends_at then
    raise exception using
      message = 'Η ερώτηση δεν παίζεται τώρα.',
      errcode = 'P0001', hint = 'question_not_playing';
  end if;
  if exists (
    select 1 from public.quiz_answers qa
    where qa.battle_id = v_battle.id
      and qa.question_no = v_question.question_no
      and qa.profile_id = v_profile.id
  ) then
    raise exception using
      message = 'Έχεις ήδη απαντήσει!',
      errcode = 'P0001', hint = 'already_answered';
  end if;

  -- Already spent on this question: return the same state (idempotent).
  if exists (
    select 1 from public.quiz_lifelines ql
    where ql.battle_id = v_battle.id
      and ql.profile_id = v_profile.id
      and ql.question_no = v_question.question_no
  ) then
    return public.quiz_battle_state_json(v_battle.id, v_profile.id);
  end if;

  v_allowed := case when v_battle.difficulty = 'kids' then 2 else 1 end;
  select count(*) into v_used
  from public.quiz_lifelines ql
  where ql.battle_id = v_battle.id
    and ql.profile_id = v_profile.id;
  if v_used >= v_allowed then
    raise exception using
      message = 'Τελείωσε η βοήθεια 50:50!',
      errcode = 'P0001', hint = 'lifeline_used';
  end if;

  -- Two of the three wrong display indices, at random. The correct
  -- index itself is never returned.
  select array_agg(i order by random()) into v_wrong
  from generate_series(0, 3) as i
  where i <> v_question.correct_display_index;
  v_removed := array[v_wrong[1], v_wrong[2]];
  select array_agg(i order by i) into v_removed from unnest(v_removed) as i;

  insert into public.quiz_lifelines (
    battle_id, profile_id, family_id, question_no, removed)
  values (
    v_battle.id, v_profile.id, v_battle.family_id,
    v_question.question_no, to_jsonb(v_removed))
  on conflict (battle_id, profile_id, question_no) do nothing;

  return public.quiz_battle_state_json(v_battle.id, v_profile.id);
end;
$$;

revoke execute on function public.use_quiz_fifty_fifty(uuid, integer)
  from public, anon, authenticated;
grant execute on function public.use_quiz_fifty_fifty(uuid, integer)
  to authenticated;
