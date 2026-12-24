-- Diet guard (CLAUDE.md 5.6). The word list and exceptions mirror js/core/diet-guard.js exactly.
-- Logged meals are not guarded; only quick meals, which the app suggests.

create function private.has_forbidden_food(p_text text) returns boolean
language sql immutable set search_path = '' as $$
  with list(words) as (
    values ('(chicken|beef|mutton|lamb|goat|pork|bacon|ham|veal|venison|turkey|duck|sausage|pepperoni|salami'
      || '|prosciutto|keema|kheema|kozhi|koli|gosht|murgh|steak|meatball|chorizo|pancetta|brisket|pastrami|kielbasa|bison|quail|poultry)(s|es)?')
  )
  select regexp_replace(
    -- Curly apostrophes come from phone keyboards.
    replace(lower(coalesce(p_text, '')), U&'\2019', ''''),
    -- The replacement is a separator, so removing an exception cannot join its neighbours into one.
    '\y(goat(''s)?\s+(cheese|milk)s?|(tuna|salmon|fish)\s+steaks?|(vegan|veggie|vegetarian|plant-based|soy|mock)\s+'
      || words || ')\y', '|', 'g'
  ) ~ ('\y' || words || '\y')
  from list;
$$;

create function private.guard_quick_meal() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_item text;
begin
  foreach v_item in array array_append(new.ingredients, new.name) loop
    if private.has_forbidden_food(v_item) then
      raise exception '"%" is not on your diet, so it cannot be a quick meal.', v_item
        using errcode = 'P0001', hint = 'DIET_FORBIDDEN';
    end if;
  end loop;
  return new;
end $$;

create trigger t30_diet before insert or update on public.quick_meals
  for each row execute function private.guard_quick_meal();
