-- KJØR DETTE SKRIPTET I SUPABASE SQL EDITOR (ikke via migreringspipeline).
-- Strikk › Prosjekter: tellerne blir egne rader, og hver teller kan ha notater bundet til et
-- radnummer.
--
-- 1. strikk_project_counter: én rad per teller (Bol, Erme 1 …). current_row er gjeldende rad,
--    target_row en valgfri målrad, sort_order rekkefølgen på prosjektet. applied er de siste
--    +1/−1-trykkene (op-id-er), så et trykk som sendes på nytt etter et tapt svar telles én
--    gang (samme som applied i jsonb-tellerne før).
-- 2. strikk_project_counter_note: notater på et radnummer i en teller. Slettes med telleren.
-- 3. strikk_counter_step: +1/−1 i én atomisk oppdatering, så trykk fra to enheter summeres.
-- 4. Data: tellerne i strikk_project.counters (jsonb) flyttes over med samme id, navn, verdi
--    og mål. En teller uten navn får navnet «Bol». Kolonnen counters beholdes urørt, men
--    appen leser og skriver tabellene så snart de finnes.
--
-- Samme mønster som de andre Strikk-tabellene: anon/authenticated får bare SELECT, skriving
-- går via service_role i /api/strikk/projects/[id]/op.
--
-- Kan kjøres flere ganger.

create table if not exists strikk_project_counter (
  id           uuid primary key default gen_random_uuid(),
  project_id   uuid not null references strikk_project(id) on delete cascade,
  name         text not null default '',
  current_row  integer not null default 0 check (current_row >= 0),
  target_row   integer check (target_row > 0),
  sort_order   integer not null default 0,
  applied      text[] not null default '{}',
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists strikk_project_counter_project_idx on strikk_project_counter (project_id, sort_order);

create table if not exists strikk_project_counter_note (
  id           uuid primary key default gen_random_uuid(),
  counter_id   uuid not null references strikk_project_counter(id) on delete cascade,
  row_number   integer not null check (row_number >= 0),
  note         text not null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists strikk_project_counter_note_counter_row_idx on strikk_project_counter_note (counter_id, row_number);

alter table strikk_project_counter enable row level security;
alter table strikk_project_counter_note enable row level security;
do $$
begin
  if not exists (select 1 from pg_policies where tablename = 'strikk_project_counter' and policyname = 'Allow all') then
    create policy "Allow all" on strikk_project_counter for all using (true) with check (true);
  end if;
  if not exists (select 1 from pg_policies where tablename = 'strikk_project_counter_note' and policyname = 'Allow all') then
    create policy "Allow all" on strikk_project_counter_note for all using (true) with check (true);
  end if;
end $$;

grant select, insert, update, delete on strikk_project_counter to service_role;
grant select on strikk_project_counter to anon, authenticated;
grant select, insert, update, delete on strikk_project_counter_note to service_role;
grant select on strikk_project_counter_note to anon, authenticated;

-- The 200 latest step ids are kept, like APPLIED_LIMIT in markup-ops.ts.
create or replace function strikk_counter_step(p_id uuid, p_delta integer, p_op text)
returns void
language sql
as $$
  update strikk_project_counter
     set current_row = greatest(0, current_row + p_delta),
         applied = (array_append(applied, p_op))[greatest(1, cardinality(applied) - 198):],
         updated_at = now()
   where id = p_id
     and not (p_op = any (applied));
$$;
grant execute on function strikk_counter_step(uuid, integer, text) to service_role;

-- Existing counters. An id that is not a uuid gets a new one; values below 0 become 0 and a
-- target that is not a positive number is left out.
insert into strikk_project_counter (id, project_id, name, current_row, target_row, sort_order, applied)
select
  case when c.value->>'id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       then (c.value->>'id')::uuid else gen_random_uuid() end,
  p.id,
  coalesce(nullif(btrim(c.value->>'name'), ''), 'Bol'),
  greatest(0, coalesce(floor((c.value->>'value')::numeric)::integer, 0)),
  case when jsonb_typeof(c.value->'total') = 'number' and (c.value->>'total')::numeric >= 1
       then floor((c.value->>'total')::numeric)::integer end,
  (c.ordinality - 1)::integer,
  coalesce(array(select jsonb_array_elements_text(case when jsonb_typeof(c.value->'applied') = 'array' then c.value->'applied' else '[]'::jsonb end)), '{}')
from strikk_project p
cross join lateral jsonb_array_elements(case when jsonb_typeof(p.counters) = 'array' then p.counters else '[]'::jsonb end) with ordinality as c(value, ordinality)
where jsonb_typeof(c.value) = 'object'
on conflict (id) do nothing;
