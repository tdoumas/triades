-- Allow syncing the chinese theme added 2026-12-25.
alter table public.progress
  drop constraint if exists progress_theme_check;
alter table public.progress
  add constraint progress_theme_check
  check (theme in ('classic', 'wizard', 'forest', 'platform', 'food', 'christmas', 'chinese'));
