-- Head Drop leaderboard. Paste into Supabase: SQL Editor -> New query -> Run.
-- Safe to re-run.

create table if not exists public.scores (
  id         bigint generated always as identity primary key,
  room       text    not null default 'GLOBAL' check (room ~ '^[A-Z0-9]{3,12}$'),
  name       text    not null check (char_length(name) between 1 and 16),
  score      integer not null check (score between 1 and 500000),
  duration   real    not null check (duration >= 1 and duration <= 7200),
  created_at timestamptz not null default now(),
  -- Cheat check: at most ~170 points per second of play (6 heads dropping through platforms at top speed), plus a little slack.
  constraint score_plausible check (score <= duration * 170 + 300)
);

create index if not exists scores_room_score_idx on public.scores (room, score desc);

-- Spam limits: one score per name per room every 8 seconds, and at most 60 per room per minute.
create or replace function public.scores_rate_limit() returns trigger
language plpgsql as $$
begin
  if exists (select 1 from public.scores
             where room = new.room and lower(name) = lower(new.name)
               and created_at > now() - interval '8 seconds') then
    raise exception 'slow down';
  end if;
  if (select count(*) from public.scores
      where room = new.room and created_at > now() - interval '1 minute') >= 60 then
    raise exception 'room busy';
  end if;
  return new;
end $$;

drop trigger if exists scores_rate_limit on public.scores;
create trigger scores_rate_limit before insert on public.scores
  for each row execute function public.scores_rate_limit();

-- The public may read and add scores, never change or delete them.
alter table public.scores enable row level security;
drop policy if exists "read scores" on public.scores;
drop policy if exists "add scores"  on public.scores;
create policy "read scores" on public.scores for select to anon, authenticated using (true);
create policy "add scores"  on public.scores for insert to anon, authenticated with check (true);

-- One row per player per room: their best score.
create or replace view public.best_scores with (security_invoker = true) as
  select distinct on (room, lower(name)) room, name, score, created_at
  from public.scores
  order by room, lower(name), score desc, created_at;

create or replace view public.best_scores_week with (security_invoker = true) as
  select distinct on (room, lower(name)) room, name, score, created_at
  from public.scores
  where created_at > now() - interval '7 days'
  order by room, lower(name), score desc, created_at;

grant select, insert on public.scores to anon, authenticated;
grant select on public.best_scores, public.best_scores_week to anon, authenticated;
