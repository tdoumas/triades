-- «Ο Φάκελος του Αγνώστου»: solo detective maths practice game.
--
-- Tenth game, deliberately solo-only: no battle tables, no game_scores
-- entry, no leaderboard. The whole game state (detective avatar, music
-- switch, finished-case history with per-stage/per-category stats and
-- invisible active time, half-finished case) lives in one jsonb column
-- on the existing progress row, so it inherits local storage, the
-- offline sync queue and cross-device progress merging. Older clients
-- never send the column, so their upserts leave it untouched; the
-- column defaults to an empty object, which clients normalize to a
-- fresh state. Progress rows are family-readable, so the shared
-- parent+child progress report needs no extra RPC.

alter table public.progress
  add column if not exists detective jsonb not null default '{}'::jsonb
    check (jsonb_typeof(detective) = 'object');
