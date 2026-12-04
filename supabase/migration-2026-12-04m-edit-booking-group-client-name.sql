-- Add the client name to the live calendar detail view without changing its existing column order.
create or replace view public.v_booking_day_detail as
select b.booking_date as day,
       b.id as booking_id,
       b.job_name,
       b.job_location,
       b.status,
       b.note,
       b.group_ref,
       m.id as member_id,
       coalesce(nullif(btrim(m.full_name), ''), m.code, 'ไม่ระบุชื่อ') as member_name,
       m.code as member_code,
       m.color_hue as member_hue,
       bi.id as booking_item_id,
       bi.item_type,
       bi.item_id,
       coalesce(nullif(btrim(v.item_name), ''), bi.item_type || ' id ' || bi.item_id) as item_name,
       v.stock as item_stock,
       bi.quantity,
       coalesce(bi.returned_quantity, 0) as returned_quantity,
       bi.note as item_note,
       b.client_name
  from public.bookings b
  left join public.members m on m.id = b.member_id
  left join public.booking_items bi on bi.booking_id = b.id
  left join public.v_item_stock v on v.item_type = bi.item_type and v.item_id = bi.item_id
 where b.status <> 'cancelled';
grant select on public.v_booking_day_detail to authenticated;

-- Editing one selected day updates the header and item list for every day in that booking group.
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
  if not public.is_admin() and v_booking.member_id is distinct from public.current_member_id() then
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
