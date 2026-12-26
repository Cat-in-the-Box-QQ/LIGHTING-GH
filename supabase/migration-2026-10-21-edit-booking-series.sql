-- Add dates/items to an existing multi-day booking while preserving its group_ref.
-- Existing reserved dates are immutable in this editor (additional dates are allowed).
begin;

create or replace function public.edit_booking_series(
  p_booking_id uuid,
  p_booking_dates date[],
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
  v_group_ref uuid;
  v_keep_group boolean;
  v_date date;
  v_existing_id uuid;
  v_item jsonb;
  v_type text;
  v_id bigint;
  v_qty integer;
  v_count integer;
begin
  if auth.uid() is null then raise exception 'ต้องเข้าสู่ระบบก่อนแก้ไขใบจอง'; end if;
  select * into v_booking from public.bookings where id = p_booking_id for update;
  if not found then raise exception 'ไม่พบใบจองนี้'; end if;
  if not public.is_booking_manager() and v_booking.member_id is distinct from public.current_member_id() then
    raise exception 'แก้ไขได้เฉพาะใบจองของตัวเอง' using errcode = '42501';
  end if;
  if v_booking.status <> 'reserved' then raise exception 'แก้ไขได้เฉพาะใบจองสถานะจองไว้'; end if;
  if v_booking.booking_date < public.biz_today() then raise exception 'จองย้อนหลังไม่ได้ — วันนี้คือ %', public.biz_today(); end if;
  if nullif(btrim(coalesce(p_job_name, '')), '') is null then raise exception 'ต้องระบุชื่องาน'; end if;
  if p_booking_dates is null or cardinality(p_booking_dates) < 1 or cardinality(p_booking_dates) > 45 then
    raise exception 'เลือกวันได้ 1–45 วันต่อใบงาน';
  end if;
  select count(distinct d) into v_count from unnest(p_booking_dates) as dates(d) where d is not null;
  if v_count <> cardinality(p_booking_dates) then raise exception 'วันที่ว่างหรือซ้ำ — ตรวจวันแล้วลองใหม่'; end if;
  if exists (select 1 from unnest(p_booking_dates) as dates(d) where d < public.biz_today()) then
    raise exception 'จองย้อนหลังไม่ได้ — วันนี้คือ %', public.biz_today();
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'ต้องมีรายการอุปกรณ์อย่างน้อย 1 รายการ';
  end if;

  v_group_ref := coalesce(v_booking.group_ref, v_booking.id);
  v_keep_group := v_booking.group_ref is not null or cardinality(p_booking_dates) > 1;
  perform pg_advisory_xact_lock(hashtext('booking-series:' || v_group_ref::text));

  -- All currently active dates must remain selected. This flow adds days without silently
  -- cancelling old ones; removing dates remains an explicit cancel operation.
  if v_booking.group_ref is null then
    if v_booking.booking_date <> all(p_booking_dates) then
      raise exception 'วันเดิมของใบจองต้องอยู่ในรายการ — ยกเลิกวันเดิมจากหน้าปฏิทินแยกต่างหาก';
    end if;
  elsif exists (
    select 1 from public.bookings b
     where b.group_ref = v_booking.group_ref
       and b.status = 'reserved'
       and b.booking_date >= public.biz_today()
       and not (b.booking_date = any(p_booking_dates))
  ) then
    raise exception 'วันเดิมของใบงานต้องอยู่ในรายการ — เพิ่มวันใหม่ได้โดยไม่เอาวันเดิมออก';
  end if;

  -- Lock existing dates before replacing their item lists.
  for v_existing_id in
    select b.id from public.bookings b
     where (b.id = p_booking_id or (v_booking.group_ref is not null and b.group_ref = v_booking.group_ref))
       and b.status = 'reserved'
     order by b.booking_date, b.id
     for update
  loop
    null;
  end loop;

  foreach v_date in array p_booking_dates loop
    if v_booking.group_ref is null then
      select b.id into v_existing_id from public.bookings b
       where b.id = p_booking_id and b.booking_date = v_date and b.status = 'reserved'
       for update;
    else
      select b.id into v_existing_id from public.bookings b
       where b.group_ref = v_booking.group_ref and b.booking_date = v_date and b.status = 'reserved'
       order by b.created_at, b.id limit 1
       for update;
    end if;

    if v_existing_id is null then
      insert into public.bookings
        (member_id, booking_date, job_name, client_name, job_location, status, note, group_ref)
      values
        (v_booking.member_id, v_date, btrim(p_job_name), nullif(btrim(coalesce(p_client_name, '')), ''),
         nullif(btrim(coalesce(p_job_location, '')), ''), 'reserved',
         nullif(btrim(coalesce(p_note, '')), ''), case when v_keep_group then v_group_ref else null end)
      returning id into v_existing_id;
    else
      update public.bookings set
        job_name = btrim(p_job_name),
        client_name = nullif(btrim(coalesce(p_client_name, '')), ''),
        job_location = nullif(btrim(coalesce(p_job_location, '')), ''),
        note = nullif(btrim(coalesce(p_note, '')), ''),
        group_ref = case when v_keep_group then v_group_ref else null end
       where id = v_existing_id;
      delete from public.booking_items where booking_id = v_existing_id;
    end if;

    for v_item in select value from jsonb_array_elements(p_items) loop
      v_type := lower(coalesce(v_item ->> 'item_type', ''));
      if v_type not in ('fixture', 'accessory') then raise exception 'ชนิดรายการไม่ถูกต้อง'; end if;
      if coalesce(v_item ->> 'item_id', '') !~ '^\d+$' then raise exception 'รหัสรายการไม่ถูกต้อง'; end if;
      v_id := (v_item ->> 'item_id')::bigint;
      v_qty := greatest(coalesce((v_item ->> 'quantity')::integer, 0), 0);
      if v_qty < 1 then raise exception 'จำนวนอุปกรณ์ต้องมากกว่า 0'; end if;
      insert into public.booking_items (booking_id, item_type, item_id, quantity, note)
      values (v_existing_id, v_type, v_id, v_qty, nullif(btrim(coalesce(v_item ->> 'note', '')), ''));
    end loop;
  end loop;
  return v_group_ref;
end;
$$;

revoke all on function public.edit_booking_series(uuid, date[], text, text, text, text, jsonb) from public, anon;
grant execute on function public.edit_booking_series(uuid, date[], text, text, text, text, jsonb) to authenticated;
comment on function public.edit_booking_series(uuid, date[], text, text, text, text, jsonb) is
  'Atomically replace item details and add selected dates to the same existing booking group.';

commit;
