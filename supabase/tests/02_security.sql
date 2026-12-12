\set ON_ERROR_STOP on
\pset pager off
\set QUIET on

-- =========================================================================
-- TENANT ISOLATION
-- =========================================================================
do $$
declare v_a uuid; v_b uuid; n int;
begin
  select id into v_a from public.shops where name = 'Sri Lakshmi Textiles';
  select id into v_b from public.shops where name = 'Bengaluru Mobiles';

  -- Shop B's owner looks at the world.
  set local role authenticated;
  perform public.login_as('33333333-3333-3333-3333-333333333333');

  select count(*) into n from public.products where shop_id = v_a;
  perform public.assert(n = 0, 'another shop''s products are invisible');

  select count(*) into n from public.customers where shop_id = v_a;
  perform public.assert(n = 0, 'another shop''s customers are invisible');

  select count(*) into n from public.invoices where shop_id = v_a;
  perform public.assert(n = 0, 'another shop''s invoices are invisible');

  select count(*) into n from public.invoice_items where shop_id = v_a;
  perform public.assert(n = 0, 'another shop''s invoice lines are invisible');

  select count(*) into n from public.customer_ledger where shop_id = v_a;
  perform public.assert(n = 0, 'another shop''s khata is invisible');

  select count(*) into n from public.shops where id = v_a;
  perform public.assert(n = 0, 'another shop''s own record is invisible');

  select count(*) into n from public.products;
  perform public.assert(n = 0, 'an unfiltered SELECT leaks nothing across tenants');

  reset role;
end $$;

-- writing into someone else's shop
do $$
declare v_a uuid; ok boolean := false;
begin
  select id into v_a from public.shops where name = 'Sri Lakshmi Textiles';
  set local role authenticated;
  perform public.login_as('33333333-3333-3333-3333-333333333333');
  begin
    insert into public.products (shop_id, name, gst_rate) values (v_a, 'Smuggled', 5);
  exception when others then ok := true;
  end;
  reset role;
  perform public.assert(ok, 'a stranger cannot insert products into another shop');
end $$;

do $$
declare v_a uuid; ok boolean := false;
begin
  select id into v_a from public.shops where name = 'Sri Lakshmi Textiles';
  set local role authenticated;
  perform public.login_as('33333333-3333-3333-3333-333333333333');
  begin
    perform public.sync_offline_invoice(
      jsonb_build_object('shop_id', v_a, 'offline_temp_id','EVIL-1','grand_total',1),
      jsonb_build_array());
  exception when others then ok := true;
  end;
  reset role;
  perform public.assert(ok, 'sync_offline_invoice refuses a shop you do not belong to');
end $$;

-- =========================================================================
-- PRIVILEGE ESCALATION — the hole the review found
-- =========================================================================
do $$
declare v_a uuid; ok boolean := false;
begin
  select id into v_a from public.shops where name = 'Sri Lakshmi Textiles';
  set local role authenticated;
  perform public.login_as('44444444-4444-4444-4444-444444444444');  -- no shop at all
  begin
    insert into public.shop_members (shop_id, user_id, full_name, role)
    values (v_a, '44444444-4444-4444-4444-444444444444', 'Attacker', 'owner');
  exception when others then ok := true;
  end;
  reset role;
  perform public.assert(ok,
    'an outsider holding a shop UUID cannot insert themselves as its owner');
end $$;

do $$
declare v_a uuid; ok boolean := false;
begin
  select id into v_a from public.shops where name = 'Sri Lakshmi Textiles';
  set local role authenticated;
  perform public.login_as('22222222-2222-2222-2222-222222222222');  -- the cashier
  begin
    update public.shop_members set role = 'owner'
     where shop_id = v_a and user_id = '22222222-2222-2222-2222-222222222222';
  exception when others then ok := true;
  end;
  reset role;
  perform public.assert(
    ok or (select role from public.shop_members
            where shop_id = v_a and user_id='22222222-2222-2222-2222-222222222222') = 'cashier',
    'a cashier cannot promote themselves to owner');
end $$;

-- direct shop creation is closed; onboarding must go through create_shop()
do $$
declare ok boolean := false;
begin
  set local role authenticated;
  perform public.login_as('44444444-4444-4444-4444-444444444444');
  begin
    insert into public.shops (name, state_code, gst_mode) values ('Ghost Shop', '33', 'non_gst');
  exception when others then ok := true;
  end;
  reset role;
  perform public.assert(ok, 'a shop row cannot be inserted directly, only via create_shop()');
end $$;

