-- Run once in the Supabase SQL editor (paste the contents, not the filename).
-- Points per head now grow with level, so the old "170 points per second" limit is too tight.
-- New plausibility limit grows with run length: duration*150 + duration^2*2 + 300.
alter table public.scores drop constraint if exists score_plausible;
alter table public.scores add constraint score_plausible
  check (score <= duration * 150 + duration * duration * 2 + 300);
