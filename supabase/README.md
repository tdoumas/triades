# Supabase backend

Backend for family profiles, cross-device progress, the family
leaderboard and 2-4 player battles with final ranking. The frontend talks to Postgres
through PostgREST/Realtime with the publishable key and a profile
session, and to the `family-auth` Edge Function for sign-in flows.
No secret keys belong in this repository or in the frontend.

## Layout

- `migrations/20261224170000_triades_backend.sql` — schema, RLS,
  battle/leaderboard/health RPCs, Realtime publication.
- `migrations/20261224183000_multiplayer_battles.sql` — 2-4 player
  battles: slots 1-4, `battle_players.rank`, ranking finalization,
  redefined join/ready/finish/fail/leave/rematch RPCs. Apply after the
  base migration; existing two-player battles keep working.
- `migrations/20261224191500_spot_difference.sql` — «Βρες τη Διαφορά»
  battles: `spot_battles`/`spot_players`/`spot_claims`, 3 rounds x 5
  differences, atomic first-tap claims, ranking by total claims. Apply
  after the multiplayer migration.
- `migrations/20261224210000_draw_game.sql` — «Σκίτσο-Μάντεψε»
  draw-and-guess battles: `draw_battles`/`draw_players`/`draw_rounds`/
  `draw_guesses`/`draw_strokes`, server-held secret Ποιος/Τι/Πού combo,
  everyone draws once. Apply after the spot migration.
- `migrations/20261224220000_draw_difficulty.sql` — draw difficulty
  levels: `draw_battles.difficulty` (default `'easy'`),
  `create_draw_battle(p_difficulty)`, `draw_pool_ids()` mirroring the
  difficulty pools in `src/draw/cards.ts`; rounds pick combo +
  distractors only from the battle's pool, rematch keeps difficulty.
- `migrations/20261224230000_arrows_game.sql` — «Βέλη» arrow-escape
  battles: `arrows_battles`/`arrows_players`, same seeded board,
  client-reported progress, finish-order ranking; mutual exclusion
  redefined across all four games. Apply after the draw migrations.
- `migrations/20261227110000_blocks_game.sql` — «🧱 Μπλοκάκια» block
  puzzle battles: `blocks_battles`/`blocks_players` plus
  `blocks_secrets` (server-secret seed, RLS on with no client policies
  or grants; revealed in RPC state only from countdown, fresh seed per
  countdown), host-chosen difficulty, same seeded piece sequence,
  score-descending ranking with shared ranks on ties; mutual exclusion
  redefined across all seven games. Apply after the Lingo migrations.
- `migrations/20261227113000_game_scores.sql` — per-game family
  leaderboard: `game_scores` (best score + plays/wins per
  profile/game/difficulty, family-read RLS) and
  `game_score_submissions` (idempotency ledger, no client access);
  `submit_game_score(...)` / `get_game_leaderboard(p_game)` RPCs.
  Existing Τριάδες solo totals and finished tile battles are migrated
  in; `get_family_leaderboard()` stays unused.
- `migrations/20261228210000_solitaire_game.sql` — «🃏 Πασιέντζα»
  Klondike battles: `solitaire_battles`/`solitaire_players` plus
  `solitaire_secrets` (server-secret seed, RLS on with no client
  policies or grants; revealed in RPC state only from countdown),
  host-chosen difficulty, same seeded deal, winner-first ranking
  (then foundation cards, then score; a win finalizes for everyone),
  mutual exclusion redefined across all eight games,
  `get_open_family_battles()` and `game_scores` extended with
  `'solitaire'`. Apply after the game-scores migration.
- `functions/family-auth/index.ts` — Edge Function, no external
  imports (REST + WebCrypto only).
- `config.toml` — sets `verify_jwt = false` for `family-auth`.

## Deployment notes

- Apply the migration to a fresh project. It seeds a random internal
  pepper (`internal_secrets`, service-role only) and is safe to re-run:
  the pepper and existing data are preserved.
- Deploy `family-auth` with **JWT verification disabled**
  (`verify_jwt = false`): `create_family`, `list_profiles` and `login`
  run before a session exists. The function does its own checks;
  parent-only actions validate the Bearer token and the profile role.
- The function reads `SUPABASE_URL` and either the new
  `SUPABASE_PUBLISHABLE_KEYS` / `SUPABASE_SECRET_KEYS` dictionaries or
  the legacy `SUPABASE_ANON_KEY` / `SUPABASE_SERVICE_ROLE_KEY` from the
  platform environment. Publishable/secret keys are sent only in the
  `apikey` header; legacy JWT keys also go in `Authorization`.
