-- KJØR DETTE SKRIPTET I SUPABASE SQL EDITOR (ikke via migreringspipeline).
-- Strikk › garnkatalogen: omtrentlig pris per nøste hentet fra en nettbutikk, som grovt
-- kostnadsoverslag. Ligger ved siden av price_per_skein (det Maria selv skriver inn i
-- «kr/nøste»), som aldri overskrives av en hentet pris.
--
-- pris_per_noste: kroner per nøste, tom når garnet ikke ble funnet.
-- pris_kilde:     butikken prisen kom fra, med omregning om butikken oppga pris per 100 g;
--                 «ikke funnet» når ingen av butikkene fører garnet.
-- pris_hentet:    datoen prisen ble hentet.
--
-- Lageret (strikk_yarn_stash) og alternativene bruker samme katalog, så det trengs ingen
-- kolonner andre steder.
--
-- Kan kjøres flere ganger.

alter table strikk_yarn add column if not exists pris_per_noste numeric check (pris_per_noste >= 0);
alter table strikk_yarn add column if not exists pris_kilde text;
alter table strikk_yarn add column if not exists pris_hentet date;
