-- Settle every date in a multi-date booking as one admin action.
create or replace function public.settle_booking_group(p_booking_id uuid)
returns integer
language plpgsql
volatile
set search_path = public, pg_temp
as $$
declare
  v_group_ref uuid;
  v_id uuid;
  v_total integer := 0;
begin
  if not public.is_admin() then
    raise exception 'เฉพาะ admin เท่านั้นที่บันทึกการคืนของได้' using errcode = '42501';
  end if;
  select group_ref into v_group_ref from public.bookings where id = p_booking_id;
  if not found then raise exception 'ไม่พบใบจองนี้'; end if;
  if v_group_ref is null then
    return public.settle_booking(p_booking_id);
  end if;
  for v_id in select id from public.bookings where group_ref = v_group_ref and status <> 'cancelled' order by booking_date loop
    v_total := v_total + public.settle_booking(v_id);
  end loop;
  return v_total;
end;
$$;
revoke all on function public.settle_booking_group(uuid) from public, anon;
grant execute on function public.settle_booking_group(uuid) to authenticated;