- No `progress` row is created at profile creation. The client creates
  it on first sign-in, so it can tell a brand-new profile (upload local
  guest progress/settings) from one with existing cloud progress.
- Keep-alive: call the `health_check` RPC with the publishable key
  (for example from a scheduled job). It performs a real database
  write, throttled to at most one update per hour, and returns
  `{ ok, checked_at, check_count, throttled }`.

## Auth model

- A family has a human-readable code `XXXX-XXXX-XXXX` (unambiguous
  alphabet, no `0/1/I/L/O`). Only an HMAC hash is stored; the plain
  code is returned once at creation/regeneration. Input is normalized
  (uppercase, spaces/hyphens removed).
- Each profile has a synthetic auth user
  `<profile-uuid>@triades.example.com`. Its password is derived via
  HMAC-SHA256 from the pepper, family id, profile id and PIN
  (parent PIN: 6 digits, child PIN: 4 digits). PINs are never stored.
- Avatars are restricted to a fixed emoji allowlist (enforced in both
  the Edge Function and a database check constraint):
  🙂 😀 🦊 🐼 🦁 🐸 🦉 🐢 🚀 ⭐ 🌈 ⚽ 🎨 🎵 🍀 🔥
- `list_profiles`/`login`/`create_family` are rate-limited via hashed
  identifiers in `login_attempts`. Login failures return one generic
  error so profile existence is not revealed beyond family-code
  possession.

### Edge Function contract

`POST /functions/v1/family-auth` with JSON `{ action, ... }`.
Responses: `{ ok: true, data }` or
`{ ok: false, error: { code, message } }` (Greek messages).
CORS allows `https://tdoumas.github.io` and
`http://localhost` / `http://127.0.0.1` on any port.

| action | auth | request | data |
| --- | --- | --- | --- |
| `create_family` | — | `display_name`, `avatar?`, `pin` (6) | `family_code`, `family{id}`, `profile`, `session` |
| `list_profiles` | — | `family_code` | `family{id}`, `profiles[]` |
| `login` | — | `family_code`, `profile_id`, `pin` | `family{id}`, `profile`, `session` |
| `create_profile` | parent | `display_name`, `avatar?`, `pin`, `role?` (`child` default, `parent` allowed) | `profile` |
| `reset_pin` | parent | `profile_id`, `pin` (length by target role) | `profile_id`, `reset` |
| `regenerate_family_code` | parent | — | `family{id}`, `family_code` |

`profile` is `{ id, family_id, role, display_name, avatar, created_at,
updated_at }`. `session` is `{ access_token, refresh_token, expires_in,
expires_at, token_type }`, ready for `supabase.auth.setSession(...)`.
Display names are 1–24 characters. A family may have up to 12 profiles.
Resetting a PIN or regenerating the family code does not revoke
already-issued sessions.

## Tables and client access (RLS)

Reads are restricted to the caller's family. `families` exposes only
`id, created_at, updated_at` to clients (select explicit columns, not
`*`); `family_code_hash` is never client-readable. Internal tables
(`internal_secrets`, `login_attempts`, `health_check`) have no client
grants or policies.

- `profiles(id, family_id, auth_user_id, role, display_name, avatar,
  created_at, updated_at)` — family read; own `display_name`/`avatar`
  update only (column grant + guard trigger locking
  role/family/auth link).
- `progress(profile_id, family_id, current_level, unlocked_level,
  best_scores, best_times_ms, theme, sound, vibration, version,
  created_at, updated_at)` — family read; own insert/update.
  `best_scores`/`best_times_ms` are JSON objects keyed by level as
  text. `theme` is `classic`/`wizard`/`forest`. `version` and
  `updated_at` are maintained by trigger; `family_id` may be omitted
  on insert (derived from the profile).
- `score_events(id, profile_id, family_id, level, score, elapsed_ms,
  moves, client_event_id, created_at)` — family read; own insert;
  `(profile_id, client_event_id)` is unique for idempotent retries.
- `battles(id, family_id, code, level, seed, status, created_by,
  starts_at, finished_at, winner_profile_id, rematch_of, created_at,
  updated_at, expires_at)` — family read only; writes via RPC.
  `seed` is a non-negative 31-bit integer, usable directly as a
  JavaScript number. `code` is unique among active battles.
- `battle_players(battle_id, profile_id, family_id, slot, is_host,
  ready, status, tiles_cleared, tiles_remaining, score, moves,
  elapsed_ms, finished_at, rank, created_at, updated_at)` — family
  read only; writes via RPC. `slot` is 1-4; `rank` is the final place
  (finishers are ranked on finishing, the rest at finalization).

