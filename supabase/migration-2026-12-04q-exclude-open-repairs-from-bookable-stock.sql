-- Any fixture with an unresolved repair record is not bookable.
-- The public stock view remains the single inventory source used by the
-- availability functions and the booking trigger, so this applies server-side.
create unique index if not exists repair_records_one_open_per_fixture_code_idx
  on public.repair_records (fixture_id, lower(btrim(fixture_code)))
  where status <> 'repaired';

create or replace view public.v_item_stock as
 select 'fixture'::text as item_type,
        f.id as item_id,
        concat_ws(' '::text, nullif(btrim(f.brand), ''::text), nullif(btrim(f.model), ''::text)) as item_name,
        case when f.stock_count is null then null
             else greatest(f.stock_count - coalesce(r.damaged_count, 0), 0)::numeric
        end as stock,
        f.hidden as hidden,
        nullif(btrim(lower(f.type)), ''::text) as sub_type,
        nullif(btrim(f.category_key), ''::text) as category_key
   from public.fixtures f
   left join (
     select fixture_id, count(*)::numeric as damaged_count
       from public.repair_records
      where status <> 'repaired' and fixture_id is not null
      group by fixture_id
   ) r on r.fixture_id = f.id
union all
 select 'accessory'::text as item_type,
        a.id as item_id,
        nullif(btrim(a.name), ''::text) as item_name,
        public.parse_stock_text(a.stock) as stock,
        a.hidden as hidden,
        nullif(btrim(lower(a.category)), ''::text) as sub_type,
        nullif(btrim(a.category_key), ''::text) as category_key
   from public.accessories a;

grant select on public.v_item_stock to anon, authenticated;
