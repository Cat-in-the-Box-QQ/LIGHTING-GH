-- Move color assignment from members to admins only.
-- The prior self-service function was only able to update the caller's color.
drop function if exists public.set_my_member_color(integer);

create or replace function public.admin_set_member_color(
  p_member_id uuid,
  p_color_hue integer
)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_color_hue integer;
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'เฉพาะผู้ดูแลระบบเท่านั้นที่กำหนดสีสมาชิกได้' using errcode = '42501';
  end if;

  if p_member_id is null then
    raise exception 'ต้องระบุสมาชิกที่ต้องการกำหนดสี' using errcode = '22023';
  end if;

  if p_color_hue is null or p_color_hue < 0 or p_color_hue > 359 then
    raise exception 'ค่าสีต้องอยู่ระหว่าง 0 ถึง 359' using errcode = '22023';
  end if;

  update public.members
     set color_hue = p_color_hue
   where id = p_member_id
   returning color_hue into v_color_hue;

  if not found then
    raise exception 'ไม่พบสมาชิกที่ต้องการกำหนดสี' using errcode = 'P0002';
  end if;

  return v_color_hue;
end;
$$;

revoke all on function public.admin_set_member_color(uuid, integer) from public, anon;
grant execute on function public.admin_set_member_color(uuid, integer) to authenticated;

comment on function public.admin_set_member_color(uuid, integer) is
  'Admin-only assignment of members.color_hue; direct member writes remain protected by RLS.';
