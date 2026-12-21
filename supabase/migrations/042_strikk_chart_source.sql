-- KJØR DETTE SKRIPTET I SUPABASE SQL EDITOR (ikke via migreringspipeline).
-- Strikk › Diagrammer: hvem som markerte rammen, og hva som er uklart.
--
-- source: 'manual' for rammer Maria har laget i appen (standard, også for alle rammer fra
--   før), 'claude' for rammer Claude Code har funnet (scripts/strikk/charts.mjs). Manuelle
--   rammer endres aldri av skriptet.
-- review: grunnen når noe er uklart («Trenger deg» i appen), ellers null. Når Maria lagrer
--   rammen i appen, blir den 'manual' med review null.
-- note: hva oppskriften sier om diagrammet, for eksempel «strikk A 2 ganger i høyden».
--
-- Kan kjøres flere ganger.

alter table strikk_chart add column if not exists source text not null default 'manual';
alter table strikk_chart add column if not exists review text;
alter table strikk_chart add column if not exists note text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'strikk_chart_source_check') then
    alter table strikk_chart add constraint strikk_chart_source_check check (source in ('manual', 'claude'));
  end if;
end $$;
