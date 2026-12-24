-- Allow syncing the food and christmas themes added 2026-12-24.
alter table public.progress
  drop constraint if exists progress_theme_check;
alter table public.progress
  add constraint progress_theme_check
  check (theme in ('classic', 'wizard', 'forest', 'platform', 'food', 'christmas'));
