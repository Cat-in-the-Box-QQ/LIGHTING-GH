-- Explicit admin-only hard delete for a historical reservation and all dates in its group.
create or replace function public.delete_booking_history(p_booking_id uuid)
returns integer
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_group_ref uuid;
  v_deleted integer;
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'เฉพาะผู้ดูแลระบบเท่านั้นที่ลบประวัติใบจองได้' using errcode = '42501';
  end if;
  select group_ref into v_group_ref from public.bookings where id = p_booking_id;
  if not found then return 0; end if;
  if v_group_ref is null then
    delete from public.bookings where id = p_booking_id;
  else
    delete from public.bookings where group_ref = v_group_ref;
  end if;
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;
revoke all on function public.delete_booking_history(uuid) from public, anon;
grant execute on function public.delete_booking_history(uuid) to authenticated;
