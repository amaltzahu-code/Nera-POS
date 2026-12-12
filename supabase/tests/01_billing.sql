\set ON_ERROR_STOP on
\pset pager off
\set QUIET on

create or replace function public.assert(ok boolean, label text) returns void
language plpgsql as $$
begin
  if ok then raise notice 'PASS  %', label;
  else raise exception 'FAIL  %', label;
  end if;
end;
$$;

-- ---------------------------------------------------------------- fixtures
insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'owner@a.com'),
  ('22222222-2222-2222-2222-222222222222', 'cashier@a.com'),
  ('33333333-3333-3333-3333-333333333333', 'owner@b.com'),
  ('44444444-4444-4444-4444-444444444444', 'attacker@x.com'),
  ('55555555-5555-5555-5555-555555555555', 'platform@nera.com');

insert into public.platform_admins (user_id, note)
values ('55555555-5555-5555-5555-555555555555', 'founder');

-- =========================================================================
-- 1. ONBOARDING
-- =========================================================================
set role authenticated;
select public.login_as('11111111-1111-1111-1111-111111111111');
select public.create_shop(jsonb_build_object(
  'name','Sri Lakshmi Textiles','category','apparel','gst_mode','regular_gst',
  'gstin','33AAAAA0000A1Z5','state_code','33','phone','9876543210',
  'invoice_prefix','INV','print_format','80mm','full_name','Suresh Kumar'
)) \gset shopA_
reset role;

do $$
declare v_shop uuid; v_role text;
begin
  select id into v_shop from public.shops where name = 'Sri Lakshmi Textiles';
  perform public.assert(v_shop is not null, 'create_shop creates the shop');
  select role into v_role from public.shop_members where shop_id = v_shop;
  perform public.assert(v_role = 'owner', 'create_shop makes the creator owner');
end $$;

-- a second shop, different state, for isolation tests
set role authenticated;
select public.login_as('33333333-3333-3333-3333-333333333333');
select public.create_shop(jsonb_build_object(
  'name','Bengaluru Mobiles','category','mobile_electronics','gst_mode','regular_gst',
  'gstin','29BBBBB0000B1Z5','state_code','29','invoice_prefix','BM','full_name','Ravi'
));
reset role;

do $$
begin
  perform public.assert(
    (select count(*) from public.shops) = 2, 'two independent shops exist');
end $$;

-- one owner cannot own two shops
do $$
declare ok boolean := false;
begin
  set local role authenticated;
  perform public.login_as('11111111-1111-1111-1111-111111111111');
  begin
    perform public.create_shop(jsonb_build_object('name','Second Shop','full_name','S'));
  exception when others then ok := true;
  end;
  reset role;
  perform public.assert(ok, 'create_shop refuses a second shop for the same user');
end $$;

-- =========================================================================
-- 2. STAFF
-- =========================================================================
do $$
declare v_shop uuid;
begin
  select id into v_shop from public.shops where name = 'Sri Lakshmi Textiles';
  set local role authenticated;
  perform public.login_as('11111111-1111-1111-1111-111111111111');
  perform public.add_staff_by_email(v_shop, 'cashier@a.com', 'Priya R', 'cashier');
  reset role;
  perform public.assert(
    (select role from public.shop_members
      where shop_id = v_shop and user_id = '22222222-2222-2222-2222-222222222222') = 'cashier',
    'owner can add a cashier by email');
end $$;

-- =========================================================================
-- 3. CATALOGUE
-- =========================================================================
do $$
declare v_shop uuid;
begin
  select id into v_shop from public.shops where name = 'Sri Lakshmi Textiles';

  insert into public.products (id, shop_id, name, hsn_code, gst_rate, tax_inclusive, unit, track_serial)
  values ('aaaaaaaa-0000-0000-0000-000000000001', v_shop, 'Cotton T-Shirt', '6109', 5, true, 'pcs', false),
         ('aaaaaaaa-0000-0000-0000-000000000002', v_shop, 'Redmi 13C', '8517', 18, true, 'pcs', true);

  insert into public.product_variants (id, shop_id, product_id, sku, barcode, variant_label, purchase_price, mrp, selling_price, stock_qty, low_stock_threshold)
  values ('bbbbbbbb-0000-0000-0000-000000000001', v_shop, 'aaaaaaaa-0000-0000-0000-000000000001', 'TSHIRT-M-BLK', '8901234567890', 'Size: M | Color: Black', 180, 499, 399, 25, 5),
         ('bbbbbbbb-0000-0000-0000-000000000002', v_shop, 'aaaaaaaa-0000-0000-0000-000000000002', 'REDMI13C', '8901234567891', 'Default', 8000, 10999, 9999, 3, 1);

  insert into public.serial_numbers (shop_id, variant_id, serial_no)
  values (v_shop, 'bbbbbbbb-0000-0000-0000-000000000002', '861234567890123'),
         (v_shop, 'bbbbbbbb-0000-0000-0000-000000000002', '861234567890124');

  insert into public.customers (id, shop_id, name, phone, state_code, credit_limit)
  values ('cccccccc-0000-0000-0000-000000000001', v_shop, 'Ramesh Kumar', '9000000001', '33', 5000),
         ('cccccccc-0000-0000-0000-000000000002', v_shop, 'Karnataka Traders', '9000000002', '29', 0);
