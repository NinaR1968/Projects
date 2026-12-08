-- M9: mark one account as the admin (ARCHITECTURE 4.5, ADR-19). Run in the Supabase SQL Editor by the product owner.
-- 1. Replace the address below with the email of your Google account.
-- 2. The account must already have a profile (the wizard was filled in). If not, nothing changes:
--    the query then returns no row, and you sign in, fill in the wizard, and run it again.
-- The query only changes one value in one row. It does not change the table structure.

update public.profiles
set role = 'admin'
where id = (select id from auth.users where lower(email) = lower('YOUR-EMAIL@gmail.com'))
returning id, role;

-- To undo (back to a regular user):
-- update public.profiles set role = 'user'
-- where id = (select id from auth.users where lower(email) = lower('YOUR-EMAIL@gmail.com'))
-- returning id, role;
