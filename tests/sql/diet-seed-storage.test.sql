-- Diet guard, seed_user, and the offer-letters bucket.
select test.login('a');
select test.fails(format('insert into public.quick_meals (name) values (%L)', n), 'P0001', 'diet refuses ' || n, 'DIET_FORBIDDEN')
from unnest(array['Chicken curry', 'BEEF', 'mutton biryani', 'lamb chops', 'goat curry', 'pork', 'bacon', 'ham sandwich', 'veal', 'venison',
  'turkey wrap', 'duck', 'sausages', 'pepperoni pizza', 'salami', 'prosciutto', 'keema pav', 'kheema', 'kozhi', 'koli', 'gosht', 'chorizo tacos', 'pancetta', 'brisket',
  'murgh makhani', 'steak', 'meatballs', 'hams', 'egg/ham', 'goat cheese and ham', 'vegan bowl with chicken',
  'vegan goat cheese chicken', 'tuna steak and beef steak']) n;
select test.fails($$insert into public.quick_meals (name, ingredients) values ('Wrap', '{roti,"Grilled Chicken"}')$$, 'P0001', 'diet checks ingredients', 'DIET_FORBIDDEN');
insert into public.quick_meals (name) select unnest(array['Masala omelette', 'boiled eggs', 'graham cracker', 'shamrock shake', 'hamburger bun', 'duckweed',
  'goat cheese salad', 'goat milk', 'goat''s cheese', 'goat’s milk', 'tuna steak', 'Salmon Steaks', 'fish steak', 'vegan chicken',
  'veggie meatballs', 'vegetarian sausage', 'plant-based beef', 'soy keema', 'mock duck', 'shrimp stir-fry', 'paneer bhurji']);
select test.eq(count(*)::int, 21, 'diet allows every permitted food') from public.quick_meals;
select test.fails($$update public.quick_meals set name = 'Chicken', edited_at = clock_timestamp()$$, 'P0001', 'diet checks updates', 'DIET_FORBIDDEN');
insert into public.meals (date, slot, description) values ('2027-01-01', 'lunch', 'chicken');
select test.ok(true, 'logged meals are not guarded');

create temp table seed as select '{
  "settings": [{"id":"50000000-0000-4000-8000-000000000001","protein_target_g":120}],
  "goals": [{"id":"50000000-0000-4000-8000-000000000002","key":"career","title":"Career","gated_by_offer":false,"status":"active"}],
  "habits": [{"id":"50000000-0000-4000-8000-000000000003","name":"Sleep","schedule":"daily"},{"id":"50000000-0000-4000-8000-000000000004","name":"Code","schedule":{"days":[1]}}],
  "quick_meals": [], "companies": [{"name":"Humanoid","tier":1}]}'::jsonb as j;
update seed set j = jsonb_set(j, '{companies,0,id}', '"50000000-0000-4000-8000-000000000005"');
select public.seed_user(j) from seed;
select test.ok(units = 'km' and protein_target_g = 120, 'seed keeps defaults for omitted columns') from public.settings;
update public.settings set protein_target_g = 99;
select public.seed_user(j) from seed;
select public.seed_user('{"goals":[{"key":"career","title":"Other device"}]}');
select test.eq((select count(*)::int from public.settings) + (select count(*)::int from public.goals) + (select count(*)::int from public.habits) + (select count(*)::int from public.companies), 5, 'seeding twice adds nothing');
select test.eq(protein_target_g, 99, 'seeding twice keeps edits') from public.settings;
select test.fails($$select public.seed_user('{"users":[{}]}')$$, '22023', 'seed refuses an unknown table');
select test.fails($$select public.seed_user('{"habits":[{"nam":"x"}]}')$$, '22023', 'seed refuses an unknown column');
select test.fails($$select public.seed_user('{"companies":[{"name":"x","user_id":"bbbbbbbb-0000-4000-8000-000000000002"}]}')$$, '42501', 'seed cannot write for another user');

reset role;
select test.ok(not public and file_size_limit = 15728640 and allowed_mime_types = array['application/pdf', 'image/png', 'image/jpeg'], 'the bucket is private and limited') from storage.buckets where id = 'offer-letters';
select test.login('a');
insert into storage.objects (bucket_id, name) values ('offer-letters', 'aaaaaaaa-0000-4000-8000-000000000001/o/letter.pdf');
select test.eq(count(*)::int, 1, 'a stores and reads a letter') from storage.objects where bucket_id = 'offer-letters';
select test.fails($$insert into storage.objects (bucket_id, name) values ('offer-letters', 'bbbbbbbb-0000-4000-8000-000000000002/o/x.pdf')$$, '42501', 'a cannot write in b''s folder');
select test.fails($$update storage.objects set name = 'bbbbbbbb-0000-4000-8000-000000000002/o/x.pdf'$$, '42501', 'a cannot move a letter to b''s folder');
select test.login('b');
select test.eq(count(*)::int, 0, 'b cannot read a''s letter') from storage.objects where bucket_id = 'offer-letters';
select test.eq(test.changed($$update storage.objects set name = 'bbbbbbbb-0000-4000-8000-000000000002/o/x.pdf'$$), 0::bigint, 'b cannot take a''s letter');
select test.login('anon');
select test.eq(count(*)::int, 0, 'anon cannot read letters') from storage.objects where bucket_id = 'offer-letters';
select test.fails($$insert into storage.objects (bucket_id, name) values ('offer-letters', 'aaaaaaaa-0000-4000-8000-000000000001/o/y.pdf')$$, '42501', 'anon cannot store letters');
