-- Role booking: booking workflow and repair records without system-admin privileges.
-- Run after the current bookings, booking-series/finish, delete-history, and repair migrations.
-- This migration only grants booking/repair-specific access; it does not broaden is_admin().

begin;

create or replace function public.is_booking_manager()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.members m
     where m.auth_uid = auth.uid()
       and m.active = true
       and m.role in ('admin', 'booking')
  );
$$;
revoke all on function public.is_booking_manager() from public, anon;
grant execute on function public.is_booking_manager() to authenticated;

-- Booking staff can see every active member name/code for the booking roster.
drop policy if exists "members read own" on public.members;
drop policy if exists "members read own or admin" on public.members;
create policy "members read own or booking managers"
  on public.members for select to authenticated
  using (auth_uid = auth.uid() or public.is_admin() or public.is_booking_manager());

-- RLS scope for booking workflow. Guards/triggers still enforce stock and valid transitions.
drop policy if exists "bookings read own or admin" on public.bookings;
create policy "bookings read own or booking managers"
  on public.bookings for select to authenticated
  using (public.is_booking_manager() or created_by = auth.uid() or member_id = public.current_member_id());

drop policy if exists "member create own booking" on public.bookings;
create policy "member create own booking"
  on public.bookings for insert to authenticated
  with check (public.is_booking_manager() or member_id = public.current_member_id());

drop policy if exists "member update own booking" on public.bookings;
create policy "member update own booking"
  on public.bookings for update to authenticated
  using (public.is_booking_manager() or member_id = public.current_member_id())
  with check (public.is_booking_manager() or member_id = public.current_member_id());

drop policy if exists "admin delete bookings" on public.bookings;
create policy "booking managers delete bookings"
  on public.bookings for delete to authenticated using (public.is_booking_manager());

-- Preserve role-aware member roster in the UI; booking staff get read access only.
-- booking_items policies refer to bookings, whose select RLS is already role-aware.
drop policy if exists "booking_items read own" on public.booking_items;
create policy "booking_items read booking scope" on public.booking_items for select to authenticated
  using (exists (select 1 from public.bookings b where b.id = booking_id));
drop policy if exists "booking_items insert own reserved" on public.booking_items;
create policy "booking_items insert booking scope" on public.booking_items for insert to authenticated
  with check (exists (select 1 from public.bookings b where b.id = booking_id and
    (public.is_booking_manager() or (b.status = 'reserved' and b.member_id = public.current_member_id()))));
drop policy if exists "booking_items update own active booking" on public.booking_items;
create policy "booking_items update booking scope" on public.booking_items for update to authenticated
  using (exists (select 1 from public.bookings b where b.id = booking_id and
    (public.is_booking_manager() or (b.member_id = public.current_member_id() and b.status in ('reserved','checked_out','overdue')))))
  with check (exists (select 1 from public.bookings b where b.id = booking_id and
    (public.is_booking_manager() or (b.member_id = public.current_member_id() and b.status in ('reserved','checked_out','overdue')))));
drop policy if exists "booking_items delete own reserved" on public.booking_items;
create policy "booking_items delete booking scope" on public.booking_items for delete to authenticated
  using (exists (select 1 from public.bookings b where b.id = booking_id and
    (public.is_booking_manager() or (b.member_id = public.current_member_id() and b.status = 'reserved'))));

-- Completed and cancelled history can be hard-deleted only through the guarded RPC.
create or replace function public.delete_booking_history(p_booking_id uuid)
returns integer language plpgsql volatile security definer
set search_path = public, pg_temp
as $$
declare v_group_ref uuid; v_deleted integer;
begin
  if auth.uid() is null or not public.is_booking_manager() then
    raise exception 'ต้องมีสิทธิ์ booking หรือ admin จึงลบประวัติได้' using errcode = '42501';
  end if;
  select group_ref into v_group_ref from public.bookings where id = p_booking_id;
  if not found then return 0; end if;
  if v_group_ref is null then delete from public.bookings where id = p_booking_id;
  else delete from public.bookings where group_ref = v_group_ref;
  end if;
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;
revoke all on function public.delete_booking_history(uuid) from public, anon;
grant execute on function public.delete_booking_history(uuid) to authenticated;

