-- App-data restore from a browser-downloaded LIGHTING-GH JSON snapshot.
-- This does NOT restore auth.users/passwords, Supabase configuration, policies, functions,
-- Storage objects, or the GitHub-hosted website code.
-- Run only after reviewing this migration and testing it on a non-production project.

begin;

-- Durable server-side pre-restore snapshot: survives a failed browser download or tab close.
create table if not exists public.app_data_snapshots (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  created_by uuid not null references auth.users(id),
  snapshot jsonb not null,
  reason text not null default 'pre-restore'
);
alter table public.app_data_snapshots enable row level security;
drop policy if exists "admins read app data snapshots" on public.app_data_snapshots;
create policy "admins read app data snapshots" on public.app_data_snapshots
  for select to authenticated using (public.is_admin());
revoke all on public.app_data_snapshots from public, anon, authenticated;
grant select on public.app_data_snapshots to authenticated;

create or replace function public.restore_app_data_snapshot(p_snapshot jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_table text;
  v_sequence text;
  v_max_id bigint;
  v_snapshot_id uuid;
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'เฉพาะ admin เท่านั้นที่ Restore ข้อมูลได้' using errcode = '42501';
  end if;
  if p_snapshot is null
     or p_snapshot ->> 'format' <> 'lighting-gh-app-backup'
     or p_snapshot ->> 'version' is distinct from '1'
     or jsonb_typeof(p_snapshot -> 'tables') is distinct from 'object'
     or pg_column_size(p_snapshot) > 25000000 then
    raise exception 'ไฟล์ Backup ไม่ถูกต้องหรือมีขนาดเกิน 25 MB';
  end if;
  if jsonb_typeof(p_snapshot #> '{tables,fixtures}') is distinct from 'array'
     or jsonb_typeof(p_snapshot #> '{tables,accessories}') is distinct from 'array'
     or jsonb_typeof(p_snapshot #> '{tables,members}') is distinct from 'array'
     or jsonb_typeof(p_snapshot #> '{tables,item_categories}') is distinct from 'array'
     or jsonb_typeof(p_snapshot #> '{tables,bookings}') is distinct from 'array'
     or jsonb_typeof(p_snapshot #> '{tables,booking_items}') is distinct from 'array'
     or jsonb_typeof(p_snapshot #> '{tables,repair_records}') is distinct from 'array' then
    raise exception 'ไฟล์ Backup ขาดข้อมูลบางตาราง';
  end if;
  -- Keep the operator's current admin account active after the restore to avoid lockout.
  if not exists (
    select 1 from jsonb_array_elements(p_snapshot #> '{tables,members}') as m(row_data)
     where row_data ->> 'auth_uid' = auth.uid()::text
       and row_data ->> 'role' = 'admin'
       and row_data ->> 'active' = 'true'
  ) then
    raise exception 'Restore ถูกยกเลิก — ไฟล์นี้ไม่มีบัญชี admin ที่กำลังใช้งานอยู่';
  end if;

  -- Preserve a durable in-database snapshot before destructive writes.
  insert into public.app_data_snapshots (created_by, snapshot, reason)
  values (auth.uid(), jsonb_build_object(
    'format', 'lighting-gh-app-backup', 'version', 1,
    'createdAt', now(), 'app', 'LIGHTING-GH',
    'tables', jsonb_build_object(
      'fixtures', coalesce((select jsonb_agg(to_jsonb(t)) from public.fixtures t), '[]'::jsonb),
      'accessories', coalesce((select jsonb_agg(to_jsonb(t)) from public.accessories t), '[]'::jsonb),
      'members', coalesce((select jsonb_agg(to_jsonb(t)) from public.members t), '[]'::jsonb),
      'item_categories', coalesce((select jsonb_agg(to_jsonb(t)) from public.item_categories t), '[]'::jsonb),
      'bookings', coalesce((select jsonb_agg(to_jsonb(t)) from public.bookings t), '[]'::jsonb),
      'booking_items', coalesce((select jsonb_agg(to_jsonb(t)) from public.booking_items t), '[]'::jsonb),
      'repair_records', coalesce((select jsonb_agg(to_jsonb(t)) from public.repair_records t), '[]'::jsonb)
    )), 'pre-restore') returning id into v_snapshot_id;

  -- One SQL function call is one transaction: any constraint/trigger error rolls back all changes.
  truncate table public.booking_items, public.bookings, public.repair_records,
    public.fixtures, public.accessories, public.item_categories, public.members restart identity;

  insert into public.fixtures select * from jsonb_populate_recordset(null::public.fixtures, p_snapshot #> '{tables,fixtures}');
  insert into public.accessories select * from jsonb_populate_recordset(null::public.accessories, p_snapshot #> '{tables,accessories}');
  insert into public.item_categories select * from jsonb_populate_recordset(null::public.item_categories, p_snapshot #> '{tables,item_categories}');
  insert into public.members select * from jsonb_populate_recordset(null::public.members, p_snapshot #> '{tables,members}');
  insert into public.bookings select * from jsonb_populate_recordset(null::public.bookings, p_snapshot #> '{tables,bookings}');
  insert into public.booking_items select * from jsonb_populate_recordset(null::public.booking_items, p_snapshot #> '{tables,booking_items}');
  insert into public.repair_records select * from jsonb_populate_recordset(null::public.repair_records, p_snapshot #> '{tables,repair_records}');

  -- Explicit IDs do not advance identity sequences, so sync them before the next new row.
  foreach v_table in array array['fixtures','accessories','item_categories','repair_records'] loop
    v_sequence := pg_get_serial_sequence(format('public.%I', v_table), 'id');
    if v_sequence is not null then
      execute format('select max(id) from public.%I', v_table) into v_max_id;
      if v_max_id is null then
        perform setval(v_sequence::regclass, 1, false);
      else
        perform setval(v_sequence::regclass, v_max_id, true);
      end if;
    end if;
  end loop;

  return jsonb_build_object(
    'fixtures', (select count(*) from public.fixtures),
    'accessories', (select count(*) from public.accessories),
    'members', (select count(*) from public.members),
    'item_categories', (select count(*) from public.item_categories),
    'bookings', (select count(*) from public.bookings),
    'booking_items', (select count(*) from public.booking_items),
    'repair_records', (select count(*) from public.repair_records),
    'pre_restore_snapshot_id', v_snapshot_id
  );
end;
$$;

revoke all on function public.restore_app_data_snapshot(jsonb) from public, anon;
grant execute on function public.restore_app_data_snapshot(jsonb) to authenticated;

commit;
