-- Remove redundant legacy admin_users policies on inventory tables.
-- The current canonical admin policy is "admin write fixtures/accessories"
-- and checks public.is_admin() against active members.role = 'admin'.
-- This migration deliberately leaves admin_users data/table untouched.

begin;

drop policy if exists "admin can delete fixtures" on public.fixtures;
drop policy if exists "admin can insert fixtures" on public.fixtures;
drop policy if exists "admin can update fixtures" on public.fixtures;
drop policy if exists "admin can delete accessories" on public.accessories;
drop policy if exists "admin can insert accessories" on public.accessories;
drop policy if exists "admin can update accessories" on public.accessories;

commit;
