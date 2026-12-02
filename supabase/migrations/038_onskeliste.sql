-- KJØR DETTE SKRIPTET I SUPABASE SQL EDITOR (ikke via migreringspipeline).
-- Ønskelista blir et eget menypunkt for både strikk og sying, med oppskrifter, garn, stoff og
-- tilbehør. strikk_wish (migrasjon 031) beholdes og utvides, så ønskene som finnes, skjemaet,
-- bildene i bøtta strikk-wishes og søppelkurven (037) virker som før. Navnet er historisk:
-- tabellen gjelder nå begge modi.
--
-- modus           strikk eller sy. Ikke «mode»: det er også en innebygd aggregatfunksjon i
--                 Postgres, og strikk_wish.mode tolkes som mode(strikk_wish) der kolonnen mangler.
-- kind            oppskrift, garn, stoff eller tilbehor.
-- oppskrift_id    en strikkeoppskrift i biblioteket: ønsket ER oppskriften (kind oppskrift), eller
--                 garnet/tilbehøret ønskes TIL den (andre kind).
-- sy_recipe_id    det samme for en syoppskrift (recipes).
-- yarn_id         garnet i katalogen, når et garnønske er kjent der.
-- color, quantity farge og mengde, fritekst («3 nøster», «2 m»).
-- image_url       bildet fra nettbutikken (lenken lagres, ikke en kopi av bildet).
-- price_checked_at når prisen sist ble hentet fra lenken.
--
-- De syoppskriftene som var merket som ønske (data.wish i recipes), flyttes hit. data.wish
-- leses ikke lenger av appen, men står urørt. Kan kjøres flere ganger.

alter table strikk_wish add column if not exists modus text not null default 'strikk';
alter table strikk_wish add column if not exists kind text not null default 'oppskrift';
alter table strikk_wish add column if not exists sy_recipe_id uuid references recipes(id) on delete cascade;
alter table strikk_wish add column if not exists yarn_id uuid references strikk_yarn(id) on delete set null;
alter table strikk_wish add column if not exists color text;
alter table strikk_wish add column if not exists quantity text;
alter table strikk_wish add column if not exists image_url text;
alter table strikk_wish add column if not exists price_checked_at timestamptz;

do $$ begin
  alter table strikk_wish add constraint strikk_wish_modus_check check (modus in ('strikk', 'sy'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table strikk_wish add constraint strikk_wish_kind_check check (kind in ('oppskrift', 'garn', 'stoff', 'tilbehor'));
exception when duplicate_object then null; end $$;

-- A recipe is on the list as itself at most once; yarn and accessories for it can be several.
drop index if exists strikk_wish_recipe_idx;
create unique index if not exists strikk_wish_recipe_idx on strikk_wish (oppskrift_id) where oppskrift_id is not null and kind = 'oppskrift';
create unique index if not exists strikk_wish_sy_recipe_idx on strikk_wish (sy_recipe_id) where sy_recipe_id is not null and kind = 'oppskrift';
create index if not exists strikk_wish_modus_idx on strikk_wish (modus, created_at desc);

-- The title is kept with the sewing recipe's name, so the wish also satisfies the check from 031.
insert into strikk_wish (modus, kind, sy_recipe_id, title)
select 'sy', 'oppskrift', r.id, coalesce(nullif(trim(r.data->>'name'), ''), 'Syoppskrift')
from recipes r
where r.data->>'wish' = 'true' and r.slettet_tid is null
on conflict do nothing;