Realtime publishes `profiles`, `progress`, `score_events`, `battles`,
`battle_players`, `spot_battles`, `spot_players`, `spot_claims`,
`draw_battles`, `draw_players`, `arrows_battles`, `arrows_players`,
`quiz_battles`, `quiz_players`
(RLS applies to subscribers).

## RPCs (authenticated unless noted)

All battle RPCs return `{ battle: {...}, players: [{...}, ...] }`
(players ordered by slot). Errors have a Greek message and a stable
hint code (for example `battle_not_found`, `already_in_battle`,
`battle_full`, `battle_not_started`).

- `create_battle(p_level)` — level 1–30 for any profile; server picks
  code and seed; caller is host (slot 1), status `waiting`, expires
  in 15 minutes. Fails if the caller is already in an active battle.
- `join_battle(p_code)` — same-family active battle by code (input
  normalized); caller takes the next free slot (max 4 players).
  Idempotent for existing players.
- `set_battle_ready(p_battle_id, p_ready)` — when at least two players
  have joined and all of them are ready, status becomes `countdown`
  with `starts_at = now() + 5s`. Un-readying before `starts_at`
  cancels the countdown. Battle status is `ready` while at least one
  player is ready, else `waiting`.
- `update_battle_progress(p_battle_id, p_tiles_cleared,
  p_tiles_remaining, p_score, p_moves)` — during play; values are
  stored monotonically; a no-op returning current state after the
  battle ends.
- `finish_battle(p_battle_id, p_score, p_moves, p_tiles_cleared,
  p_tiles_remaining = 0)` — records finish order as `rank` (first
  finisher is the winner); `elapsed_ms` is measured server-side from
  `starts_at`. The battle continues until every player is
  finished/failed/left, then finalizes the full ranking.
- `fail_battle(p_battle_id, p_score, p_moves, p_tiles_cleared,
  p_tiles_remaining)` — the failed player is out but ranked by tiles
  cleared at finalization; the others play on. Nobody finishing is a
  draw (`winner_profile_id` null).
- `leave_battle(p_battle_id)` — before the start, the player's row is
  removed and host passes to the next player; if the remaining players
  are all ready (at least two) the countdown starts. During play the
  player is marked `left` and ranked by progress; finished/failed
  players keep their result.
- `cancel_battle(p_battle_id)` — host only, before the start.
- `rematch_battle(p_battle_id)` — finished battles only. Creates a new
  `waiting` battle at the same level with fresh seed/code; the
  requester is host and every previous participant who did not leave
  (and is not in another active battle) is pre-joined, nobody ready.
  Returns the existing live rematch if one already exists.
- `expire_battle(p_battle_id)` — forces lazy expiry and returns state.
  Battles also expire lazily inside every battle RPC: waiting/ready
  battles after 15 minutes without progress, started battles 30
  minutes after `starts_at`. A started battle past expiry with at
  least one resolved player is finalized with the current ranking
  instead of expiring.
- `get_family_leaderboard()` — legacy Τριάδες-only leaderboard, no
  longer used by the client (see per-game leaderboard below).
- `submit_game_score(p_game, p_difficulty, p_score, p_won,
  p_client_event_id)` — records one finished solo run / battle for the
  caller's profile; idempotent per client event id, returns whether it
  counted. `get_game_leaderboard(p_game)` — every family profile
  aggregated over difficulties: `{ profile_id, display_name, avatar,
  role, best_score, best_difficulty, plays, wins, last_played_at }`.
  Score meaning per game is defined in `src/cloud/gameScores.ts`.
- `health_check()` — also callable by `anon`; see keep-alive above.

### Spot-the-difference battles («Βρες τη Διαφορά»)

Tables `spot_battles` (code, `seeds` — one server seed per round,
`current_round`, `round_starts_at`), `spot_players` (slot, ready,
status, `score` = differences claimed, `rank`) and `spot_claims`
(primary key `battle_id, round, difference_index`, so each of the 5
differences per round can be claimed by exactly one player). RLS:
family members may select; all writes go through RPCs. Realtime
publishes all three tables. RPCs return
`{ battle, players, claims }`:

- `create_spot_battle()` / `join_spot_battle(p_code)` — 2-4 players,
  same family, lobby (`waiting`). Creating/joining is blocked while
  the caller is in another active battle of either game.
- `set_spot_ready(p_battle_id, p_ready)` — when at least two players
  are present and all are ready, status becomes `countdown` with
  `starts_at`/`round_starts_at` 5 seconds out.