-- =========================================================================
-- CASHIER RESTRICTIONS
-- =========================================================================
do $$
declare v_a uuid; ok boolean := false; n int;
begin
  select id into v_a from public.shops where name = 'Sri Lakshmi Textiles';
  set local role authenticated;
  perform public.login_as('22222222-2222-2222-2222-222222222222');

  -- stock edits
  begin
    update public.product_variants set stock_qty = 9999
     where id = 'bbbbbbbb-0000-0000-0000-000000000001';
  exception when others then ok := true;
  end;
  reset role;
  perform public.assert(
    ok or (select stock_qty from public.product_variants
            where id='bbbbbbbb-0000-0000-0000-000000000001') <> 9999,
    'a cashier cannot edit stock by hand');

  -- shop settings
  ok := false;
  set local role authenticated;
  perform public.login_as('22222222-2222-2222-2222-222222222222');
  begin
    update public.shops set name = 'Hacked' where id = v_a;
  exception when others then ok := true;
  end;
  reset role;
  perform public.assert(
    ok or (select name from public.shops where id = v_a) <> 'Hacked',
    'a cashier cannot change shop settings');

  -- GST reports
  set local role authenticated;
  perform public.login_as('22222222-2222-2222-2222-222222222222');
  select count(*) into n from public.gst_summary(v_a, '2026-01-01', '2027-12-31');
  reset role;
  perform public.assert(n = 0, 'gst_summary returns nothing to a cashier');

  -- invoice history: a cashier's view is their own shift, nobody else's
  set local role authenticated;
  perform public.login_as('22222222-2222-2222-2222-222222222222');
  select count(*) into n from public.invoices
   where shop_id = v_a and coalesce(cashier_name,'') <> 'Priya R';
  reset role;
  perform public.assert(n = 0, 'a cashier sees no bills made by anyone else');

  set local role authenticated;
  perform public.login_as('22222222-2222-2222-2222-222222222222');
  select count(*) into n from public.invoices
   where shop_id = v_a and billed_at::date <> current_date;
  reset role;
  perform public.assert(n = 0, 'a cashier sees no bills from earlier days');

  set local role authenticated;
  perform public.login_as('22222222-2222-2222-2222-222222222222');
  select count(*) into n from public.invoices where shop_id = v_a;
  reset role;
  perform public.assert(n = 2, 'a cashier does see their own bills from today');
end $$;

-- an owner does see everything
do $$
declare v_a uuid; n int;
begin
  select id into v_a from public.shops where name = 'Sri Lakshmi Textiles';
  set local role authenticated;
  perform public.login_as('11111111-1111-1111-1111-111111111111');
  select count(*) into n from public.invoices where shop_id = v_a;
  perform public.assert(n = 3, 'the owner sees the full invoice history');
  select count(*) into n from public.gst_summary(v_a, '2026-01-01', '2027-12-31');
  reset role;
  perform public.assert(n > 0, 'the owner gets GST figures');
end $$;

-- =========================================================================
-- SUBSCRIPTION ENFORCEMENT
-- =========================================================================
do $$
declare v_a uuid; ok boolean := false;
begin
  select id into v_a from public.shops where name = 'Sri Lakshmi Textiles';

  -- an owner must not be able to grant themselves a subscription
  set local role authenticated;
  perform public.login_as('11111111-1111-1111-1111-111111111111');
  update public.shops set subscription_status = 'active' where id = v_a;
  reset role;
  perform public.assert(
    (select subscription_status from public.shops where id = v_a) = 'trial',
    'an owner cannot change their own subscription status');

  -- nor rewind the invoice counter to re-use a number
  set local role authenticated;
  perform public.login_as('11111111-1111-1111-1111-111111111111');
  update public.shops set next_invoice_seq = 1 where id = v_a;
  reset role;
  perform public.assert(
    (select next_invoice_seq from public.shops where id = v_a) > 1,
    'an owner cannot rewind the invoice counter');

  -- the platform owner can
  set local role authenticated;
  perform public.login_as('55555555-5555-5555-5555-555555555555');
  perform public.admin_set_subscription(v_a, 'suspended');
  reset role;
  perform public.assert(
    (select subscription_status from public.shops where id = v_a) = 'suspended',
    'a platform admin can suspend a shop');

  -- and a suspended shop cannot bill
  set local role authenticated;
  perform public.login_as('11111111-1111-1111-1111-111111111111');
  begin
    perform public.sync_offline_invoice(
      jsonb_build_object('shop_id', v_a, 'offline_temp_id','AFTER-SUSPEND','grand_total',50),
      jsonb_build_array());
  exception when others then ok := true;
  end;
  reset role;
  perform public.assert(ok, 'billing stops while a shop is suspended');

  -- reactivating restores service
  set local role authenticated;
  perform public.login_as('55555555-5555-5555-5555-555555555555');
  perform public.admin_set_subscription(v_a, 'active');
  reset role;
  set local role authenticated;
  perform public.login_as('11111111-1111-1111-1111-111111111111');
  perform public.sync_offline_invoice(
    jsonb_build_object('shop_id', v_a, 'offline_temp_id','AFTER-RESUME','grand_total',50,
      'paid_amount',50,'payment_mode','cash','billed_at','2026-12-12T12:00:00+05:30'),
    jsonb_build_array());
  reset role;
  perform public.assert(
    (select count(*) from public.invoices where offline_temp_id='AFTER-RESUME') = 1,
    'billing resumes once the shop is reactivated');
end $$;

-- a tenant cannot award themselves platform powers
do $$
declare ok boolean := false;
begin
  set local role authenticated;
  perform public.login_as('11111111-1111-1111-1111-111111111111');
  begin
    perform public.admin_set_subscription(
      (select id from public.shops where name='Bengaluru Mobiles'), 'suspended');
  exception when others then ok := true;
  end;
  reset role;
  perform public.assert(ok, 'a shop owner cannot drive the platform console');
end $$;
