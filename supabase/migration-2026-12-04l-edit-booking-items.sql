-- Atomically replace the item list for one selected booking date.
-- A multi-date sheet is represented by group_ref; this edits only the selected day's booking row.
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
  v_lines integer := 0;
begin
  if auth.uid() is null then raise exception 'ต้องเข้าสู่ระบบก่อนแก้ไขใบจอง'; end if;
  select * into v_booking from public.bookings where id = p_booking_id for update;
  if not found then raise exception 'ไม่พบใบจองนี้'; end if;
  if not public.is_admin() and v_booking.member_id is distinct from public.current_member_id() then
    raise exception 'แก้ไขได้เฉพาะใบจองของตัวเอง' using errcode = '42501';
  end if;
  if v_booking.status <> 'reserved' then raise exception 'แก้ไขได้เฉพาะใบจองสถานะจองไว้'; end if;
  if v_booking.booking_date < public.biz_today() then raise exception 'จองย้อนหลังไม่ได้ — วันนี้คือ %', public.biz_today(); end if;
  if nullif(btrim(coalesce(p_job_name, '')), '') is null then raise exception 'ต้องระบุชื่องาน'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'ต้องมีรายการอุปกรณ์อย่างน้อย 1 รายการ';
  end if;

  update public.bookings set
    job_name = btrim(p_job_name),
    client_name = nullif(btrim(coalesce(p_client_name, '')), ''),
    job_location = nullif(btrim(coalesce(p_job_location, '')), ''),
    note = nullif(btrim(coalesce(p_note, '')), '')
  where id = p_booking_id;

  -- Replace the list in the same transaction. booking_items_guard rechecks stock
  -- for each insert; any failure rolls the header and item changes back together.
  delete from public.booking_items where booking_id = p_booking_id;
  for v_item in select value from jsonb_array_elements(p_items) loop
    v_type := case when lower(coalesce(v_item ->> 'item_type', '')) = 'accessory' then 'accessory' else 'fixture' end;
    if coalesce(v_item ->> 'item_id', '') !~ '^\d+$' then raise exception 'รหัสรายการไม่ถูกต้อง'; end if;
    v_id := (v_item ->> 'item_id')::bigint;
    v_qty := greatest(coalesce((v_item ->> 'quantity')::integer, 0), 0);
    if v_qty < 1 then raise exception 'จำนวนอุปกรณ์ต้องมากกว่า 0'; end if;
    insert into public.booking_items (booking_id, item_type, item_id, quantity, note)
    values (p_booking_id, v_type, v_id, v_qty, nullif(btrim(coalesce(v_item ->> 'note', '')), ''));
    v_lines := v_lines + 1;
  end loop;
  return p_booking_id;
end;
$$;
revoke all on function public.edit_booking_sheet(uuid, text, text, text, text, jsonb) from public, anon;
grant execute on function public.edit_booking_sheet(uuid, text, text, text, text, jsonb) to authenticated;