- `claim_spot_difference(p_battle_id, p_round, p_difference_index)` —
  atomic under the battle row lock; returns the state plus
  `claimed: boolean` (false when someone else got it first or the
  round already advanced). The 5th claim of a round advances to the
  next round with `round_starts_at` 4 seconds out; after round 3 the
  battle is `finished` and ranked by total claims (ties share a rank,
  `winner_profile_id` is the sole top scorer or null on a tie).
- `leave_spot_battle(p_battle_id)` — lobby leave deletes the row and
  passes host; during play marks `left` (claims stand). When nobody
  active remains, the battle finalizes by score if any claim exists.
- `rematch_spot_battle(p_battle_id)` — finished battles only, fresh
  code/seeds, previous non-left participants pre-joined, nobody ready;
  idempotent while a live rematch exists.
- `expire_spot_battle(p_battle_id)` — forces lazy expiry/finalization.
  Battles expire after 30 minutes; a started battle with claims is
  finalized by score instead of expiring.

### Draw-and-guess battles («Σκίτσο-Μάντεψε»)

Tables `draw_battles` (code, `rounds_total` = players at start,
`current_round`), `draw_players` (slot, ready, status, `score`, `rank`),
`draw_rounds` (drawer, secret seed + combo card ids, shuffled 4-option
lists per category, `starts_at`/`ends_at`), `draw_guesses` (one pick
per player/category/round) and `draw_strokes` (append-only persisted
stroke batches, coordinates 0-1000). Card ids are `who_NN`/`where_NN`/
`what_NN`; counts in `draw_card_count()` must mirror `src/draw/cards.ts`.

Anti-leak: `draw_rounds`/`draw_guesses`/`draw_strokes` have RLS with no
select policy/grant and are not in the Realtime publication (only
`draw_battles`/`draw_players` are). The only read path is
`get_draw_battle_state(p_battle_id)`, which returns
`{ battle, players, round, reveal }` filtered for the caller: the combo
is included only for the drawer or after the round finished, the seed
is never sent, and other players' guesses appear only in the reveal.
Guessers do receive the 4 options per category (the answer is one of
them, by design). Live strokes travel over a public Broadcast channel
named `draw-battle-<battle uuid>` (unguessable UUID; family trust
model — anyone who learns the UUID could listen to strokes, but the
combo never travels there) and are persisted via
`append_draw_strokes()` for reconnect reconstruction
(`get_draw_strokes()`).

RPCs: `create_draw_battle()` / `join_draw_battle(p_code)` (2-4, lobby;
blocked while in another active battle of any of the three games),
`set_draw_ready(p_battle_id, p_ready)` (all ready → countdown, round 1
created, drawer = lowest slot), `submit_draw_guess(p_battle_id, p_round,
p_category, p_card_id)` (guessers only, pick must be in options,
changeable until `ends_at` + 2s grace), `finish_draw_round(p_battle_id,
p_round)` (drawer early, or anyone after the timer; scoring guesser
+10/correct element, drawer +5/element guessed by anyone; next round
starts 6s later, rounds whose drawer left are skipped),
`leave_draw_battle(p_battle_id)` (lobby: delete + host transfer;
playing: `left`, drawer leaving finalizes the round, <2 active
finalizes the battle), `rematch_draw_battle(p_battle_id)` (idempotent),
`expire_draw_battle(p_battle_id)`. Battles expire after 45 minutes; a
started battle with progress is finalized by score instead.
`get_draw_battle_state` also lazily finalizes an overdue round so an
idle drawer cannot stall the match.

### Arrow-escape battles («Βέλη»)

Tables `arrows_battles` (code, `level` 1-30, server `seed`,
`total_arrows`) and `arrows_players` (slot, ready, status incl.
`failed`, `arrows_cleared`/`arrows_remaining`, `hearts`, `moves`,
`elapsed_ms`, `rank`). RLS: family members may select; all writes go
through RPCs. Realtime publishes both tables. Progress is
client-reported within the family trust model (like the tile battle);
server timestamps decide finish order. RPCs return
`{ battle, players }`:

- `create_arrows_battle(p_level, p_total_arrows)` /
  `join_arrows_battle(p_code)` — 2-4 players, same family, lobby
  (`waiting`). Creating/joining is blocked while the caller is in
  another active battle of any of the four games (the tile/spot/draw
  assert functions were redefined in this migration to check arrows
  too, and vice versa).
- `set_arrows_ready(p_battle_id, p_ready)` — all ready (≥2) starts a
  5-second countdown (`starts_at`); un-readying before `starts_at`
  cancels back to `waiting`.
- `report_arrows_progress(p_battle_id, p_arrows_cleared, p_hearts,
  p_moves)` — monotonic progress; the first report after an elapsed
  countdown flips the battle to `playing`.