-- Repair administration is limited to booking managers; read remains public as before.
drop policy if exists "repair team can create records" on public.repair_records;
create policy "booking managers create repair records" on public.repair_records for insert to authenticated
  with check (public.is_booking_manager());
drop policy if exists "repair team can update records" on public.repair_records;
create policy "booking managers update repair records" on public.repair_records for update to authenticated
  using (public.is_booking_manager()) with check (public.is_booking_manager());
grant select on public.repair_records to anon, authenticated;
grant insert, update on public.repair_records to authenticated;


-- Extend booking-only guards without changing the global admin predicate.
create or replace function public.booking_items_guard()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_date date;
  v_status text;
  v_owner uuid;
begin
  select b.booking_date, b.status, b.member_id
    into v_date, v_status, v_owner
    from public.bookings b where b.id = new.booking_id;

  if not found then
    raise exception 'ไม่พบใบจองนี้ — สร้างใบจองก่อน แล้วค่อยเพิ่มรายการของ';
  end if;
  if new.returned_quantity > new.quantity then
    raise exception 'จำนวนที่คืน (%) เกินจำนวนที่จอง (%)', new.returned_quantity, new.quantity;
  end if;

  -- crew เจ้าของใบจองยืนยันได้เฉพาะคืนครบทั้งรายการ ไม่อนุญาตให้ปล่อยสต็อกบางส่วน
  -- admin ยังคงจัดการจำนวนคืนบางส่วนได้ตามเดิม
  if tg_op = 'UPDATE' and not public.is_booking_manager() then
    if v_owner is distinct from public.current_member_id() then
      raise exception 'แก้ได้เฉพาะใบจองของตัวเอง';
    end if;
    if v_status <> 'reserved'
       and (new.quantity is distinct from old.quantity
            or new.item_type is distinct from old.item_type
            or new.item_id is distinct from old.item_id
            or new.note is distinct from old.note) then
      raise exception 'แก้รายการของที่จ่ายออกหรือค้างคืนแล้วไม่ได้ — ให้ admin ช่วยแก้';
    end if;
    if new.returned_quantity is distinct from old.returned_quantity
       and new.returned_quantity <> new.quantity then
      raise exception 'คืนของได้เฉพาะรายการของตัวเอง และต้องคืนครบจำนวน — หากคืนไม่ครบให้ admin ช่วยตรวจ';
    end if;
  end if;

  perform public.booking_check_stock(
    new.item_type, new.item_id,
    greatest(new.quantity - coalesce(new.returned_quantity, 0), 0),
    v_date, v_status, new.id, null);
  return new;
end;
$$;

-- Extend booking-only guards without changing the global admin predicate.
create or replace function public.bookings_guard()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_self uuid;
  v_active boolean;
  v_is_admin boolean;
  v_item record;
