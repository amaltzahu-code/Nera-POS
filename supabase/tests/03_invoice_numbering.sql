\set ON_ERROR_STOP on
\set QUIET on

-- A shop of its own, so the numbers asserted below depend on nothing else.
insert into auth.users (id, email)
values ('66666666-6666-6666-6666-666666666666', 'rollover@test.com')
on conflict do nothing;

do $$ begin
  set local role authenticated;
  perform public.login_as('66666666-6666-6666-6666-666666666666');
  perform public.create_shop(jsonb_build_object(
    'name','Year End Stores','gst_mode','non_gst','state_code','33',
    'invoice_prefix','YE','full_name','Tester'));
  reset role;
end $$;

-- =========================================================================
-- REGRESSION: a bill that syncs late, after the financial year has rolled
-- over, must continue its own year's series -- not reset it and re-issue a
-- number that is already printed on a customer's receipt.
-- =========================================================================
do $$
declare v_a uuid; r1 jsonb; r2 jsonb; r3 jsonb; r4 jsonb; r5 jsonb;
begin
  select id into v_a from public.shops where name = 'Year End Stores';
  set local role authenticated;
  perform public.login_as('66666666-6666-6666-6666-666666666666');

  -- two bills late in FY 26-27
  r1 := public.sync_offline_invoice(jsonb_build_object('shop_id',v_a,
    'offline_temp_id','FY-A','grand_total',10,'paid_amount',10,'payment_mode','cash',
    'billed_at','2027-03-30T18:00:00+05:30'), jsonb_build_array());
  r2 := public.sync_offline_invoice(jsonb_build_object('shop_id',v_a,
    'offline_temp_id','FY-B','grand_total',10,'paid_amount',10,'payment_mode','cash',
    'billed_at','2027-03-31T20:00:00+05:30'), jsonb_build_array());

  -- the new year opens
  r3 := public.sync_offline_invoice(jsonb_build_object('shop_id',v_a,
    'offline_temp_id','FY-C','grand_total',10,'paid_amount',10,'payment_mode','cash',
    'billed_at','2027-04-01T09:00:00+05:30'), jsonb_build_array());

  -- ...and only now does a till that was offline over the weekend hand in a
  -- bill it wrote on 31 March.
  r4 := public.sync_offline_invoice(jsonb_build_object('shop_id',v_a,
    'offline_temp_id','FY-LATE','grand_total',10,'paid_amount',10,'payment_mode','cash',
    'billed_at','2027-03-31T21:30:00+05:30'), jsonb_build_array());

  -- the new year carries on undisturbed
  r5 := public.sync_offline_invoice(jsonb_build_object('shop_id',v_a,
    'offline_temp_id','FY-D','grand_total',10,'paid_amount',10,'payment_mode','cash',
    'billed_at','2027-04-02T09:00:00+05:30'), jsonb_build_array());
  reset role;

  perform public.assert(r1->>'invoice_number' = 'YE/26-27/0001', 'first bill of the old year');
  perform public.assert(r2->>'invoice_number' = 'YE/26-27/0002', 'old year runs consecutively');
  perform public.assert(r3->>'invoice_number' = 'YE/27-28/0001', 'the new year opens at 0001');
  perform public.assert(r4->>'invoice_number' = 'YE/26-27/0003',
    'a late bill continues LAST year''s series instead of re-issuing a number');
  perform public.assert(r5->>'invoice_number' = 'YE/27-28/0002',
    'the new year is unaffected by the late arrival');

  perform public.assert(
    (select count(*) from (
       select invoice_number from public.invoices where shop_id = v_a
       group by invoice_number having count(*) > 1) d) = 0,
    'no invoice number is ever issued twice');

  perform public.assert(
    (select count(*) from public.invoice_counters where shop_id = v_a) = 2,
    'one counter exists per financial year');
end $$;

-- the counter is not something a tenant can touch
do $$
declare v_a uuid; ok boolean := false;
begin
  select id into v_a from public.shops where name = 'Year End Stores';
  set local role authenticated;
  perform public.login_as('66666666-6666-6666-6666-666666666666');
  begin
    update public.invoice_counters set next_seq = 1 where shop_id = v_a;
    if not found then ok := true; end if;   -- RLS hid every row from the UPDATE
  exception when others then ok := true;
  end;
  reset role;
  perform public.assert(ok, 'an owner cannot rewind the per-year counter');
end $$;

-- and the series is unbroken under concurrent-looking load
do $$
declare v_a uuid; i int; nums text[] := '{}';
begin
  select id into v_a from public.shops where name = 'Year End Stores';
  set local role authenticated;
  perform public.login_as('66666666-6666-6666-6666-666666666666');
  for i in 1..25 loop
    nums := nums || (public.sync_offline_invoice(jsonb_build_object('shop_id',v_a,
      'offline_temp_id','BULK-' || i,'grand_total',10,'paid_amount',10,'payment_mode','cash',
      'billed_at','2027-04-05T09:00:00+05:30'), jsonb_build_array())->>'invoice_number');
  end loop;
  reset role;

  perform public.assert(array_length(nums,1) = 25, '25 bills issued');
  perform public.assert(
    (select count(distinct n) from unnest(nums) n) = 25, 'every number is distinct');
  perform public.assert(nums[1] = 'YE/27-28/0003' and nums[25] = 'YE/27-28/0027',
    'the series runs consecutively with no gaps');
end $$;
