-- RLS isolation tests for the family backend.
--
-- What this is: a plain-SQL assertion script (not pgTAP, not wired into
-- CI). It builds two synthetic families with profiles/progress/
-- score_events/battles, then impersonates individual profiles exactly
-- the way PostgREST does (set local role authenticated + the
-- request.jwt.claims GUC whose "sub" is the profile's auth_user_id,
-- which is what auth.uid() and therefore current_profile_id() /
-- current_family_id() / is_parent() read) and verifies that:
--   * a member of family A cannot see family B's profiles, progress,
--     score_events, battles, battle_players or family row (and the
--     reverse for a member of B), with positive controls proving the
--     impersonation actually worked;
--   * a child cannot call set_necklace_focus (parent_required), a
--     parent can for a child of their own family, and a parent cannot
--     for a child of another family (profile_not_found);
--   * updating another profile's progress (same family or other
--     family) affects 0 rows, while updating your own works;
--   * login_attempts, internal_secrets and families.family_code_hash
--     are permission-denied for authenticated;
--   * if the auth-hardening RPCs exist, authenticated cannot execute
--     auth_rate_limit_begin.
--
-- How to run: as the postgres role (table owner; service_role cannot
-- SET ROLE), send the WHOLE file as one script, e.g. paste it into
-- Supabase MCP execute_sql as a single query, or:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls_isolation.sql
-- Everything runs inside one transaction that ends with ROLLBACK, so
-- it leaves zero footprint and never touches real data (all ids,
-- emails and hashes below are synthetic). If an assertion fails it
-- raises an exception naming the check; the transaction is then
-- aborted and must be rolled back (the final ROLLBACK does that when
-- the runner continues after errors). Success prints the notice
-- 'RLS TESTS PASSED'.
--
-- Fixed synthetic ids used throughout:
--   family A fa000000-0000-4000-8000-00000000000a
--   family B fb000000-0000-4000-8000-00000000000b
--   profiles a1000000-...-0001 parent A, -0002 child A, -0003 sibling A
--            b1000000-...-0001 parent B, -0002 child B
--   auth users aa000000-...-0001/2/3 for A's profiles,
--              bb000000-...-0001/2 for B's profiles

begin;

-- ---------------------------------------------------------------------------
-- Setup (as postgres): auth users, families, profiles, game rows.
-- auth.users gets only the columns every GoTrue version requires; the
-- rest have defaults. No auth.identities rows are needed: RLS only
-- reads the JWT claims GUC, nobody actually signs in here. If a future
-- GoTrue adds a NOT NULL column without a default, this insert is the
-- one place to adjust.
-- ---------------------------------------------------------------------------

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password,
  email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
  created_at, updated_at
) values
  ('aa000000-0000-4000-8000-000000000001',
   '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'rls-test-parent-a@example.invalid', '', now(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb,
   now(), now()),
  ('aa000000-0000-4000-8000-000000000002',
   '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'rls-test-child-a@example.invalid', '', now(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb,
   now(), now()),
  ('aa000000-0000-4000-8000-000000000003',
   '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'rls-test-sibling-a@example.invalid', '', now(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb,
   now(), now()),
  ('bb000000-0000-4000-8000-000000000001',
   '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'rls-test-parent-b@example.invalid', '', now(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb,
   now(), now()),
  ('bb000000-0000-4000-8000-000000000002',
   '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'rls-test-child-b@example.invalid', '', now(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb,
   now(), now());

insert into public.families (id, family_code_hash) values
  ('fa000000-0000-4000-8000-00000000000a', repeat('a', 64)),
  ('fb000000-0000-4000-8000-00000000000b', repeat('b', 64));

insert into public.profiles (id, family_id, auth_user_id, role, display_name)
values
  ('a1000000-0000-4000-8000-000000000001',
   'fa000000-0000-4000-8000-00000000000a',
   'aa000000-0000-4000-8000-000000000001', 'parent', 'RLS Parent A'),
  ('a1000000-0000-4000-8000-000000000002',
   'fa000000-0000-4000-8000-00000000000a',
   'aa000000-0000-4000-8000-000000000002', 'child', 'RLS Child A'),
  ('a1000000-0000-4000-8000-000000000003',
   'fa000000-0000-4000-8000-00000000000a',
   'aa000000-0000-4000-8000-000000000003', 'child', 'RLS Sibling A'),
  ('b1000000-0000-4000-8000-000000000001',
   'fb000000-0000-4000-8000-00000000000b',
   'bb000000-0000-4000-8000-000000000001', 'parent', 'RLS Parent B'),
  ('b1000000-0000-4000-8000-000000000002',
   'fb000000-0000-4000-8000-00000000000b',
   'bb000000-0000-4000-8000-000000000002', 'child', 'RLS Child B');

