-- Acers Draft hosted database (Supabase / Postgres). UNTESTED scaffold: run in a fresh Supabase project.
-- Auth: enable Anonymous sign-ins (Authentication > Sign In / Providers). Every player gets an auth.uid().

create table leagues (
  id uuid primary key default gen_random_uuid(),
  code text unique not null,
  is_public boolean not null default false,
  created_by uuid not null default auth.uid(),
  doc jsonb not null,                       -- same league document the app already uses
  created_at timestamptz not null default now()
);
create table teams (
  league_id uuid references leagues(id) on delete cascade,
  uid uuid not null default auth.uid(),
  doc jsonb not null,                       -- {uid,name,joinedAt,acts:[...]} the manager's own action list
  updated_at timestamptz not null default now(),
  primary key (league_id, uid)
);
create table profiles (                     -- plan lives here; ONLY your payment webhook (service role) may write it
  uid uuid primary key default auth.uid(),
  premium boolean not null default false
);

alter table leagues enable row level security;
alter table teams enable row level security;
alter table profiles enable row level security;

create or replace function is_member(lid uuid) returns boolean language sql security definer stable as $$
  select exists (select 1 from teams t where t.league_id = lid and t.uid = auth.uid())
      or exists (select 1 from leagues l where l.id = lid and l.created_by = auth.uid());
$$;

-- private leagues are visible only to members/creator; they are found by code through find_league()
create policy leagues_read   on leagues for select to authenticated using (is_public or created_by = auth.uid() or is_member(id));
create policy leagues_insert on leagues for insert to authenticated with check (created_by = auth.uid());
create policy leagues_update on leagues for update to authenticated using (created_by = auth.uid());
create policy teams_read   on teams for select to authenticated using (uid = auth.uid() or is_member(league_id) or exists (select 1 from leagues l where l.id = league_id and l.is_public));
create policy teams_insert on teams for insert to authenticated with check (uid = auth.uid());
create policy teams_update on teams for update to authenticated using (uid = auth.uid());
create policy profiles_read on profiles for select to authenticated using (uid = auth.uid());

create or replace function find_league(p_code text) returns setof leagues language sql security definer as $$
  select * from leagues where code = upper(p_code) limit 1;
$$;
create or replace function league_teams(p_id uuid) returns setof teams language sql security definer as $$
  select * from teams where league_id = p_id;
$$;

-- Server-clock guard: a manager cannot back-date or post-date a move (fixes the "device clock" weakness of contested buys).
create or replace function check_acts() returns trigger language plpgsql as $$
declare old_n int := 0; new_n int := jsonb_array_length(new.doc->'acts'); i int; ts numeric; now_ms numeric := extract(epoch from clock_timestamp()) * 1000;
begin
  if tg_op = 'UPDATE' then old_n := coalesce(jsonb_array_length(old.doc->'acts'), 0); end if;
  if new_n < old_n then raise exception 'moves cannot be removed'; end if;
  for i in old_n .. new_n - 1 loop
    ts := (new.doc->'acts'->i->>'ts')::numeric;
    if abs(ts - now_ms) > 15000 then raise exception 'move timestamp is off by more than 15s (check your clock)'; end if;
  end loop;
  new.updated_at := now(); return new;
end $$;
create trigger teams_acts before insert or update on teams for each row execute function check_acts();

-- (existing moves must also stay unchanged; add a check comparing old.doc->'acts' prefix if you want to be strict)
alter publication supabase_realtime add table leagues, teams;
