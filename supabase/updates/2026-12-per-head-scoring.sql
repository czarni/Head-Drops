-- Run once in Supabase: SQL Editor -> New query -> Run.
-- Needed for the "every head scores" update: scores can now be much higher than before,
-- so the old limits would reject legitimate runs. Safe to re-run.

alter table public.scores drop constraint if exists scores_score_check;
alter table public.scores drop constraint if exists score_plausible;

alter table public.scores add constraint scores_score_check check (score between 1 and 500000);
alter table public.scores add constraint score_plausible  check (score <= duration * 170 + 300);