insert into public.progress (profile_id, family_id, current_level) values
  ('a1000000-0000-4000-8000-000000000002',
   'fa000000-0000-4000-8000-00000000000a', 3),
  ('a1000000-0000-4000-8000-000000000003',
   'fa000000-0000-4000-8000-00000000000a', 4),
  ('b1000000-0000-4000-8000-000000000002',
   'fb000000-0000-4000-8000-00000000000b', 5);

insert into public.score_events
  (profile_id, family_id, level, score, elapsed_ms, moves, client_event_id)
values
  ('a1000000-0000-4000-8000-000000000002',
   'fa000000-0000-4000-8000-00000000000a', 1, 100, 1000, 10,
   'rls-test-event-a'),
  ('b1000000-0000-4000-8000-000000000002',
   'fb000000-0000-4000-8000-00000000000b', 1, 200, 2000, 20,
   'rls-test-event-b');

insert into public.battles (id, family_id, code, level, seed, created_by)
values
  ('ba000000-0000-4000-8000-00000000000a',
   'fa000000-0000-4000-8000-00000000000a', 'ABC234', 1, 42,
   'a1000000-0000-4000-8000-000000000001'),
  ('bb000000-0000-4000-8000-00000000000b',
   'fb000000-0000-4000-8000-00000000000b', 'XYZ789', 1, 43,
   'b1000000-0000-4000-8000-000000000001');

insert into public.battle_players (battle_id, profile_id, family_id, slot, is_host)
values
  ('ba000000-0000-4000-8000-00000000000a',
   'a1000000-0000-4000-8000-000000000001',
   'fa000000-0000-4000-8000-00000000000a', 1, true),
  ('bb000000-0000-4000-8000-00000000000b',
   'b1000000-0000-4000-8000-000000000001',
   'fb000000-0000-4000-8000-00000000000b', 1, true);

-- ---------------------------------------------------------------------------
-- As child A: family B is invisible, own family is visible, writes are
-- own-profile only, internal tables are denied.
-- ---------------------------------------------------------------------------

select set_config(
  'request.jwt.claims',
  jsonb_build_object(
    'sub', 'aa000000-0000-4000-8000-000000000002',
    'role', 'authenticated',
    'aud', 'authenticated'
  )::text,
  true
);
-- Older auth.uid() implementations read the per-claim GUC instead.
select set_config(
  'request.jwt.claim.sub', 'aa000000-0000-4000-8000-000000000002', true);
set local role authenticated;

do $$
declare
  v_count integer;
  v_hint text;
  v_state text;
  v_raised boolean;
