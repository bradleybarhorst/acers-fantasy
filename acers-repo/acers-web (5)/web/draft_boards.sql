-- Private draft boards: each manager's own wish list. Only the owner can read or write their row.
create table draft_boards (
  league_id uuid references leagues(id) on delete cascade,
  uid uuid not null default auth.uid(),
  ids jsonb not null default '[]',
  updated_at timestamptz not null default now(),
  primary key (league_id, uid)
);
alter table draft_boards enable row level security;
create policy boards_read   on draft_boards for select to authenticated using (uid = auth.uid());
create policy boards_insert on draft_boards for insert to authenticated with check (uid = auth.uid());
create policy boards_update on draft_boards for update to authenticated using (uid = auth.uid());
grant select, insert, update, delete on draft_boards to authenticated;
