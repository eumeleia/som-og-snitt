-- KJØR DETTE SKRIPTET I SUPABASE SQL EDITOR (ikke via migreringspipeline).
-- Strikk › Prosjekter › Diagrammer: rammer med frie hjørner, for diagrammer fotografert litt
-- skjevt.
--
-- strikk_chart.quad: rammens fire hjørner som andel av siden (0–1), i rekkefølgen øverst
-- venstre, øverst høyre, nederst høyre, nederst venstre: [{ "x": …, "y": … }, …].
-- null = rett ramme, gitt av x, y, w og h som før. For en skrå ramme er x, y, w og h boksen
-- rundt hjørnene.
--
-- Kan kjøres flere ganger.

alter table strikk_chart add column if not exists quad jsonb;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'strikk_chart_quad_check') then
    alter table strikk_chart add constraint strikk_chart_quad_check
      check (quad is null or (jsonb_typeof(quad) = 'array' and jsonb_array_length(quad) = 4));
  end if;
end $$;