begin
  -- Positive controls: impersonation resolves to child A / family A.
  if public.current_profile_id()
       is distinct from 'a1000000-0000-4000-8000-000000000002'::uuid then
    raise exception 'FAIL child A: current_profile_id() is %, expected child A profile',
      public.current_profile_id();
  end if;
  if public.current_family_id()
       is distinct from 'fa000000-0000-4000-8000-00000000000a'::uuid then
    raise exception 'FAIL child A: current_family_id() is %, expected family A',
      public.current_family_id();
  end if;
  if public.is_parent() then
    raise exception 'FAIL child A: is_parent() is true for a child profile';
  end if;

  select count(*) into v_count from public.profiles;
  if v_count <> 3 then
    raise exception 'FAIL child A: sees % profiles, expected exactly family A''s 3',
      v_count;
  end if;
  select count(*) into v_count from public.profiles
   where family_id = 'fb000000-0000-4000-8000-00000000000b';
  if v_count <> 0 then
    raise exception 'FAIL child A: sees % profiles of family B', v_count;
  end if;

  select count(*) into v_count from public.progress
   where family_id = 'fb000000-0000-4000-8000-00000000000b';
  if v_count <> 0 then
    raise exception 'FAIL child A: sees % progress rows of family B', v_count;
  end if;
  select count(*) into v_count from public.progress
   where profile_id = 'a1000000-0000-4000-8000-000000000002';
  if v_count <> 1 then
    raise exception 'FAIL child A: cannot see own progress row';
  end if;

  select count(*) into v_count from public.score_events
   where family_id = 'fb000000-0000-4000-8000-00000000000b';
  if v_count <> 0 then
    raise exception 'FAIL child A: sees % score_events of family B', v_count;
  end if;

  select count(*) into v_count from public.battles
   where family_id = 'fb000000-0000-4000-8000-00000000000b';
  if v_count <> 0 then
    raise exception 'FAIL child A: sees % battles of family B', v_count;
  end if;
  select count(*) into v_count from public.battle_players
   where family_id = 'fb000000-0000-4000-8000-00000000000b';
  if v_count <> 0 then
    raise exception 'FAIL child A: sees % battle_players of family B', v_count;
  end if;

  select count(*) into v_count from public.families
   where id = 'fb000000-0000-4000-8000-00000000000b';
  if v_count <> 0 then
    raise exception 'FAIL child A: sees family B row';
  end if;

  -- Child must not set necklace focus (not even their own).
  v_raised := false;
  begin
    perform public.set_necklace_focus(
      'a1000000-0000-4000-8000-000000000002', 'logic');
  exception when others then
    v_raised := true;
    get stacked diagnostics v_hint = pg_exception_hint,
                            v_state = returned_sqlstate;
  end;
  if not v_raised then
    raise exception 'FAIL child A: set_necklace_focus succeeded for a child';
  end if;
  if v_hint <> 'parent_required' then
    raise exception 'FAIL child A: set_necklace_focus hint is %, expected parent_required (sqlstate %)',
      v_hint, v_state;
  end if;

  -- Updating a sibling's progress (same family) affects 0 rows.
  update public.progress set current_level = 99
   where profile_id = 'a1000000-0000-4000-8000-000000000003';
  get diagnostics v_count = row_count;
  if v_count <> 0 then
    raise exception 'FAIL child A: updated sibling progress (% rows)', v_count;
  end if;

  -- Updating another family's progress affects 0 rows.
  update public.progress set current_level = 99
   where profile_id = 'b1000000-0000-4000-8000-000000000002';
  get diagnostics v_count = row_count;
  if v_count <> 0 then
    raise exception 'FAIL child A: updated family B progress (% rows)', v_count;
  end if;

  -- Updating own progress works.
  update public.progress set current_level = 7
   where profile_id = 'a1000000-0000-4000-8000-000000000002';
  get diagnostics v_count = row_count;
  if v_count <> 1 then
    raise exception 'FAIL child A: own progress update affected % rows', v_count;
  end if;

  -- Internal tables: permission denied, not merely empty.
  v_raised := false;
  begin
    perform count(*) from public.login_attempts;
  exception when insufficient_privilege then
    v_raised := true;
  end;
  if not v_raised then
    raise exception 'FAIL child A: select on login_attempts was not permission-denied';
  end if;

  v_raised := false;
  begin
    perform count(*) from public.internal_secrets;
  exception when insufficient_privilege then
    v_raised := true;
  end;
  if not v_raised then
    raise exception 'FAIL child A: select on internal_secrets was not permission-denied';
  end if;

  -- The family-code hash column is not granted to clients.
  v_raised := false;
  begin
    perform family_code_hash from public.families limit 1;
  exception when insufficient_privilege then
    v_raised := true;
  end;
  if not v_raised then
    raise exception 'FAIL child A: select of families.family_code_hash was not permission-denied';
  end if;

  -- Auth-hardening RPCs (when the migration is applied) are
  -- service_role-only. Skipped silently before that migration.
  if exists (
    select 1 from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'auth_rate_limit_begin'
  ) then
    v_raised := false;
    begin
      perform public.auth_rate_limit_begin(
        'rls-test', 'rls-test', 'login', 10, 30, 900, false);
    exception when insufficient_privilege then
      v_raised := true;
    end;
    if not v_raised then
      raise exception 'FAIL child A: authenticated could execute auth_rate_limit_begin';
    end if;
  end if;
