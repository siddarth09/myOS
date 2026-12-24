-- The trek moves to December 2027, after the half marathon on November 7.
alter table public.treks alter column window_start set default '2027-12-01';
alter table public.treks alter column window_end set default '2027-12-31';
