-- Prevent creating new bookings in the past for every authenticated role, including admins.
create or replace function public.reject_past_booking_date()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.booking_date < public.biz_today() then
    raise exception 'จองย้อนหลังไม่ได้ — วันนี้คือ %', public.biz_today();
  end if;
  return new;
end;
$$;

revoke all on function public.reject_past_booking_date() from public;

drop trigger if exists bookings_reject_past_date on public.bookings;
create trigger bookings_reject_past_date
  before insert on public.bookings
  for each row execute function public.reject_past_booking_date();
