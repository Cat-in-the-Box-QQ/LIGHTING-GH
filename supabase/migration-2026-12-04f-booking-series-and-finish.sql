-- รอบ 22: ใบงานเลือกวันที่แยกกันได้ + เจ้าของยืนยันจบงาน
--
-- หลักการ: bookings หนึ่งแถวต่อหนึ่งวัน (ของเดิมยังอ่านได้เหมือนเดิม)
-- งานเดียวหลายวันใช้ group_ref UUID เดียวกัน; booking_items ของแต่ละวันใช้รายการ/จำนวนชุดเดียวกัน
-- วันที่ที่ไม่ได้เลือกจะไม่ถูกจอง จึงรองรับทั้งวันติดกันและเว้นวัน
--
-- รันหลัง migration-2026-11-13e-booking-admin.sql

begin;

-- completed = เจ้าของใบจองกดจบงานและยืนยันว่าของกลับครบแล้ว
alter table public.bookings drop constraint if exists bookings_status_check;
alter table public.bookings add constraint bookings_status_check
  check (status in ('reserved', 'checked_out', 'overdue', 'cancelled', 'completed'));

-- ให้เจ้าของอัปเดตรายการของตัวเองได้ในช่วงที่ยังมีของค้าง
-- Trigger ด้านล่างจำกัดการเปลี่ยน returned_quantity ของ crew ให้เป็น "คืนครบทั้งรายการ" เท่านั้น
drop policy if exists "booking_items update own reserved" on public.booking_items;
create policy "booking_items update own active booking"
  on public.booking_items for update to authenticated
  using (
    public.is_admin()
    or exists (
      select 1 from public.bookings b
       where b.id = booking_id
         and b.member_id = public.current_member_id()
         and b.status in ('reserved', 'checked_out', 'overdue')
    )
  )
  with check (
    public.is_admin()
    or exists (
      select 1 from public.bookings b
       where b.id = booking_id
         and b.member_id = public.current_member_id()
         and b.status in ('reserved', 'checked_out', 'overdue')
    )
  );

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
  if tg_op = 'UPDATE' and not public.is_admin() then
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
  v_is_admin := public.is_admin();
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

create or replace function public.create_booking_series(
  p_job_name text,
  p_job_location text,
  p_booking_dates date[],
  p_note text,
  p_items jsonb
)
returns uuid
language plpgsql
volatile
set search_path = public, pg_temp
as $$
declare
  v_group uuid := gen_random_uuid();
  v_date date;
  v_id uuid;
  v_count integer;
begin
  if public.current_member_id() is null then
    raise exception 'ต้อง sign in ก่อนจองอุปกรณ์ — และบัญชีของคุณต้องมีอยู่ในตาราง members';
  end if;
  if p_booking_dates is null or cardinality(p_booking_dates) < 2 then
    raise exception 'เลือกวันที่อย่างน้อย 2 วันสำหรับใบจองหลายวัน';
  end if;
  if cardinality(p_booking_dates) > 45 then
    raise exception 'เลือกวันได้ไม่เกิน 45 วันต่อใบงาน';
  end if;
  select count(distinct d) into v_count from unnest(p_booking_dates) d where d is not null;
  if v_count <> cardinality(p_booking_dates) then
    raise exception 'วันที่ว่างหรือวันที่ซ้ำ — ตรวจรายการวันที่แล้วลองใหม่';
  end if;
  for v_date in select distinct d from unnest(p_booking_dates) as dates(d) order by d loop
    v_id := public.create_booking(p_job_name, p_job_location, v_date, p_note, p_items);
    update public.bookings set group_ref = v_group where id = v_id;
  end loop;
  return v_group;
end;
$$;
revoke all on function public.create_booking_series(text, text, date[], text, jsonb) from public;
grant execute on function public.create_booking_series(text, text, date[], text, jsonb) to authenticated;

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
  if not public.is_admin() and v_owner is distinct from public.current_member_id() then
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
revoke all on function public.finish_booking(uuid) from public;
grant execute on function public.finish_booking(uuid) to authenticated;

comment on function public.create_booking_series(text,text,date[],text,jsonb) is
  'สร้างใบจองหลายวันที่เลือกแยกกันเป็นหลาย bookings ใน transaction เดียว โดยแชร์ group_ref';
comment on function public.finish_booking(uuid) is
  'เจ้าของหรือ admin ยืนยันจบงาน; คืนครบทุกบรรทัดในชุด booking ที่แชร์ group_ref แล้วตั้ง completed';

commit;
