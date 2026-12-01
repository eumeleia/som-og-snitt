-- KJØR DETTE SKRIPTET I SUPABASE SQL EDITOR (ikke via migreringspipeline).
-- En rad i garnlageret kan høre til flere prosjekter: Daisy 02 Marsipan, 8 nøster, der 1 er
-- til Teodor Teddy, 1 til Bukken Buster og 6 til Minny. Erstatter strikk_yarn_stash.project_id
-- og project_skeins (025/029), som blir stående urørt til 036 dropper dem.
--
-- skeins: nøster til prosjektet. null = hele raden, også en rest i gram, slik project_skeins
-- null var før; da kan raden ikke ha andre aktive prosjekter (sjekkes i /api/strikk/garnlager).
-- En tildeling til et ferdig prosjekt er historikk: nøstene ble trukket fra skein_count da
-- prosjektet ble fullført.
--
-- Samme mønster som 024: anon/authenticated leser, all skriving går via service_role.
--
-- Kan kjøres flere ganger, men bare før den nye koden er ute: den kopierer project_id/
-- project_skeins på nytt og fjerner kopier som ikke stemmer med dem lenger.

create table if not exists strikk_yarn_stash_project (
  stash_id    uuid not null references strikk_yarn_stash(id) on delete cascade,
  project_id  uuid not null references strikk_project(id) on delete cascade,
  skeins      numeric check (skeins > 0),
  created_at  timestamptz not null default now(),
  primary key (stash_id, project_id)
);
create index if not exists strikk_yarn_stash_project_project_idx on strikk_yarn_stash_project (project_id);

alter table strikk_yarn_stash_project enable row level security;
do $$
begin
  if not exists (select 1 from pg_policies where tablename = 'strikk_yarn_stash_project' and policyname = 'Allow all') then
    create policy "Allow all" on strikk_yarn_stash_project for all using (true) with check (true);
  end if;
end $$;
grant select, insert, update, delete on strikk_yarn_stash_project to service_role;
grant select on strikk_yarn_stash_project to anon, authenticated;

-- The old model has one project per row, so any copy for another project is stale.
delete from strikk_yarn_stash_project a
using strikk_yarn_stash s
where a.stash_id = s.id and s.project_id is distinct from a.project_id;

-- Planned and in-progress projects: copy as they are.
insert into strikk_yarn_stash_project (stash_id, project_id, skeins)
select s.id, s.project_id, s.project_skeins
from strikk_yarn_stash s join strikk_project p on p.id = s.project_id
where p.status in ('planned', 'in_progress')
on conflict (stash_id, project_id) do update set skeins = excluded.skeins;

-- Done projects: the old code left a whole row in place (hidden from Lager) and did not
-- subtract it. Copy it as history and subtract it now, so it does not turn up as free yarn.
-- «on conflict do nothing» + returning keeps a second run from subtracting twice.
with ins as (
  insert into strikk_yarn_stash_project (stash_id, project_id, skeins)
  select s.id, s.project_id, s.project_skeins
  from strikk_yarn_stash s join strikk_project p on p.id = s.project_id
  where p.status = 'done'
  on conflict (stash_id, project_id) do nothing
  returning stash_id, skeins
)
update strikk_yarn_stash s
set skein_count = case when ins.skeins is null then 0 else greatest(0, s.skein_count - ins.skeins) end,
    leftover_g  = case when ins.skeins is null then null else s.leftover_g end,
    updated_at  = now()
from ins
where s.id = ins.stash_id;
