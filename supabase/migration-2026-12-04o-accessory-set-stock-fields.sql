-- Add accessory pack-size and note fields used by the accessories editor.
-- Safe to run more than once.
alter table public.accessories add column if not exists units_per_set bigint;
alter table public.accessories add column if not exists stock_note text;

-- Per-fixture quantities for accessories included when adding or booking a fixture set.
alter table public.fixtures add column if not exists accessory_set_contents jsonb not null default '[]'::jsonb;
