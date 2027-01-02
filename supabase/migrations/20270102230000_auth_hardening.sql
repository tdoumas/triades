-- Auth hardening for the family-auth Edge Function (Phase B).
--
-- What this adds:
--   1. A reservation-based rate limiter. Previously the Edge Function did
--      "count failures, then (much later) insert the attempt", so N
--      concurrent requests could all pass the count check before any of
--      them recorded a failure. auth_rate_limit_begin() now counts AND
--      inserts a pending reservation row atomically, under advisory locks
--      keyed by the identifier hash and the IP hash, so concurrent
--      attempts for the same identifier/IP are serialised and the limit
--      is a hard cap on failures + in-flight attempts in the window.
--      auth_rate_limit_finish() settles the reservation as success or
--      failure once the credential check is done.
--   2. Opportunistic cleanup of login_attempts rows older than 7 days
--      (bounded to 500 rows per begin call) so the table cannot grow
--      without bound.
--   3. auth_revoke_user_sessions(), used after a PIN reset so existing
--      refresh tokens stop working instead of living on until expiry.
--
-- Backward compatibility (deploy order must not break login):
--   * The old Edge Function only inserts (identifier_hash, ip_hash,
--     action, success) and counts rows with success = false. The new
--     "status" column defaults to 'finished', so old inserts keep
--     working unchanged after this migration. A pending reservation is
--     stored with success = false, so the old counter also sees it as a
--     failure while it is in flight (conservative, in the safe
--     direction); a successful finish flips it to success = true.
--   * The new Edge Function falls back to the old count-then-insert path
--     if these RPCs are missing or error, so deploying the function
--     before this migration is also safe.
--
-- All three RPCs are security definer with an empty search_path and are
-- executable ONLY by service_role (the Edge Function). Clients
-- (anon/authenticated) get no execute grant, and login_attempts keeps
-- having no client grants or RLS policies.

-- ---------------------------------------------------------------------------
-- login_attempts: pending/finished status + cleanup index
-- ---------------------------------------------------------------------------

-- 'pending' = reservation inserted by auth_rate_limit_begin(), outcome
-- not known yet; 'finished' = settled by auth_rate_limit_finish(), or a
-- row written directly by the old Edge Function (hence the default).
-- A pending row that is never finished (function crash/timeout between
-- begin and finish) keeps success = false and therefore counts against
-- the limit until it ages out of the rate-limit window; that is
-- intentional anti-abuse behaviour and costs a legitimate user at most
-- one slot of the limit for the rest of the window.
alter table public.login_attempts
  add column if not exists status text not null default 'finished'
    check (status in ('pending', 'finished'));

-- Supports the opportunistic cleanup below (the identifier/IP indexes
-- from the backend migration already cover the counting queries).
create index if not exists login_attempts_created_at_idx
  on public.login_attempts (created_at);

-- ---------------------------------------------------------------------------
-- auth_rate_limit_begin: atomically check the limit and reserve a slot.
--
-- Returns jsonb:
--   { "allowed": true,  "attempt_id": <bigint>, "reason": "ok",
--     "scope": null }
--   { "allowed": false, "attempt_id": null, "reason": "rate_limited",
--     "scope": "identifier" | "ip" }
-- When rate limited, NO row is inserted (rejected attempts must not
-- extend their own lockout window).
--
-- Counting model, matching the previous Edge Function semantics:
--   * Identifier scope: rows with this identifier_hash in the window
--     whose success = false (failures + pending reservations). With
--     p_count_success = true (family creation, where every creation
--     counts, not only failures) all rows for the identifier count.
--   * IP scope: rows with this ip_hash in the window with
--     success = false, across all actions. Skipped when p_max_ip is
--     null or <= 0 (family creation uses its own per-IP identifier and
--     must not be throttled by unrelated login failures from that IP).
-- The attempt is allowed only while both counts are BELOW their maxima,
-- i.e. at most p_max_identifier / p_max_ip counted rows per window,
-- including the reservation this call inserts.
-- ---------------------------------------------------------------------------

