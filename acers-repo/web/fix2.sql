-- Server clock for move timestamps, and a more forgiving timestamp guard.
create or replace function server_now() returns bigint language sql stable as $$
  select (extract(epoch from clock_timestamp()) * 1000)::bigint;
$$;
grant execute on function server_now() to authenticated;

create or replace function check_acts() returns trigger language plpgsql as $$
declare old_n int := 0; new_n int := jsonb_array_length(new.doc->'acts'); i int; ts numeric; now_ms numeric := extract(epoch from clock_timestamp()) * 1000;
begin
  if tg_op = 'UPDATE' then old_n := coalesce(jsonb_array_length(old.doc->'acts'), 0); end if;
  if new_n < old_n then raise exception 'moves cannot be removed'; end if;
  for i in old_n .. new_n - 1 loop
    ts := (new.doc->'acts'->i->>'ts')::numeric;
    if abs(ts - now_ms) > 30000 then raise exception 'move timestamp is off by more than 30s (check your clock)'; end if;
  end loop;
  new.updated_at := now(); return new;
end $$;