begin
  if v_uid is null then raise exception 'ต้อง login ก่อนจองอุปกรณ์'; end if;
  v_is_admin := public.is_booking_manager();
  select m.id, m.active into v_self, v_active from public.members m where m.auth_uid = v_uid;
  if v_self is null then raise exception 'ไม่พบบัญชีของคุณในตาราง members — ให้ admin เพิ่มรายชื่อก่อน'; end if;
  if v_active is not true then raise exception 'บัญชีของคุณถูกปิดใช้งานไว้ — จองอุปกรณ์ไม่ได้จนกว่า admin จะเปิดให้'; end if;
  if tg_op = 'INSERT' and new.created_by is null then new.created_by := v_uid; end if;

  if not v_is_admin then
    new.member_id := v_self;
    if coalesce(new.status, '') not in ('reserved', 'cancelled', 'completed') then
      raise exception 'สิทธิ์ crew ตั้งสถานะ "%" ไม่ได้ — การรับของ/ค้างคืนให้ admin เป็นผู้บันทึก', new.status;
    end if;
    if new.booking_date < public.biz_today() then
      raise exception 'จองย้อนหลังไม่ได้ — เลือกวันนี้หรือวันถัดไป (admin เท่านั้นที่บันทึกย้อนหลังได้)';
    end if;
    if tg_op = 'UPDATE' then new.created_by := old.created_by; end if;
  else
    if new.member_id is null then new.member_id := v_self; end if;
    select m.active into v_active from public.members m where m.id = new.member_id;
    if v_active is not true then raise exception 'บัญชีผู้จอง (member_id = %) ไม่มีอยู่จริงหรือถูกปิดใช้งานไว้', new.member_id; end if;
  end if;

  if nullif(btrim(coalesce(new.job_name, '')), '') is null then raise exception 'ต้องระบุชื่องาน (job_name) ทุกใบจอง'; end if;
  new.job_name := btrim(new.job_name);

  if not v_is_admin and new.status = 'completed' then
    if tg_op <> 'UPDATE' or old.member_id is distinct from v_self then raise exception 'จบงานได้เฉพาะใบจองของตัวเอง'; end if;
    if exists (select 1 from public.booking_items bi where bi.booking_id = new.id and bi.returned_quantity < bi.quantity) then
      raise exception 'ยังมีของที่ยังไม่คืนครบ — จบงานไม่ได้';
    end if;
  end if;

  if tg_op = 'UPDATE' and coalesce(new.status, '') not in ('cancelled', 'completed')
     and (old.booking_date is distinct from new.booking_date or old.status is distinct from new.status) then
    for v_item in
      select bi.item_type, bi.item_id, greatest(bi.quantity - coalesce(bi.returned_quantity, 0), 0) as qty
        from public.booking_items bi where bi.booking_id = new.id
    loop
      perform public.booking_check_stock(v_item.item_type, v_item.item_id, v_item.qty,
        new.booking_date, new.status, null, new.id);
    end loop;
  end if;
  return new;
end;
$$;

-- Extend booking-only guards without changing the global admin predicate.
create or replace function public.settle_booking(p_booking_id uuid)
returns integer
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_status text;
  v_lines integer := 0;
begin
  if auth.uid() is null or not public.is_booking_manager() then
    raise exception 'ต้องมีสิทธิ์ booking หรือ admin เพื่อบันทึกการคืนของได้' using errcode = '42501';
  end if;
  if p_booking_id is null then raise exception 'ต้องระบุ id ของใบจอง'; end if;
  select status into v_status from public.bookings where id = p_booking_id;
  if not found then raise exception 'ไม่พบใบจองนี้ (id = %)', p_booking_id; end if;
  if v_status = 'cancelled' then raise exception 'ใบจองนี้ถูกยกเลิกไปแล้ว — ไม่มีการจ่ายของ'; end if;
  update public.booking_items set returned_quantity = quantity
   where booking_id = p_booking_id and coalesce(returned_quantity, 0) < quantity;
  get diagnostics v_lines = row_count;
  update public.bookings set status = 'checked_out'
   where id = p_booking_id and status = 'overdue';
  return v_lines;
end;
$$;
revoke all on function public.settle_booking(uuid) from public, anon;
grant execute on function public.settle_booking(uuid) to authenticated;

create or replace function public.settle_booking_group(p_booking_id uuid)
returns integer
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_group_ref uuid;
  v_id uuid;
  v_total integer := 0;
begin
  if auth.uid() is null or not public.is_booking_manager() then
    raise exception 'ต้องมีสิทธิ์ booking หรือ admin เพื่อบันทึกการคืนของได้' using errcode = '42501';
  end if;
  select group_ref into v_group_ref from public.bookings where id = p_booking_id;
  if not found then raise exception 'ไม่พบใบจองนี้'; end if;
  if v_group_ref is null then return public.settle_booking(p_booking_id); end if;
  for v_id in select id from public.bookings where group_ref = v_group_ref and status <> 'cancelled' order by booking_date loop
    v_total := v_total + public.settle_booking(v_id);
  end loop;
  return v_total;