create or replace function public.auth_rate_limit_begin(
  p_identifier_hash text,
  p_ip_hash text,
  p_action text,
  p_max_identifier integer,
  p_max_ip integer,
  p_window_seconds integer,
  p_count_success boolean default false
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_since timestamptz;
  v_identifier_count integer;
  v_ip_count integer;
  v_attempt_id bigint;
begin
  if p_identifier_hash is null or p_identifier_hash = ''
     or p_action is null or p_action = ''
     or p_max_identifier is null or p_max_identifier < 1
     or p_window_seconds is null
     or p_window_seconds < 60 or p_window_seconds > 86400 then
    raise exception using
      message = 'Μη έγκυρες παράμετροι περιορισμού προσπαθειών.',
      errcode = '22023', hint = 'invalid_rate_limit_params';
  end if;

  -- Opportunistic cleanup, bounded so it never turns a login into a
  -- long delete. Runs before the advisory locks so it does not extend
  -- the serialised section; rows this old are far outside any window,
  -- so deleting them cannot affect the counts below. Concurrent
  -- cleanups may pick overlapping rows; under READ COMMITTED the
  -- losers simply re-check and delete fewer rows.
  delete from public.login_attempts
  where id in (
    select la.id
    from public.login_attempts la
    where la.created_at < now() - interval '7 days'
    order by la.created_at
    limit 500
  );

  -- Serialise concurrent begins for the same identifier and the same
  -- IP. Locks are always taken in this fixed order (identifier first,
  -- then IP) and are namespaced, so two callers can never wait on each
  -- other in a cycle: whoever holds the IP lock already holds its
  -- identifier lock and will finish. Transaction-scoped, so they are
  -- released when this RPC's transaction commits. hashtextextended
  -- collisions only cause harmless extra serialisation.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('auth-rate-limit:identifier:' || p_identifier_hash, 0)
  );
  if p_ip_hash is not null and p_ip_hash <> ''
     and p_max_ip is not null and p_max_ip > 0 then
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('auth-rate-limit:ip:' || p_ip_hash, 0)
    );
  end if;

  v_since := now() - make_interval(secs => p_window_seconds);

  select count(*) into v_identifier_count
  from public.login_attempts la
  where la.identifier_hash = p_identifier_hash
    and la.created_at >= v_since
    and (p_count_success or la.success = false);

  if v_identifier_count >= p_max_identifier then
    return pg_catalog.jsonb_build_object(
      'allowed', false,
      'attempt_id', null,
      'reason', 'rate_limited',
      'scope', 'identifier'
    );
  end if;

  if p_ip_hash is not null and p_ip_hash <> ''
     and p_max_ip is not null and p_max_ip > 0 then
    select count(*) into v_ip_count
    from public.login_attempts la
    where la.ip_hash = p_ip_hash
      and la.created_at >= v_since
      and la.success = false;

    if v_ip_count >= p_max_ip then
      return pg_catalog.jsonb_build_object(
        'allowed', false,
        'attempt_id', null,
        'reason', 'rate_limited',
        'scope', 'ip'
      );
    end if;
  end if;

  -- Reserve the slot. success = false while pending, so both this
  -- function's counting and the old Edge Function's counter treat an
  -- in-flight attempt as a failure until finish() settles it.
  insert into public.login_attempts
    (identifier_hash, ip_hash, action, success, status)
  values
    (p_identifier_hash, p_ip_hash, p_action, false, 'pending')
  returning id into v_attempt_id;

  return pg_catalog.jsonb_build_object(
    'allowed', true,
    'attempt_id', v_attempt_id,
    'reason', 'ok',
    'scope', null
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- auth_rate_limit_finish: settle a reservation.
--
-- Only a still-pending row is updated, so calling finish twice (or
-- after the row was cleaned up) is a harmless no-op. Returns true when
-- a row was settled. Note the id is bigint: login_attempts.id is an
-- identity column, not a uuid.
-- ---------------------------------------------------------------------------

create or replace function public.auth_rate_limit_finish(
  p_attempt_id bigint,
  p_success boolean
)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_updated integer;
begin
  if p_attempt_id is null or p_success is null then
    raise exception using
      message = 'Μη έγκυρες παράμετροι ολοκλήρωσης προσπάθειας.',
      errcode = '22023', hint = 'invalid_rate_limit_finish_params';
  end if;

  update public.login_attempts la
  set success = p_success,
      status = 'finished'
  where la.id = p_attempt_id
    and la.status = 'pending';

  get diagnostics v_updated = row_count;
  return v_updated > 0;
end;
$$;

-- ---------------------------------------------------------------------------
-- auth_revoke_user_sessions: kill every refreshable session of a user.
--
-- Used by the Edge Function after a PIN reset: without this, a device
-- that signed in with the old PIN could keep refreshing its session
-- indefinitely even though the PIN changed.
--
-- Deletes the user's rows from auth.refresh_tokens and auth.sessions
-- and returns how many rows were deleted in total. Column types differ
-- in the auth schema: auth.sessions.user_id is uuid, while
-- auth.refresh_tokens.user_id is varchar holding the uuid as text,
-- hence the cast on the refresh_tokens side only.
--
-- Caveat: an already-issued access token is a self-contained JWT and
-- stays valid until it expires (short-lived, ~1 hour by default);
-- revocation stops it from being refreshed into a new session. There
-- is no way to recall a JWT before expiry without a denylist check on
-- every request, which this app does not do.
-- ---------------------------------------------------------------------------

create or replace function public.auth_revoke_user_sessions(
  p_auth_user_id uuid
)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_refresh_deleted integer;
  v_sessions_deleted integer;
begin
  if p_auth_user_id is null then
    raise exception using
      message = 'Λείπει ο χρήστης για ανάκληση συνδέσεων.',
      errcode = '22023', hint = 'invalid_auth_user_id';
  end if;

  -- Refresh tokens first: they may reference auth.sessions, and
  -- deleting sessions first could cascade-delete them before they are
  -- counted here.
  delete from auth.refresh_tokens rt
  where rt.user_id = p_auth_user_id::text;
  get diagnostics v_refresh_deleted = row_count;

  delete from auth.sessions s
  where s.user_id = p_auth_user_id;
  get diagnostics v_sessions_deleted = row_count;

  return v_refresh_deleted + v_sessions_deleted;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants: service_role only (the Edge Function). Explicitly revoke from
-- public/anon/authenticated in case default privileges granted execute.
-- ---------------------------------------------------------------------------

revoke execute on function
  public.auth_rate_limit_begin(text, text, text, integer, integer, integer, boolean),
  public.auth_rate_limit_finish(bigint, boolean),
  public.auth_revoke_user_sessions(uuid)
from public, anon, authenticated;

grant execute on function
  public.auth_rate_limit_begin(text, text, text, integer, integer, integer, boolean),
  public.auth_rate_limit_finish(bigint, boolean),
  public.auth_revoke_user_sessions(uuid)
to service_role;
