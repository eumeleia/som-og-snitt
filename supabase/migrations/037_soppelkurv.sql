-- KJØR DETTE SKRIPTET I SUPABASE SQL EDITOR (ikke via migreringspipeline).
-- Søppelkurv for alt som kan slettes i appen. Det som slettes, kan hentes tilbake i 30 dager.
--
-- To måter, etter hvordan tabellene er bygd:
--
-- 1. Strikk (oppskrifter, prosjekter, garnlager) har mange tabeller som henger på raden
--    (størrelser, garnlinjer, mengder, tellere, bilder, andeler i garnlageret …), med
--    «on delete cascade». Raden og alt som henger på den kopieres hit som JSON, og raden
--    slettes som før. «Gjenopprett» setter alt inn igjen med de samme id-ene. Filene
--    (forsidebilder, prosjektbilder, garnbilder) ligger urørt til kurven tømmes.
--    Strikk-filene ligger i egne bøtter som oppryddingen (010) ikke leser, så de regnes
--    ikke som foreldreløse mens de ligger her.
--
-- 2. Sying (oppskrifter, prosjekter, lager), teknikker og broderimotiver er én rad med en
--    data-kolonne. Raden blir liggende og får slettet_tid: appen viser den ikke, men
--    oppryddingen (010) ser fortsatt raden, så filene den peker på regnes som i bruk.
--
-- slettet_gruppe binder sammen det som ble slettet i én handling (et broderisett med
-- motivene sine), så «Angre» og «Gjenopprett» tar tilbake akkurat det settet.
--
-- Kurven tømmes for det som er eldre enn 30 dager når søppelkurv-siden åpnes, og bare det
-- som ligger i kurven kan tømmes. Kan kjøres flere ganger.

create table if not exists soppelkurv (
  id           uuid primary key default gen_random_uuid(),
  gruppe       uuid not null,
  kind         text not null check (kind in ('strikk_oppskrift', 'strikk_project', 'strikk_yarn_stash')),
  row_id       uuid not null,
  title        text not null,
  -- { "<tabell>": [rader …] } i den rekkefølgen de settes inn igjen.
  rader        jsonb not null,
  -- [{ "bucket": …, "path": … }]: filene som slettes når kurven tømmes.
  filer        jsonb not null default '[]'::jsonb,
  slettet_tid  timestamptz not null default now()
);
create index if not exists soppelkurv_slettet_idx on soppelkurv (slettet_tid);
create index if not exists soppelkurv_row_idx on soppelkurv (row_id);

alter table soppelkurv enable row level security;
do $$ begin
  create policy "Allow all" on soppelkurv for all using (true) with check (true);
exception when duplicate_object then null; end $$;
grant select, insert, update, delete on soppelkurv to service_role;
grant select on soppelkurv to anon, authenticated;

alter table recipes            add column if not exists slettet_tid timestamptz, add column if not exists slettet_gruppe uuid;
alter table projects           add column if not exists slettet_tid timestamptz, add column if not exists slettet_gruppe uuid;
alter table inventory          add column if not exists slettet_tid timestamptz, add column if not exists slettet_gruppe uuid;
alter table techniques         add column if not exists slettet_tid timestamptz, add column if not exists slettet_gruppe uuid;
alter table embroidery         add column if not exists slettet_tid timestamptz, add column if not exists slettet_gruppe uuid;
alter table embroidery_bundles add column if not exists slettet_tid timestamptz, add column if not exists slettet_gruppe uuid;

create index if not exists recipes_slettet_idx            on recipes (slettet_tid) where slettet_tid is not null;
create index if not exists projects_slettet_idx           on projects (slettet_tid) where slettet_tid is not null;
create index if not exists inventory_slettet_idx          on inventory (slettet_tid) where slettet_tid is not null;
create index if not exists techniques_slettet_idx         on techniques (slettet_tid) where slettet_tid is not null;
create index if not exists embroidery_slettet_idx         on embroidery (slettet_tid) where slettet_tid is not null;
create index if not exists embroidery_bundles_slettet_idx on embroidery_bundles (slettet_tid) where slettet_tid is not null;