- `finish_arrows_battle(p_battle_id, p_arrows_cleared, p_hearts,
  p_moves)` — requires all arrows cleared; rank by finish order,
  first finisher is the winner; battle continues until everyone is
  finished/failed/left.
- `fail_arrows_battle(p_battle_id, p_arrows_cleared,
  p_arrows_remaining, p_moves)` — out of hearts; ranked after
  finishers by arrows cleared, hearts, elapsed.
- `leave_arrows_battle(p_battle_id)` — lobby leave deletes the row and
  passes host; during play marks `left` (progress stands); a
  finished/failed player keeps their result.
- `rematch_arrows_battle(p_battle_id)` — finished battles only, same
  level/total, fresh code/seed, previous non-left participants
  pre-joined, nobody ready; idempotent while a live rematch exists.
- `expire_arrows_battle(p_battle_id)` — forces lazy
  expiry/finalization. Battles expire after 30 minutes; a started
  battle with progress is finalized with the current ranking instead.

### Quiz battles («Κουίζ»)

Tables `quiz_battles` (code, `category` incl. `all`, `difficulty`
`kids`/`family`/`hard`, status, `current_question`, `questions_total`,
`starts_at`, winner — deliberately **no seed column**) and
`quiz_players` (slot, ready, status, `score`, `correct_count`,
`rank`). The 10 questions of a match live in secret `quiz_questions`
(question id, shuffled `option_order`, `correct_display_index`,
server `starts_at`/`ends_at`/`reveal_until`/`scored_at`) and answers
in secret `quiz_answers`; both have RLS enabled with **no client
select policy/grant** and are not in the Realtime publication.
Realtime publishes only `quiz_battles`/`quiz_players`.

The server secretly picks question ids from the bank pools mirrored
in SQL (`quiz_question_count`) and validates/scoring uses the
mirrored correct indices (`quiz_correct_index`). Those two functions
are generated from `src/quiz/questions.ts` — if the question bank
changes (add/remove/reorder), regenerate them in a new migration;
appending at the end of a category/difficulty group is the safe way
to grow the bank. The bank itself ships in the client, so this is a
family-trust model, but payloads never contain the correct index or
other players' answers before the reveal: `get_quiz_battle_state`
returns the current question (id + option order + own answer +
answered count) only once its server window has started, and adds
`correct_display_index` + all answers only in the reveal phase.

Timing is server-arbitrated: all-ready starts a 5s countdown and
creates the secret questions; each question runs 20s (`kids`) or 15s,
then a 4s reveal. `advance_quiz_battle` lazily scores a question when
its window ends or every active player has answered, opens the
reveal, activates the next question and finalizes after the last
reveal (rank by score, then correct count; ties share a rank; sole
top scorer with score > 0 wins). Correct answers score
`100 + round(100 * remaining/total)`; wrong/no answer scores 0.
RPCs return `{ battle, players, question }` unless noted:

- `create_quiz_battle(p_category, p_difficulty)` /
  `join_quiz_battle(p_code)` — 2-4 players, same family, lobby
  (`waiting`). Creating/joining is blocked while the caller is in
  another active battle of any of the five games (the tile/spot/draw/
  arrows assert functions were redefined in this migration to check
  quiz too, and vice versa).
- `set_quiz_ready(p_battle_id, p_ready)` — all ready (≥2) starts the
  countdown and creates the secret questions; un-readying before
  `starts_at` cancels back to `waiting` and deletes them.
- `get_quiz_battle_state(p_battle_id)` — filtered state read (the only
  question read path); also lazily advances/finalizes overdue phases.
- `submit_quiz_answer(p_battle_id, p_question_no, p_display_index)` —
  first answer per player/question inside the server window; returns
  the filtered state (which may already be the reveal if everyone has
  answered), never correctness before reveal.
- `leave_quiz_battle(p_battle_id)` — lobby leave deletes the row and
  passes host; leaving during countdown/play marks `left` (score
  stands); if nobody remains, the current question is scored and the
  battle finalized.
- `rematch_quiz_battle(p_battle_id)` — finished battles only, same
  category/difficulty, fresh code and questions, previous non-left
  participants pre-joined, nobody ready; idempotent while a live
  rematch exists.
- `expire_quiz_battle(p_battle_id)` — forces lazy expiry/finalization.
  Battles expire after 30 minutes; a started battle with answers is
  finalized with the current ranking instead.

Identity helpers `current_profile_id()`, `current_family_id()` and
`is_parent()` are executable by `authenticated` (RLS policies use
them). All other internal functions are revoked from clients.