end $$;

-- =========================================================================
-- 4. BILLING — a CASHIER must be able to complete a sale end to end.
--    (This is what FORCE ROW LEVEL SECURITY would have broken.)
-- =========================================================================
do $$
declare
  v_shop uuid;
  v_result jsonb;
  v_stock numeric;
begin
  select id into v_shop from public.shops where name = 'Sri Lakshmi Textiles';

  set local role authenticated;
  perform public.login_as('22222222-2222-2222-2222-222222222222');

  v_result := public.sync_offline_invoice(
    jsonb_build_object(
      'shop_id', v_shop, 'offline_temp_id', 'OFF-dev1-1001',
      'supply_type','intra_state','subtotal',380.00,'discount_amount',0,
      'cgst_amount',9.50,'sgst_amount',9.50,'igst_amount',0,'round_off',0.00,
      'grand_total',399,'paid_amount',399,'credit_amount',0,'payment_mode','cash',
      'billed_at','2026-12-12T10:30:00+05:30'),
    jsonb_build_array(jsonb_build_object(
      'variant_id','bbbbbbbb-0000-0000-0000-000000000001','product_name','Cotton T-Shirt',
      'variant_label','Size: M | Color: Black','sku','TSHIRT-M-BLK','hsn_code','6109',
      'qty',1,'unit','pcs','unit_price',399,'tax_inclusive',true,'discount',0,'gst_rate',5,
      'taxable_value',380.00,'tax_amount',19.00,'cgst_amount',9.50,'sgst_amount',9.50,
      'igst_amount',0,'total',399,'cost_price',180,'serial_numbers_sold','[]'::jsonb)));
  reset role;

  perform public.assert(v_result->>'invoice_number' = 'INV/26-27/0001',
    'first bill is numbered INV/26-27/0001 (fiscal year from the bill date)');
  perform public.assert((v_result->>'duplicate')::boolean = false, 'first sync is not a duplicate');

  select stock_qty into v_stock from public.product_variants
   where id = 'bbbbbbbb-0000-0000-0000-000000000001';
  perform public.assert(v_stock = 24, 'a cashier sale deducts stock (25 -> 24)');

  perform public.assert(
    (select cashier_name from public.invoices where invoice_number='INV/26-27/0001') = 'Priya R',
    'the bill records which cashier made it');
end $$;

-- replaying the same offline_temp_id must not bill twice
do $$
declare v_shop uuid; v_result jsonb; v_count int; v_stock numeric;
begin
  select id into v_shop from public.shops where name = 'Sri Lakshmi Textiles';
  set local role authenticated;
  perform public.login_as('22222222-2222-2222-2222-222222222222');
  v_result := public.sync_offline_invoice(
    jsonb_build_object('shop_id', v_shop, 'offline_temp_id','OFF-dev1-1001',
      'grand_total',399,'paid_amount',399,'credit_amount',0,'payment_mode','cash'),
    jsonb_build_array());
  reset role;

  perform public.assert((v_result->>'duplicate')::boolean, 'replay is reported as a duplicate');
  perform public.assert(v_result->>'invoice_number' = 'INV/26-27/0001',
    'replay returns the number already issued');

  select count(*) into v_count from public.invoices where shop_id = v_shop;
  perform public.assert(v_count = 1, 'replay does not create a second invoice');

  select stock_qty into v_stock from public.product_variants
   where id = 'bbbbbbbb-0000-0000-0000-000000000001';
  perform public.assert(v_stock = 24, 'replay does not deduct stock twice');
end $$;

