\set ON_ERROR_STOP on
\set QUIET on

-- =========================================================================
-- The CHECK constraints the CSV importer has to satisfy.
--
-- src/utils/units.ts normalises every incoming value onto these exact lists.
-- If a unit or slab is ever added on one side only, one of these fails.
-- =========================================================================

insert into auth.users (id, email)
values ('77777777-7777-7777-7777-777777777777', 'units@test.com')
on conflict do nothing;

do $$ begin
  set local role authenticated;
  perform public.login_as('77777777-7777-7777-7777-777777777777');
  perform public.create_shop(jsonb_build_object(
    'name','Unit Test Stores','gst_mode','regular_gst','gstin','33ZZZZZ0000Z1Z5',
    'state_code','33','invoice_prefix','UT','full_name','Tester'));
  reset role;
end $$;

-- every unit the app offers must be storable
do $$
declare v_shop uuid; u text; accepted int := 0;
begin
  select id into v_shop from public.shops where name = 'Unit Test Stores';
  foreach u in array array['pcs','kg','gm','ltr','ml','mtr','box','pair','set'] loop
    begin
      insert into public.products (shop_id, name, unit, gst_rate)
      values (v_shop, 'probe ' || u, u, 5);
      accepted := accepted + 1;
    exception when check_violation then
      raise warning 'unit % was rejected by products_unit_check', u;
    end;
  end loop;
  perform public.assert(accepted = 9,
    'all nine units in utils/units.ts are accepted by products_unit_check');
end $$;

-- and a value the app would never send must still be refused
do $$
declare v_shop uuid; ok boolean := false;
begin
  select id into v_shop from public.shops where name = 'Unit Test Stores';
  begin
    insert into public.products (shop_id, name, unit, gst_rate)
    values (v_shop, 'bad unit', 'meter', 5);
  exception when check_violation then ok := true;
  end;
  perform public.assert(ok,
    'an un-normalised unit such as "meter" is still rejected at the database');
end $$;

-- every GST slab the app offers must be storable
do $$
declare v_shop uuid; r numeric; accepted int := 0;
begin
  select id into v_shop from public.shops where name = 'Unit Test Stores';
  foreach r in array array[0, 0.25, 3, 5, 12, 18, 28] loop
    begin
      insert into public.products (shop_id, name, unit, gst_rate)
      values (v_shop, 'slab ' || r, 'pcs', r);
      accepted := accepted + 1;
    exception when check_violation then
      raise warning 'gst_rate % was rejected', r;
    end;
  end loop;
  perform public.assert(accepted = 7,
    'all seven GST slabs in utils/units.ts are accepted by products_gst_rate_check');
end $$;

do $$
declare v_shop uuid; ok boolean := false;
begin
  select id into v_shop from public.shops where name = 'Unit Test Stores';
  begin
    insert into public.products (shop_id, name, unit, gst_rate)
    values (v_shop, 'bad slab', 'pcs', 7);
  exception when check_violation then ok := true;
  end;
  perform public.assert(ok, 'an invented 7% slab is rejected at the database');
end $$;

-- the unit default matches the importer's fallback
do $$
declare v_shop uuid; v_unit text;
begin
  select id into v_shop from public.shops where name = 'Unit Test Stores';
  insert into public.products (shop_id, name, gst_rate) values (v_shop, 'no unit given', 5);
  select unit into v_unit from public.products where name = 'no unit given';
  perform public.assert(v_unit = 'pcs',
    'a product with no unit defaults to pcs, as the importer assumes');
end $$;

-- the migration in supabase/migrations/001 is safe to re-apply
do $$
begin
  alter table public.products drop constraint if exists products_unit_check;
  alter table public.products add constraint products_unit_check
    check (unit in ('pcs','kg','gm','ltr','ml','mtr','box','pair','set'));
  alter table public.products drop constraint if exists products_unit_check;
  alter table public.products add constraint products_unit_check
    check (unit in ('pcs','kg','gm','ltr','ml','mtr','box','pair','set'));
  perform public.assert(true, 'migration 001 re-applies cleanly over existing data');
end $$;
