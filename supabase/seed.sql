-- Sample data for demos and discovery interviews (not real vendors or prices)
with p as (insert into public.properties (name) values ('Demo Property') returning id),
d as (
  insert into public.departments (property_id, name, monthly_budget)
  select p.id, x.name, x.budget from p, (values
    ('Housekeeping', 3000), ('Kitchen', 4000), ('Engineering', 2500),
    ('Front desk', 800), ('Lobby café', 1200)) as x(name, budget)
  returning id, name, property_id
),
v as (
  insert into public.vendors (property_id, name, email)
  select p.id, x.name, null from p, (values
    ('Janitorial vendor'), ('Paper goods vendor'), ('Amenities vendor'), ('Dairy vendor')) as x(name)
  returning id, name, property_id
),
i as (
  insert into public.items (property_id, name, unit, vendor_id, last_price)
  select v.property_id, x.name, x.unit, v.id, x.price
  from (values
    ('Nitrile gloves, L', 'box', 'Janitorial vendor', 18.40),
    ('Glass cleaner, 1 gal', 'jug', 'Janitorial vendor', 9.80),
    ('Bleach, 1 gal', 'jug', 'Janitorial vendor', 6.20),
    ('Bleach wipes', 'tub', 'Janitorial vendor', 7.50),
    ('Toilet paper, 2-ply', 'case', 'Paper goods vendor', 21.50),
    ('Paper towels', 'case', 'Paper goods vendor', 28.00),
    ('Bath amenity kits', 'case', 'Amenities vendor', 42.00),
    ('Skim milk', 'half gallon', 'Dairy vendor', 3.40),
    ('Nonfat milk', 'half gallon', 'Dairy vendor', 3.40),
    ('Whole milk', 'half gallon', 'Dairy vendor', 3.60),
    ('Half & half', 'quart', 'Dairy vendor', 4.20),
    ('Oat milk', 'half gallon', 'Dairy vendor', 4.80)
  ) as x(name, unit, vendor, price)
  join v on v.name = x.vendor
  returning id, name, property_id
),
l as (
  insert into public.locations (property_id, department_id, name, auto_approve)
  select d.property_id, d.id, 'Lobby café fridge', true from d where d.name = 'Lobby café'
  returning id
)
insert into public.par_levels (location_id, item_id, par, position)
select l.id, i.id, x.par, x.pos
from l, (values ('Skim milk', 3, 1), ('Nonfat milk', 3, 2), ('Whole milk', 3, 3),
                ('Half & half', 2, 4), ('Oat milk', 2, 5)) as x(name, par, pos)
join i on i.name = x.name;