-- numbering runs in sequence; serials and khata are handled atomically
do $$
declare v_shop uuid; v_result jsonb;
begin
  select id into v_shop from public.shops where name = 'Sri Lakshmi Textiles';
  set local role authenticated;
  perform public.login_as('22222222-2222-2222-2222-222222222222');
  v_result := public.sync_offline_invoice(
    jsonb_build_object('shop_id', v_shop, 'offline_temp_id','OFF-dev1-1002',
      'customer_id','cccccccc-0000-0000-0000-000000000001','customer_name','Ramesh Kumar',
      'supply_type','intra_state','subtotal',8474.58,'cgst_amount',762.71,'sgst_amount',762.71,
      'grand_total',9999,'paid_amount',5000,'credit_amount',4999,'payment_mode','credit',
      'billed_at','2026-12-12T11:00:00+05:30'),
    jsonb_build_array(jsonb_build_object(
      'variant_id','bbbbbbbb-0000-0000-0000-000000000002','product_name','Redmi 13C',
      'qty',1,'unit','pcs','unit_price',9999,'gst_rate',18,'taxable_value',8474.58,
      'tax_amount',1525.42,'cgst_amount',762.71,'sgst_amount',762.71,'total',9999,
      'cost_price',8000,'serial_numbers_sold', '["861234567890123"]'::jsonb)));
  reset role;

  perform public.assert(v_result->>'invoice_number' = 'INV/26-27/0002', 'numbering advances to 0002');
  perform public.assert(
    (select status from public.serial_numbers where serial_no='861234567890123') = 'sold',
    'the sold IMEI is marked sold');
  perform public.assert(
    (select status from public.serial_numbers where serial_no='861234567890124') = 'in_stock',
    'the unsold IMEI is left alone');
  perform public.assert(
    (select current_balance from public.customers where id='cccccccc-0000-0000-0000-000000000001') = 4999,
    'the credit portion lands on the khata balance');
  perform public.assert(
    (select count(*) from public.customer_ledger
      where customer_id='cccccccc-0000-0000-0000-000000000001' and type='credit_sale') = 1,
    'a credit_sale ledger entry is written');
end $$;

-- the ledger trigger owns the balance
do $$
declare v_shop uuid;
begin
  select id into v_shop from public.shops where name = 'Sri Lakshmi Textiles';
  set local role authenticated;
  perform public.login_as('22222222-2222-2222-2222-222222222222');
  insert into public.customer_ledger (shop_id, customer_id, type, amount, payment_mode)
  values (v_shop, 'cccccccc-0000-0000-0000-000000000001', 'payment_received', 2000, 'upi');
  reset role;
  perform public.assert(
    (select current_balance from public.customers where id='cccccccc-0000-0000-0000-000000000001') = 2999,
    'a cashier recording a payment reduces the balance (4999 - 2000)');
end $$;

-- =========================================================================
-- 5. FISCAL YEAR ROLLOVER
-- =========================================================================
do $$
declare v_shop uuid; v_result jsonb;
begin
  select id into v_shop from public.shops where name = 'Sri Lakshmi Textiles';
  set local role authenticated;
  perform public.login_as('11111111-1111-1111-1111-111111111111');
  v_result := public.sync_offline_invoice(
    jsonb_build_object('shop_id', v_shop,'offline_temp_id','OFF-dev1-2001',
      'grand_total',100,'paid_amount',100,'payment_mode','cash',
      'billed_at','2027-04-02T10:00:00+05:30'),
    jsonb_build_array());
  reset role;
  perform public.assert(v_result->>'invoice_number' = 'INV/27-28/0001',
    'the counter restarts at 0001 in a new financial year');
end $$;

-- =========================================================================
-- 6. CANCELLATION
-- =========================================================================
do $$
declare v_shop uuid; v_inv uuid; v_stock numeric;
begin
  select id into v_shop from public.shops where name = 'Sri Lakshmi Textiles';
  select id into v_inv from public.invoices where invoice_number = 'INV/26-27/0002';

  set local role authenticated;
  perform public.login_as('11111111-1111-1111-1111-111111111111');
  perform public.cancel_invoice(v_inv, 'customer returned it');
  reset role;

  perform public.assert(
    (select status from public.invoices where id = v_inv) = 'cancelled', 'the invoice is cancelled');
  select stock_qty into v_stock from public.product_variants where id='bbbbbbbb-0000-0000-0000-000000000002';
  perform public.assert(v_stock = 3, 'cancelling puts the stock back (2 -> 3)');
  perform public.assert(
    (select status from public.serial_numbers where serial_no='861234567890123') = 'returned',
    'the IMEI is released back');
  perform public.assert(
    (select current_balance from public.customers where id='cccccccc-0000-0000-0000-000000000001') = -2000,
    'the credit is reversed in the khata (2999 - 4999)');
end $$;

-- a cashier may not cancel
do $$
declare v_inv uuid; ok boolean := false;
begin
  select id into v_inv from public.invoices where invoice_number = 'INV/26-27/0001';
  set local role authenticated;
  perform public.login_as('22222222-2222-2222-2222-222222222222');
  begin
    perform public.cancel_invoice(v_inv, 'nope');
  exception when others then ok := true;
  end;
  reset role;
  perform public.assert(ok, 'a cashier cannot cancel an invoice');
end $$;