end
$$;

reset role;

-- ---------------------------------------------------------------------------
-- As parent A: can set own child's focus, cannot touch family B.
-- ---------------------------------------------------------------------------

select set_config(
  'request.jwt.claims',
  jsonb_build_object(
    'sub', 'aa000000-0000-4000-8000-000000000001',
    'role', 'authenticated',
    'aud', 'authenticated'
  )::text,
  true
);
select set_config(
  'request.jwt.claim.sub', 'aa000000-0000-4000-8000-000000000001', true);
set local role authenticated;

do $$
declare
  v_count integer;
  v_focus text;
  v_hint text;
  v_raised boolean;
begin
  if not public.is_parent() then
    raise exception 'FAIL parent A: is_parent() is false for a parent profile';
  end if;

  if not public.set_necklace_focus(
       'a1000000-0000-4000-8000-000000000002', 'multiplication') then
    raise exception 'FAIL parent A: set_necklace_focus returned false for own child';
  end if;
  select necklace ->> 'focus' into v_focus
    from public.progress
   where profile_id = 'a1000000-0000-4000-8000-000000000002';
  if v_focus is distinct from 'multiplication' then
    raise exception 'FAIL parent A: necklace focus is %, expected multiplication',
      v_focus;
  end if;

  -- A child of another family looks like "not found".
  v_raised := false;
  begin
    perform public.set_necklace_focus(
      'b1000000-0000-4000-8000-000000000002', 'logic');
  exception when others then
    v_raised := true;
    get stacked diagnostics v_hint = pg_exception_hint;
  end;
  if not v_raised then
    raise exception 'FAIL parent A: set_necklace_focus succeeded for family B child';
  end if;
  if v_hint <> 'profile_not_found' then
    raise exception 'FAIL parent A: cross-family set_necklace_focus hint is %, expected profile_not_found',
      v_hint;
  end if;

  select count(*) into v_count from public.profiles
   where family_id = 'fb000000-0000-4000-8000-00000000000b';
  if v_count <> 0 then
    raise exception 'FAIL parent A: sees % profiles of family B', v_count;
  end if;
  select count(*) into v_count from public.progress
   where family_id = 'fb000000-0000-4000-8000-00000000000b';
  if v_count <> 0 then
    raise exception 'FAIL parent A: sees % progress rows of family B', v_count;
  end if;
end
$$;

reset role;

-- ---------------------------------------------------------------------------
-- As child B: symmetric check that family A is invisible.
-- ---------------------------------------------------------------------------

select set_config(
  'request.jwt.claims',
  jsonb_build_object(
    'sub', 'bb000000-0000-4000-8000-000000000002',
    'role', 'authenticated',
    'aud', 'authenticated'
  )::text,
  true
);
select set_config(
  'request.jwt.claim.sub', 'bb000000-0000-4000-8000-000000000002', true);
set local role authenticated;

do $$
declare
  v_count integer;
begin
  if public.current_family_id()
       is distinct from 'fb000000-0000-4000-8000-00000000000b'::uuid then
    raise exception 'FAIL child B: current_family_id() is %, expected family B',
      public.current_family_id();
  end if;

  select count(*) into v_count from public.profiles;
  if v_count <> 2 then
    raise exception 'FAIL child B: sees % profiles, expected exactly family B''s 2',
      v_count;
  end if;
  select count(*) into v_count from public.progress
   where family_id = 'fa000000-0000-4000-8000-00000000000a';
  if v_count <> 0 then
    raise exception 'FAIL child B: sees % progress rows of family A', v_count;
  end if;
  select count(*) into v_count from public.score_events
   where family_id = 'fa000000-0000-4000-8000-00000000000a';
  if v_count <> 0 then
    raise exception 'FAIL child B: sees % score_events of family A', v_count;
  end if;
  select count(*) into v_count from public.battles
   where family_id = 'fa000000-0000-4000-8000-00000000000a';
  if v_count <> 0 then
    raise exception 'FAIL child B: sees % battles of family A', v_count;
  end if;
end
$$;

reset role;

do $$
begin
  raise notice 'RLS TESTS PASSED';
end
$$;

-- Zero footprint: everything above, including the synthetic auth
-- users, is discarded.
rollback;
