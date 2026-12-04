-- Add optional client/customer name to booking sheets.
alter table public.bookings
  add column if not exists client_name text;

comment on column public.bookings.client_name is
  'Optional client/customer name associated with the booking sheet or multi-date group';
