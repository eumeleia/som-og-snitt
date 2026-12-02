-- KJØR DETTE SKRIPTET I SUPABASE SQL EDITOR (ikke via migreringspipeline).
-- Antall tråder på oppskriftens egne garnalternativer (strikk_yarn_alternative), så «dobbel Tynn
-- silk mohair» foreslås som to tråder av samme garn og ikke som ett.
--
-- Data: av 191 alternativer hadde bare ett flere tråder i navnet (sjekket 2026-12-02; «Double
-- Sunday» er garnets navn, ikke to tråder). Glitterbluse mini sier i PDF-en: «Strikk gjerne
-- genseren i annet garn, som f.eks dobbel Tynn silk mohair.»
--
-- Uttrekket (strikk_save_extraction) setter ikke strands ennå: en ny innlesing av en oppskrift gir
-- 1 igjen og må rettes for hånd. Kan kjøres flere ganger.

alter table strikk_yarn_alternative add column if not exists strands integer not null default 1;
do $$ begin
  alter table strikk_yarn_alternative add constraint strikk_yarn_alternative_strands_check check (strands between 1 and 6);
exception when duplicate_object then null; end $$;

update strikk_yarn_alternative set strands = 2
where oppskrift_id = '4df33d51-51d5-4d06-b52a-66d96a5bf2a1' and yarn_name = 'Tynn silk mohair (dobbel)';
