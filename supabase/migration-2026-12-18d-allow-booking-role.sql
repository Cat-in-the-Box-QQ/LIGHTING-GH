-- The booking role is a limited operational role separate from system admin.
-- Keep this constraint in sync with the role-aware RLS and booking guard migrations.

begin;

alter table public.members drop constraint if exists members_role_check;
alter table public.members add constraint members_role_check
  check (role in ('admin', 'booking', 'crew'));

commit;
