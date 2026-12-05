-- Optional PostGIS layer: links PANCARE intervention sites to real geography.
-- Applied by `npm run db:migrate -- --postgis` on a server where PostGIS is
-- available (Supabase, or PostgreSQL with postgis installed).
-- The platform keeps working without it: the GIS map reads coordinates from
-- the content rows, so nothing here is required for the public site.

create extension if not exists postgis;

-- One geometry column next to the JSON payload, kept in sync from lat/lng.
alter table content add column if not exists geom geography(Point, 4326);
create index if not exists content_geom_idx on content using gist (geom);

create or replace function pancare_sync_geom() returns trigger
language plpgsql as $$
declare
  lat float8;
  lng float8;
begin
  if new.collection not in ('locations', 'projects') then
    return new;
  end if;
  begin
    lat := (new.data ->> 'lat')::float8;
    lng := (new.data ->> 'lng')::float8;
  exception when others then
    lat := null;
    lng := null;
  end;
  if lat is null or lng is null or lat not between -90 and 90 or lng not between -180 and 180 then
    new.geom := null;
  else
    new.geom := st_setsrid(st_makepoint(lng, lat), 4326)::geography;
  end if;
  return new;
end
$$;

drop trigger if exists content_geom_sync on content;
create trigger content_geom_sync
  before insert or update on content
  for each row execute function pancare_sync_geom();

-- Backfill existing rows.
update content
   set geom = st_setsrid(
         st_makepoint((data ->> 'lng')::float8, (data ->> 'lat')::float8), 4326)::geography
 where collection in ('locations', 'projects')
   and geom is null
   and (data ->> 'lat') ~ '^-?[0-9]+(\.[0-9]+)?$'
   and (data ->> 'lng') ~ '^-?[0-9]+(\.[0-9]+)?$';

-- Geographic search used by the map when a visitor searches a coordinate or
-- asks for the sites around a point.
create or replace function pancare_sites_near(lat float8, lng float8, radius_m float8 default 50000)
returns table (id uuid, collection text, name text, distance_m float8)
language sql stable as $$
  select c.id,
         c.collection,
         coalesce(c.data -> 'title' ->> 'en', c.data ->> 'name', c.data ->> 'slug'),
         st_distance(c.geom, st_setsrid(st_makepoint(lng, lat), 4326)::geography)::float8
    from content c
   where c.geom is not null
     and st_dwithin(c.geom, st_setsrid(st_makepoint(lng, lat), 4326)::geography, radius_m)
   order by 4 asc;
$$;

-- Sites linked to their project: the join the GIS panels read.
create or replace view pancare_project_sites as
  select l.id                                  as site_id,
         l.data ->> 'project_id'               as project_id,
         coalesce(p.data -> 'title' ->> 'en', p.data ->> 'slug') as project_title,
         coalesce(l.data -> 'name' ->> 'en', l.data ->> 'slug')  as site_name,
         l.data ->> 'state'                    as state,
         l.data ->> 'locality'                 as locality,
         (l.data ->> 'lat')::float8            as lat,
         (l.data ->> 'lng')::float8            as lng,
         l.geom
    from content l
    left join content p on p.id::text = l.data ->> 'project_id' and p.collection = 'projects'
   where l.collection = 'locations';
