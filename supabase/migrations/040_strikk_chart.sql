-- KJØR DETTE SKRIPTET I SUPABASE SQL EDITOR (ikke via migreringspipeline).
-- Strikk › Prosjekter: diagrammer markert i oppskriftens PDF, og koblingen fra et prosjekt
-- til en teller.
--
-- 1. strikk_chart: én rad per diagram (ramme) i en oppskrift. page er siden (fra 1), x, y, w
--    og h er rammen som andel av siden (0–1), som størrelsesmarkeringen. rows er antall rader
--    i diagrammet. pdf_sha256 er sjekksummen til PDF-en rammen ble markert i; viser appen en
--    annen versjon av PDF-en, tegnes ikke rammen. Slettes med oppskriften og legges i
--    søppelkurven med den.
-- 2. strikk_project.chart_links: prosjektets koblinger fra et diagram til en teller,
--    [{ id, chart_id, counter_id, start, repeat, flat }]. Skrives med samme versjonslås som
--    strekene i /api/strikk/projects/[id]/op.
--
-- Samme mønster som de andre Strikk-tabellene: anon/authenticated får bare SELECT, skriving
-- går via service_role i /api/strikk/oppskrifter/[id]/charts.
--
-- Kan kjøres flere ganger.

create table if not exists strikk_chart (
  id            uuid primary key default gen_random_uuid(),
  oppskrift_id  uuid not null references strikk_oppskrift(id) on delete cascade,
  label         text not null default '',
  page          integer not null check (page >= 1),
  x             double precision not null check (x >= 0 and x <= 1),
  y             double precision not null check (y >= 0 and y <= 1),
  w             double precision not null check (w > 0 and w <= 1),
  h             double precision not null check (h > 0 and h <= 1),
  rows          integer not null check (rows >= 1),
  pdf_sha256    text not null,
  sort_order    integer not null default 0,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists strikk_chart_oppskrift_idx on strikk_chart (oppskrift_id, sort_order);

alter table strikk_chart enable row level security;
do $$
begin
  if not exists (select 1 from pg_policies where tablename = 'strikk_chart' and policyname = 'Allow all') then
    create policy "Allow all" on strikk_chart for all using (true) with check (true);
  end if;
end $$;

grant select, insert, update, delete on strikk_chart to service_role;
grant select on strikk_chart to anon, authenticated;

alter table strikk_project add column if not exists chart_links jsonb not null default '[]'::jsonb;