end;
$$;
revoke all on function public.settle_booking_group(uuid) from public, anon;
grant execute on function public.settle_booking_group(uuid) to authenticated;

create or replace function public.finish_booking(p_booking_id uuid)
returns integer
language plpgsql
volatile
set search_path = public, pg_temp
as $$
declare
  v_owner uuid;
  v_group uuid;
  v_ids uuid[];
  v_lines integer := 0;
begin
  if p_booking_id is null then raise exception 'ต้องระบุ id ของใบจอง'; end if;
  select member_id, group_ref into v_owner, v_group
    from public.bookings where id = p_booking_id;
  if not found then raise exception 'ไม่พบใบจองนี้'; end if;
  if not public.is_booking_manager() and v_owner is distinct from public.current_member_id() then
    raise exception 'จบงานได้เฉพาะใบจองของตัวเอง';
  end if;
  if v_group is null then v_ids := array[p_booking_id];
  else
    select array_agg(id) into v_ids from public.bookings
      where group_ref = v_group and member_id = v_owner and status <> 'cancelled';
  end if;
  if coalesce(cardinality(v_ids), 0) = 0 then raise exception 'ไม่พบวันที่ในชุดใบจองนี้'; end if;

  update public.booking_items
     set returned_quantity = quantity
   where booking_id = any(v_ids) and returned_quantity < quantity;
  get diagnostics v_lines = row_count;

  update public.bookings set status = 'completed'
   where id = any(v_ids) and status <> 'cancelled' and status <> 'completed';
  return v_lines;
end;
$$;


-- Include booking staff in the overdue queue; ordinary PostgreSQL views otherwise bypass table RLS.
create or replace view public.v_booking_stale as
with outstanding as (
  select bi.booking_id, count(*)::bigint as item_count,
         coalesce(sum(greatest(bi.quantity - coalesce(bi.returned_quantity, 0), 0)), 0)::integer as qty_outstanding
    from public.booking_items bi group by bi.booking_id
)
select b.id, b.booking_date, (public.biz_today() - b.booking_date) as days_past,
       b.status, b.job_name, m.code as member_code, m.full_name as member_name,
       coalesce(o.item_count, 0) as item_count, b.job_location,
       m.color_hue as member_hue, coalesce(o.qty_outstanding, 0) as qty_outstanding
  from public.bookings b
  left join public.members m on m.id = b.member_id
  left join outstanding o on o.booking_id = b.id
 where b.status in ('reserved', 'checked_out')
   and b.booking_date < public.biz_today()
   and coalesce(o.qty_outstanding, 0) > 0
   and public.is_booking_manager();
grant select on public.v_booking_stale to authenticated;

-- Keep the detail view scoped too (ordinary PostgreSQL views otherwise bypass table RLS).
create or replace view public.v_booking_day_detail as
select b.booking_date as day, b.id as booking_id, b.job_name, b.job_location,
       b.status, b.note, b.group_ref, m.id as member_id,
       coalesce(nullif(btrim(m.full_name), ''), m.code, 'ไม่ระบุชื่อ') as member_name,
       m.code as member_code, m.color_hue as member_hue,
       bi.id as booking_item_id, bi.item_type, bi.item_id,
       coalesce(nullif(btrim(v.item_name), ''), bi.item_type || ' id ' || bi.item_id) as item_name,
       v.stock as item_stock, bi.quantity, coalesce(bi.returned_quantity, 0) as returned_quantity,
       bi.note as item_note, b.client_name
  from public.bookings b
  left join public.members m on m.id = b.member_id
  left join public.booking_items bi on bi.booking_id = b.id
  left join public.v_item_stock v on v.item_type = bi.item_type and v.item_id = bi.item_id
 where b.status <> 'cancelled'
   and (public.is_booking_manager() or b.member_id = public.current_member_id());
