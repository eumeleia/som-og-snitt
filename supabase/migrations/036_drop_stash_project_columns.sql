-- KJØR DETTE SKRIPTET I SUPABASE SQL EDITOR (ikke via migreringspipeline).
-- Kjøres først når 035 er kjørt og den nye koden er ute og sjekket i prod. Tildelingene
-- ligger da i strikk_yarn_stash_project; de gamle kolonnene oppdateres ikke lenger og ville
-- bare vært en felle. Etter denne kan 035 ikke kjøres igjen.

alter table strikk_yarn_stash drop column if exists project_skeins;
alter table strikk_yarn_stash drop column if exists project_id;
