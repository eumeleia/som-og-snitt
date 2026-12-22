-- KJØR DETTE SKRIPTET I SUPABASE SQL EDITOR (ikke via migreringspipeline).
-- Strikk › Diagrammer: symbolforklaringen markeres i samme tabell som diagrammene.
--
-- kind: 'chart' for et diagram (standard, også for alle rammer fra før), 'legend' for en
--   bit av symbolforklaringen. En forklaring har rows = 1, som ikke brukes, kobles aldri til
--   en teller og får aldri radbånd.
--
-- Kan kjøres flere ganger.

alter table strikk_chart add column if not exists kind text not null default 'chart';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'strikk_chart_kind_check') then
    alter table strikk_chart add constraint strikk_chart_kind_check check (kind in ('chart', 'legend'));
  end if;
end $$;