grant select on public.v_booking_day_detail to authenticated;

-- Booking role may edit any booking sheet while crew remain limited to their own.
create or replace function public.edit_booking_sheet(
  p_booking_id uuid,
  p_job_name text,
  p_client_name text,
  p_job_location text,
  p_note text,
  p_items jsonb
)
returns uuid
language plpgsql
volatile
set search_path = public, pg_temp
as $$
declare
  v_booking public.bookings%rowtype;
  v_item jsonb;
  v_type text;
  v_id bigint;
  v_qty integer;
  v_target_ids uuid[];
  v_target_id uuid;
begin
  if auth.uid() is null then raise exception 'ต้องเข้าสู่ระบบก่อนแก้ไขใบจอง'; end if;
  select * into v_booking from public.bookings where id = p_booking_id for update;
  if not found then raise exception 'ไม่พบใบจองนี้'; end if;
  if not public.is_booking_manager() and v_booking.member_id is distinct from public.current_member_id() then
    raise exception 'แก้ไขได้เฉพาะใบจองของตัวเอง' using errcode = '42501';
  end if;
  if v_booking.status <> 'reserved' then raise exception 'แก้ไขได้เฉพาะใบจองสถานะจองไว้'; end if;
  if nullif(btrim(coalesce(p_job_name, '')), '') is null then raise exception 'ต้องระบุชื่องาน'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'ต้องมีรายการอุปกรณ์อย่างน้อย 1 รายการ';
  end if;

  if v_booking.group_ref is null then
    v_target_ids := array[v_booking.id];
  else
    select array_agg(id order by booking_date, id) into v_target_ids
      from public.bookings
     where group_ref = v_booking.group_ref
       and member_id = v_booking.member_id
       and status = 'reserved';
  end if;
  if coalesce(array_length(v_target_ids, 1), 0) = 0 then raise exception 'ไม่พบวันในใบจองนี้'; end if;
  if exists (select 1 from public.bookings where id = any(v_target_ids) and booking_date < public.biz_today()) then
    raise exception 'แก้ไขกลุ่มงานที่มีวันผ่านมาแล้วไม่ได้';
  end if;
  perform 1 from public.bookings where id = any(v_target_ids) order by booking_date, id for update;

  update public.bookings set
    job_name = btrim(p_job_name),
    client_name = nullif(btrim(coalesce(p_client_name, '')), ''),
    job_location = nullif(btrim(coalesce(p_job_location, '')), ''),
    note = nullif(btrim(coalesce(p_note, '')), '')
  where id = any(v_target_ids);
  delete from public.booking_items where booking_id = any(v_target_ids);

  foreach v_target_id in array v_target_ids loop
    for v_item in select value from jsonb_array_elements(p_items) loop
      v_type := case when lower(coalesce(v_item ->> 'item_type', '')) = 'accessory' then 'accessory' else 'fixture' end;
      if coalesce(v_item ->> 'item_id', '') !~ '^\d+$' then raise exception 'รหัสรายการไม่ถูกต้อง'; end if;
      v_id := (v_item ->> 'item_id')::bigint;
      v_qty := greatest(coalesce((v_item ->> 'quantity')::integer, 0), 0);
      if v_qty < 1 then raise exception 'จำนวนอุปกรณ์ต้องมากกว่า 0'; end if;
      insert into public.booking_items (booking_id, item_type, item_id, quantity, note)
      values (v_target_id, v_type, v_id, v_qty, nullif(btrim(coalesce(v_item ->> 'note', '')), ''));
    end loop;
  end loop;
  return p_booking_id;
end;
$$;
revoke all on function public.edit_booking_sheet(uuid, text, text, text, text, jsonb) from public, anon;
grant execute on function public.edit_booking_sheet(uuid, text, text, text, text, jsonb) to authenticated;

commit;
