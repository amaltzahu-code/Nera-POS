-- ===========================================================================
-- NERA POS — Universal Multi-Tenant GST POS & Retail Management
-- Supabase / PostgreSQL schema  (idempotent: safe to re-run)
--
-- HOW TO APPLY
--   1. Supabase Dashboard -> SQL Editor -> New query
--   2. Paste this entire file -> Run
--   3. Re-running is safe; every object is created with IF NOT EXISTS or
--      CREATE OR REPLACE, and every policy is dropped before being recreated.
--
-- TENANCY MODEL
--   Every tenant table carries shop_id. RLS is FORCED on all of them, and the
--   only way a row is visible is via public.has_shop_access(shop_id), which
--   reads shop_members for auth.uid(). Platform staff (platform_admins) get a
--   read-only override plus the ability to flip subscription_status.
-- ===========================================================================

create extension if not exists "pgcrypto";

-- ---------------------------------------------------------------------------
-- 1. SHOPS  (the tenant root)
-- ---------------------------------------------------------------------------
create table if not exists public.shops (
  id                  uuid primary key default gen_random_uuid(),
  name                text        not null check (length(btrim(name)) between 2 and 120),
  category            text        not null default 'general'
                      check (category in ('apparel','supermarket','mobile_electronics','auto_accessories','general')),
  gst_mode            text        not null default 'regular_gst'
                      check (gst_mode in ('regular_gst','composition','non_gst')),
  gstin               text,
  state_code          text        not null default '33',   -- GST state code, e.g. '33' = Tamil Nadu
  address             text,
  phone               text,
  email               text,
  logo_url            text,
  upi_id              text,                                -- used to render the dynamic payment QR
  invoice_prefix      text        not null default 'INV',
  next_invoice_seq    integer     not null default 1 check (next_invoice_seq > 0),
  invoice_seq_fy      text,                                -- FY the counter belongs to, e.g. '26-27'
  print_format        text        not null default '80mm' check (print_format in ('58mm','80mm','a4')),
  receipt_header      text,
  receipt_footer      text        default 'Thank you! Visit again.',
  subscription_status text        not null default 'trial'
                      check (subscription_status in ('trial','active','suspended')),
  trial_ends_at       timestamptz default (now() + interval '14 days'),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  -- A regular-GST shop must hold a GSTIN; composition/non-GST shops need not.
  constraint shops_gstin_required check (gst_mode <> 'regular_gst' or (gstin is not null and length(gstin) = 15))
);

-- ---------------------------------------------------------------------------
-- 2. MEMBERSHIP & PLATFORM STAFF
-- ---------------------------------------------------------------------------
create table if not exists public.shop_members (
  id         uuid primary key default gen_random_uuid(),
  shop_id    uuid not null references public.shops(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  full_name  text not null default '',
  phone      text,
  role       text not null default 'cashier' check (role in ('owner','admin','cashier')),
  is_active  boolean not null default true,
  created_at timestamptz not null default now(),
  unique (shop_id, user_id)
);
create index if not exists idx_shop_members_user on public.shop_members(user_id) where is_active;
create index if not exists idx_shop_members_shop on public.shop_members(shop_id);

create table if not exists public.platform_admins (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  note       text,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 3. PRODUCTS & VARIANTS
-- ---------------------------------------------------------------------------
create table if not exists public.products (
  id                uuid primary key default gen_random_uuid(),
  shop_id           uuid not null references public.shops(id) on delete cascade,
  name              text not null check (length(btrim(name)) > 0),
  brand             text,
  category_name     text,
  hsn_code          text,
  gst_rate          numeric(5,2) not null default 0 check (gst_rate in (0,0.25,3,5,12,18,28)),
  tax_inclusive     boolean not null default true,
  unit              text not null default 'pcs' check (unit in ('pcs','kg','gm','ltr','ml','mtr','box','pair','set')),
  track_serial      boolean not null default false,   -- IMEI / battery serials
  has_variants      boolean not null default false,   -- size / colour matrix
  compatible_models text,                             -- free-text tags: "Pulsar 150, Apache RTR"
  image_url         text,
  is_active         boolean not null default true,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index if not exists idx_products_shop        on public.products(shop_id) where is_active;
create index if not exists idx_products_shop_cat    on public.products(shop_id, category_name);
create index if not exists idx_products_updated     on public.products(shop_id, updated_at desc);
create index if not exists idx_products_name_trgm   on public.products(shop_id, lower(name));

create table if not exists public.product_variants (
  id                  uuid primary key default gen_random_uuid(),
  shop_id             uuid not null references public.shops(id) on delete cascade,
  product_id          uuid not null references public.products(id) on delete cascade,
  sku                 text not null,
  barcode             text,
  variant_label       text not null default 'Default',
  purchase_price      numeric(12,2) not null default 0 check (purchase_price >= 0),
  mrp                 numeric(12,2) not null default 0 check (mrp >= 0),
  selling_price       numeric(12,2) not null default 0 check (selling_price >= 0),
  stock_qty           numeric(12,3) not null default 0,     -- fractional: 0.250 kg, 1.5 ltr
  low_stock_threshold numeric(12,3) not null default 0,
  expiry_date         date,
  is_active           boolean not null default true,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (shop_id, sku)
);
create unique index if not exists uq_variants_barcode
  on public.product_variants(shop_id, barcode) where barcode is not null and barcode <> '';
create index if not exists idx_variants_product on public.product_variants(product_id);
create index if not exists idx_variants_shop    on public.product_variants(shop_id) where is_active;
create index if not exists idx_variants_low     on public.product_variants(shop_id)
  where is_active and stock_qty <= low_stock_threshold;

-- ---------------------------------------------------------------------------
-- 4. SERIAL / IMEI TRACKING
-- ---------------------------------------------------------------------------
create table if not exists public.serial_numbers (
  id         uuid primary key default gen_random_uuid(),
  shop_id    uuid not null references public.shops(id) on delete cascade,
  variant_id uuid not null references public.product_variants(id) on delete cascade,
  serial_no  text not null,
  status     text not null default 'in_stock' check (status in ('in_stock','sold','returned')),
  invoice_id uuid,
  sold_at    timestamptz,
  created_at timestamptz not null default now(),
  unique (shop_id, serial_no)
);
create index if not exists idx_serials_variant on public.serial_numbers(variant_id, status);

-- ---------------------------------------------------------------------------
-- 5. CUSTOMERS & KHATA (CREDIT) LEDGER
-- ---------------------------------------------------------------------------
create table if not exists public.customers (
  id              uuid primary key default gen_random_uuid(),
  shop_id         uuid not null references public.shops(id) on delete cascade,
  name            text not null check (length(btrim(name)) > 0),
  phone           text,
  gstin           text,                       -- present => B2B invoice
  state_code      text,                       -- drives intra/inter-state supply
  address         text,
  credit_limit    numeric(12,2) not null default 0 check (credit_limit >= 0),
  current_balance numeric(12,2) not null default 0,   -- positive => customer owes the shop
  is_active       boolean not null default true,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create unique index if not exists uq_customers_phone
  on public.customers(shop_id, phone) where phone is not null and phone <> '';
create index if not exists idx_customers_shop    on public.customers(shop_id) where is_active;
create index if not exists idx_customers_balance on public.customers(shop_id, current_balance desc)
  where current_balance > 0;

create table if not exists public.customer_ledger (
  id           uuid primary key default gen_random_uuid(),
  shop_id      uuid not null references public.shops(id) on delete cascade,
  customer_id  uuid not null references public.customers(id) on delete cascade,
  type         text not null check (type in ('credit_sale','payment_received','return_credit','opening_balance')),
  amount       numeric(12,2) not null check (amount >= 0),
  payment_mode text check (payment_mode in ('cash','upi','card','bank','adjustment')),
  reference_id text,                          -- invoice id / UTR / cheque no.
  notes        text,
  created_by   uuid references auth.users(id) on delete set null,
  created_at   timestamptz not null default now()
);
create index if not exists idx_ledger_customer on public.customer_ledger(customer_id, created_at desc);
create index if not exists idx_ledger_shop     on public.customer_ledger(shop_id, created_at desc);

-- ---------------------------------------------------------------------------
-- 6. INVOICES
-- ---------------------------------------------------------------------------
create table if not exists public.invoices (
  id              uuid primary key default gen_random_uuid(),
  shop_id         uuid not null references public.shops(id) on delete cascade,
  offline_temp_id text not null,              -- idempotency key from the device
  invoice_number  text not null,              -- assigned atomically server-side
  customer_id     uuid references public.customers(id) on delete set null,
  customer_name   text,                       -- snapshot (walk-in or deleted customer)
  customer_phone  text,
  customer_gstin  text,
  cashier_id      uuid references auth.users(id) on delete set null,
  cashier_name    text,
  supply_type     text not null default 'intra_state'
                  check (supply_type in ('intra_state','inter_state','non_gst')),
  subtotal        numeric(12,2) not null default 0,   -- taxable value, after discount
  discount_amount numeric(12,2) not null default 0,
  cgst_amount     numeric(12,2) not null default 0,
  sgst_amount     numeric(12,2) not null default 0,
  igst_amount     numeric(12,2) not null default 0,
  round_off       numeric(12,2) not null default 0,
  grand_total     numeric(12,2) not null default 0,
  paid_amount     numeric(12,2) not null default 0,
  credit_amount   numeric(12,2) not null default 0,
  payment_mode    text not null default 'cash'
                  check (payment_mode in ('cash','upi','card','credit','split')),
  payment_split   jsonb not null default '{}'::jsonb,  -- {"cash":200,"upi":300}
  notes           text,
  status          text not null default 'completed' check (status in ('completed','cancelled')),
  cancelled_at    timestamptz,
  cancelled_by    uuid references auth.users(id) on delete set null,
  billed_at       timestamptz not null default now(),  -- when the cashier closed the bill
  created_at      timestamptz not null default now(),  -- when the server accepted it
  unique (shop_id, offline_temp_id),
  unique (shop_id, invoice_number)
);
create index if not exists idx_invoices_shop_date on public.invoices(shop_id, billed_at desc);
create index if not exists idx_invoices_cashier   on public.invoices(shop_id, cashier_id, billed_at desc);
create index if not exists idx_invoices_customer  on public.invoices(customer_id, billed_at desc);

-- One running number per shop per financial year.
--
-- GST requires a consecutive series within a financial year, and bills do not
-- always arrive in order: a till that spent two days offline over 31 March
-- syncs last year's sales after this year's have started. Keeping the counter
-- per year means that late bill continues the old series instead of colliding
-- with a number already issued.
create table if not exists public.invoice_counters (
  shop_id  uuid    not null references public.shops(id) on delete cascade,
  fy       text    not null,
  next_seq integer not null default 1 check (next_seq > 0),
  primary key (shop_id, fy)
);

create table if not exists public.invoice_items (
  id                  uuid primary key default gen_random_uuid(),
  shop_id             uuid not null references public.shops(id) on delete cascade,
  invoice_id          uuid not null references public.invoices(id) on delete cascade,
  variant_id          uuid references public.product_variants(id) on delete set null,
  product_name        text not null,
  variant_label       text,
  sku                 text,
  hsn_code            text,
  qty                 numeric(12,3) not null check (qty > 0),
  unit                text not null default 'pcs',
  unit_price          numeric(12,2) not null,              -- as shown on screen (incl. tax if tax_inclusive)
  tax_inclusive       boolean not null default true,
  discount            numeric(12,2) not null default 0,
  gst_rate            numeric(5,2) not null default 0,
  taxable_value       numeric(12,2) not null default 0,
  tax_amount          numeric(12,2) not null default 0,
  cgst_amount         numeric(12,2) not null default 0,
  sgst_amount         numeric(12,2) not null default 0,
  igst_amount         numeric(12,2) not null default 0,
  total               numeric(12,2) not null default 0,
  cost_price          numeric(12,2) not null default 0,     -- margin reporting (owner/admin only)
  serial_numbers_sold jsonb not null default '[]'::jsonb,
  line_no             integer not null default 1
);
create index if not exists idx_items_invoice on public.invoice_items(invoice_id);
create index if not exists idx_items_shop_hsn on public.invoice_items(shop_id, hsn_code);
create index if not exists idx_items_variant on public.invoice_items(variant_id);

-- ---------------------------------------------------------------------------
-- 7. SUPPLIERS & PURCHASES  (stock-in side)
-- ---------------------------------------------------------------------------
create table if not exists public.suppliers (
  id          uuid primary key default gen_random_uuid(),
  shop_id     uuid not null references public.shops(id) on delete cascade,
  name        text not null,
  phone       text,
  gstin       text,
  state_code  text,
  address     text,
  balance     numeric(12,2) not null default 0,   -- positive => shop owes supplier
  is_active   boolean not null default true,
  created_at  timestamptz not null default now()
);
create index if not exists idx_suppliers_shop on public.suppliers(shop_id) where is_active;

create table if not exists public.purchases (
  id             uuid primary key default gen_random_uuid(),
  shop_id        uuid not null references public.shops(id) on delete cascade,
  supplier_id    uuid references public.suppliers(id) on delete set null,
  bill_number    text,
  bill_date      date not null default current_date,
  subtotal       numeric(12,2) not null default 0,
  tax_amount     numeric(12,2) not null default 0,
  grand_total    numeric(12,2) not null default 0,
  paid_amount    numeric(12,2) not null default 0,
  notes          text,
  created_by     uuid references auth.users(id) on delete set null,
  created_at     timestamptz not null default now()
);
create index if not exists idx_purchases_shop on public.purchases(shop_id, bill_date desc);

create table if not exists public.purchase_items (
  id             uuid primary key default gen_random_uuid(),
  shop_id        uuid not null references public.shops(id) on delete cascade,
  purchase_id    uuid not null references public.purchases(id) on delete cascade,
  variant_id     uuid references public.product_variants(id) on delete set null,
  product_name   text not null,
  qty            numeric(12,3) not null check (qty > 0),
  purchase_price numeric(12,2) not null default 0,
  gst_rate       numeric(5,2) not null default 0,
  total          numeric(12,2) not null default 0
);
create index if not exists idx_purchase_items_purchase on public.purchase_items(purchase_id);

-- ===========================================================================
-- 8. ACCESS HELPERS
--    SECURITY DEFINER so that reading shop_members from inside a policy on
--    shop_members itself cannot recurse. search_path is pinned.
-- ===========================================================================
create or replace function public.is_platform_admin()
returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.platform_admins pa where pa.user_id = auth.uid());
$$;

create or replace function public.has_shop_access(p_shop_id uuid)
returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.shop_members m
    where m.shop_id = p_shop_id and m.user_id = auth.uid() and m.is_active
  ) or public.is_platform_admin();
$$;

-- Role of the current user inside a shop: 'owner' | 'admin' | 'cashier' | null
create or replace function public.shop_role(p_shop_id uuid)
returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select m.role from public.shop_members m
  where m.shop_id = p_shop_id and m.user_id = auth.uid() and m.is_active
  limit 1;
$$;

-- Owner or admin: everything except platform administration.
create or replace function public.is_shop_manager(p_shop_id uuid)
returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(public.shop_role(p_shop_id) in ('owner','admin'), false);
$$;

create or replace function public.is_shop_owner(p_shop_id uuid)
returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(public.shop_role(p_shop_id) = 'owner', false);
$$;

-- A suspended shop is frozen: no new bills, no stock edits.
create or replace function public.shop_is_live(p_shop_id uuid)
returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.shops s
    where s.id = p_shop_id and s.subscription_status in ('trial','active')
  );
$$;

-- Indian fiscal year label for an instant: 2026-12-12 -> '26-27'
create or replace function public.fy_label(p_ts timestamptz, p_tz text default 'Asia/Kolkata')
returns text
language sql stable as $$
  select case
    when extract(month from (p_ts at time zone p_tz)) >= 4 then
      to_char(p_ts at time zone p_tz, 'YY') || '-' ||
      lpad((((extract(year from (p_ts at time zone p_tz))::int) + 1) % 100)::text, 2, '0')
    else
      lpad((((extract(year from (p_ts at time zone p_tz))::int) - 1) % 100)::text, 2, '0') || '-' ||
      to_char(p_ts at time zone p_tz, 'YY')
  end;
$$;

-- ===========================================================================
-- 9. TRIGGERS
-- ===========================================================================
create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array['shops','products','product_variants','customers'] loop
    execute format('drop trigger if exists trg_touch_%1$s on public.%1$s', t);
    execute format(
      'create trigger trg_touch_%1$s before update on public.%1$s
       for each row execute function public.touch_updated_at()', t);
  end loop;
end $$;

-- Subscription state belongs to the platform, not to the tenant. RLS grants
-- a shop owner UPDATE on their own shops row, and a policy cannot restrict
-- that to particular columns -- so without this trigger an owner could simply
-- set subscription_status back to 'active' and bill straight through a
-- suspension. The same reasoning protects the invoice counter, which must
-- only ever move forward and only via the RPC that issues numbers.
create or replace function public.guard_shop_platform_columns()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not public.is_platform_admin() then
    new.subscription_status := old.subscription_status;
    new.trial_ends_at       := old.trial_ends_at;
  end if;

  -- The counter moves only inside sync_offline_invoice(), which announces
  -- itself with a transaction-local flag. A client UPDATE cannot set that
  -- flag, so a hand-rolled request can never skip or rewind the series.
  if new.next_invoice_seq is distinct from old.next_invoice_seq
     and coalesce(current_setting('nera.issuing_invoice', true), 'off') <> 'on' then
    new.next_invoice_seq := old.next_invoice_seq;
    new.invoice_seq_fy   := old.invoice_seq_fy;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_shop_columns on public.shops;
create trigger trg_guard_shop_columns
  before update on public.shops
  for each row execute function public.guard_shop_platform_columns();

-- customer_ledger is the single source of truth for khata balances.
-- customers.current_balance is a materialised running total kept by this trigger,
-- so no code path may write current_balance directly.
create or replace function public.apply_ledger_to_balance()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_old numeric(12,2) := 0;
  v_new numeric(12,2) := 0;
begin
  if tg_op in ('UPDATE','DELETE') then
    v_old := case when old.type in ('credit_sale','opening_balance') then old.amount else -old.amount end;
  end if;
  if tg_op in ('UPDATE','INSERT') then
    v_new := case when new.type in ('credit_sale','opening_balance') then new.amount else -new.amount end;
  end if;

  update public.customers
     set current_balance = current_balance + (v_new - v_old)
   where id = coalesce(new.customer_id, old.customer_id);

  return coalesce(new, old);
end;
$$;

drop trigger if exists trg_ledger_balance on public.customer_ledger;
create trigger trg_ledger_balance
  after insert or update or delete on public.customer_ledger
  for each row execute function public.apply_ledger_to_balance();

-- ===========================================================================
-- 10. ROW LEVEL SECURITY
-- ===========================================================================
do $$
declare t text;
begin
  foreach t in array array[
    'shops','shop_members','platform_admins','products','product_variants',
    'serial_numbers','customers','customer_ledger','invoices','invoice_items',
    'invoice_counters','suppliers','purchases','purchase_items'
  ] loop
    -- ENABLE (not FORCE): client roles are never the table owner, so policies
    -- apply to every API request. FORCE would also apply them to the owner,
    -- which is the role SECURITY DEFINER RPCs run as -- that would stop a
    -- cashier's checkout from deducting stock or claiming an invoice number.
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- ---- shops ----------------------------------------------------------------
drop policy if exists shops_select on public.shops;
create policy shops_select on public.shops for select to authenticated
  using (public.has_shop_access(id));

-- Shops are created only through create_shop(), which also writes the owner's
-- membership row in the same transaction. Blocking the direct insert stops a
-- signed-in user from littering the table with shops nobody belongs to.
drop policy if exists shops_insert on public.shops;
create policy shops_insert on public.shops for insert to authenticated
  with check (false);

drop policy if exists shops_update on public.shops;
create policy shops_update on public.shops for update to authenticated
  using (public.is_shop_manager(id) or public.is_platform_admin())
  with check (public.is_shop_manager(id) or public.is_platform_admin());

-- ---- shop_members ---------------------------------------------------------
drop policy if exists members_select on public.shop_members;
create policy members_select on public.shop_members for select to authenticated
  using (user_id = auth.uid() or public.has_shop_access(shop_id));

-- Only an existing owner/admin may add a member. The very first membership --
-- the one that makes a new shop's creator its owner -- is written by
-- create_shop(), which is SECURITY DEFINER and so is not bound by this policy.
-- There is deliberately no "first member bootstraps itself" branch here: any
-- such test would have to read shop_members from inside shop_members' own
-- policy, where RLS hides the rows that would make it say no, and the hole
-- that opens lets anyone holding a shop's UUID insert themselves as its owner.
drop policy if exists members_insert on public.shop_members;
create policy members_insert on public.shop_members for insert to authenticated
  with check (public.is_shop_manager(shop_id));

drop policy if exists members_update on public.shop_members;
create policy members_update on public.shop_members for update to authenticated
  using (public.is_shop_manager(shop_id))
  with check (public.is_shop_manager(shop_id)
    -- only an owner may mint another owner
    and (role <> 'owner' or public.is_shop_owner(shop_id)));

drop policy if exists members_delete on public.shop_members;
create policy members_delete on public.shop_members for delete to authenticated
  using (public.is_shop_owner(shop_id) and user_id <> auth.uid());

-- ---- platform_admins ------------------------------------------------------
drop policy if exists platform_admins_select on public.platform_admins;
create policy platform_admins_select on public.platform_admins for select to authenticated
  using (user_id = auth.uid() or public.is_platform_admin());

-- ---- generic tenant tables -------------------------------------------------
-- Read: any active member of the shop.  Write: owner/admin only.
do $$
declare t text;
begin
  foreach t in array array['products','product_variants','serial_numbers','suppliers','purchases','purchase_items'] loop
    execute format('drop policy if exists %1$s_select on public.%1$s', t);
    execute format('create policy %1$s_select on public.%1$s for select to authenticated
                    using (public.has_shop_access(shop_id))', t);

    execute format('drop policy if exists %1$s_write on public.%1$s', t);
    execute format('create policy %1$s_write on public.%1$s for all to authenticated
                    using (public.is_shop_manager(shop_id))
                    with check (public.is_shop_manager(shop_id))', t);
  end loop;
end $$;

-- ---- customers: cashiers may read and quick-add, but not delete ------------
drop policy if exists customers_select on public.customers;
create policy customers_select on public.customers for select to authenticated
  using (public.has_shop_access(shop_id));

drop policy if exists customers_insert on public.customers;
create policy customers_insert on public.customers for insert to authenticated
  with check (public.has_shop_access(shop_id) and public.shop_is_live(shop_id));

drop policy if exists customers_update on public.customers;
create policy customers_update on public.customers for update to authenticated
  using (public.is_shop_manager(shop_id))
  with check (public.is_shop_manager(shop_id));

drop policy if exists customers_delete on public.customers;
create policy customers_delete on public.customers for delete to authenticated
  using (public.is_shop_manager(shop_id));

-- ---- customer_ledger -------------------------------------------------------
drop policy if exists ledger_select on public.customer_ledger;
create policy ledger_select on public.customer_ledger for select to authenticated
  using (public.has_shop_access(shop_id));

drop policy if exists ledger_insert on public.customer_ledger;
create policy ledger_insert on public.customer_ledger for insert to authenticated
  with check (public.has_shop_access(shop_id) and public.shop_is_live(shop_id));

drop policy if exists ledger_mutate on public.customer_ledger;
create policy ledger_mutate on public.customer_ledger for delete to authenticated
  using (public.is_shop_manager(shop_id));

-- ---- invoices: every member bills; only managers may touch history ---------
drop policy if exists invoices_select on public.invoices;
create policy invoices_select on public.invoices for select to authenticated
  using (
    public.is_shop_manager(shop_id)
    -- a cashier sees only their own bills, and only from the current day
    or (public.has_shop_access(shop_id)
        and cashier_id = auth.uid()
        and billed_at >= (date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata'))
  );

-- Bills are normally written by sync_offline_invoice(). A direct insert is
-- still allowed, but only in your own name: cashier_id is what every shift
-- report and the cashier's own "today's bills" view is keyed on.
drop policy if exists invoices_insert on public.invoices;
create policy invoices_insert on public.invoices for insert to authenticated
  with check (
    public.has_shop_access(shop_id)
    and public.shop_is_live(shop_id)
    and (cashier_id is null or cashier_id = auth.uid())
  );

drop policy if exists invoices_update on public.invoices;
create policy invoices_update on public.invoices for update to authenticated
  using (public.is_shop_manager(shop_id))
  with check (public.is_shop_manager(shop_id));

drop policy if exists invoices_delete on public.invoices;
create policy invoices_delete on public.invoices for delete to authenticated
  using (public.is_shop_owner(shop_id));

-- Readable so the UI can show "next bill will be ...". Never client-writable:
-- sync_offline_invoice() is SECURITY DEFINER and so is not bound by this.
drop policy if exists counters_select on public.invoice_counters;
create policy counters_select on public.invoice_counters for select to authenticated
  using (public.has_shop_access(shop_id));

drop policy if exists invoice_items_select on public.invoice_items;
create policy invoice_items_select on public.invoice_items for select to authenticated
  using (exists (select 1 from public.invoices i where i.id = invoice_items.invoice_id));

drop policy if exists invoice_items_insert on public.invoice_items;
create policy invoice_items_insert on public.invoice_items for insert to authenticated
  with check (public.has_shop_access(shop_id) and public.shop_is_live(shop_id));

drop policy if exists invoice_items_write on public.invoice_items;
create policy invoice_items_write on public.invoice_items for update to authenticated
  using (public.is_shop_manager(shop_id))
  with check (public.is_shop_manager(shop_id));

-- ===========================================================================
-- 11. RPC — ONBOARDING
-- ===========================================================================
create or replace function public.create_shop(p_shop jsonb)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid   uuid := auth.uid();
  v_shop  public.shops;
  v_name  text := coalesce(nullif(btrim(p_shop->>'full_name'), ''), 'Owner');
begin
  if v_uid is null then
    raise exception 'AUTH_REQUIRED' using errcode = '28000';
  end if;

  if exists (select 1 from public.shop_members m where m.user_id = v_uid and m.is_active) then
    raise exception 'ALREADY_IN_SHOP' using errcode = '23505';
  end if;

  insert into public.shops (
    name, category, gst_mode, gstin, state_code, address, phone, email,
    logo_url, upi_id, invoice_prefix, print_format, receipt_header, receipt_footer
  ) values (
    btrim(p_shop->>'name'),
    coalesce(nullif(p_shop->>'category',''), 'general'),
    coalesce(nullif(p_shop->>'gst_mode',''), 'regular_gst'),
    nullif(upper(btrim(coalesce(p_shop->>'gstin',''))), ''),
    coalesce(nullif(p_shop->>'state_code',''), '33'),
    nullif(p_shop->>'address',''),
    nullif(p_shop->>'phone',''),
    nullif(p_shop->>'email',''),
    nullif(p_shop->>'logo_url',''),
    nullif(p_shop->>'upi_id',''),
    coalesce(nullif(upper(btrim(coalesce(p_shop->>'invoice_prefix',''))),''), 'INV'),
    coalesce(nullif(p_shop->>'print_format',''), '80mm'),
    nullif(p_shop->>'receipt_header',''),
    coalesce(nullif(p_shop->>'receipt_footer',''), 'Thank you! Visit again.')
  )
  returning * into v_shop;

  insert into public.shop_members (shop_id, user_id, full_name, phone, role, is_active)
  values (v_shop.id, v_uid, v_name, nullif(p_shop->>'phone',''), 'owner', true);

  return jsonb_build_object('shop_id', v_shop.id, 'name', v_shop.name);
end;
$$;

-- ===========================================================================
-- 12. RPC — ATOMIC INVOICE SYNC
--
--   * idempotent on (shop_id, offline_temp_id): replaying a queued bill after a
--     flaky network returns the already-issued number instead of double-billing
--   * takes a row lock on the shop so two devices cannot claim one number
--   * resets the counter when the Indian fiscal year rolls over
--   * deducts stock, consumes serials, and posts the khata entry in one txn
-- ===========================================================================
create or replace function public.sync_offline_invoice(p_invoice jsonb, p_items jsonb)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid        uuid := auth.uid();
  v_shop_id    uuid := (p_invoice->>'shop_id')::uuid;
  v_temp_id    text := nullif(btrim(p_invoice->>'offline_temp_id'), '');
  v_billed_at  timestamptz := coalesce((p_invoice->>'billed_at')::timestamptz, now());
  v_shop       public.shops;
  v_existing   public.invoices;
  v_invoice_id uuid;
  v_number     text;
  v_fy         text;
  v_seq        integer;
  v_cashier    text;
  v_item       jsonb;
  v_line       integer := 0;
  v_serial     text;
  v_credit     numeric(12,2) := coalesce((p_invoice->>'credit_amount')::numeric, 0);
  v_customer   uuid := nullif(p_invoice->>'customer_id','')::uuid;
begin
  if v_uid is null then
    raise exception 'AUTH_REQUIRED' using errcode = '28000';
  end if;
  if v_temp_id is null then
    raise exception 'OFFLINE_TEMP_ID_REQUIRED' using errcode = '22023';
  end if;
  if not public.has_shop_access(v_shop_id) then
    raise exception 'NO_SHOP_ACCESS' using errcode = '42501';
  end if;
  if not public.shop_is_live(v_shop_id) then
    raise exception 'SUBSCRIPTION_SUSPENDED' using errcode = '42501';
  end if;

  -- Idempotency: a replay returns the original result, untouched.
  select * into v_existing
    from public.invoices
   where shop_id = v_shop_id and offline_temp_id = v_temp_id;
  if found then
    return jsonb_build_object(
      'invoice_id', v_existing.id,
      'invoice_number', v_existing.invoice_number,
      'billed_at', v_existing.billed_at,
      'duplicate', true
    );
  end if;

  select * into v_shop from public.shops where id = v_shop_id;

  -- Claim the next number for this shop and financial year. The UPSERT takes a
  -- row lock on exactly one counter, so two tills syncing at the same instant
  -- queue behind each other and can never be handed the same number.
  v_fy := public.fy_label(v_billed_at);

  insert into public.invoice_counters (shop_id, fy, next_seq)
  values (v_shop_id, v_fy, 2)
  on conflict (shop_id, fy)
  do update set next_seq = public.invoice_counters.next_seq + 1
  returning next_seq - 1 into v_seq;

  v_number := v_shop.invoice_prefix || '/' || v_fy || '/' || lpad(v_seq::text, 4, '0');

  select full_name into v_cashier
    from public.shop_members
   where shop_id = v_shop_id and user_id = v_uid
   limit 1;

  insert into public.invoices (
    shop_id, offline_temp_id, invoice_number, customer_id, customer_name,
    customer_phone, customer_gstin, cashier_id, cashier_name, supply_type,
    subtotal, discount_amount, cgst_amount, sgst_amount, igst_amount,
    round_off, grand_total, paid_amount, credit_amount, payment_mode,
    payment_split, notes, status, billed_at
  ) values (
    v_shop_id, v_temp_id, v_number, v_customer,
    nullif(p_invoice->>'customer_name',''),
    nullif(p_invoice->>'customer_phone',''),
    nullif(p_invoice->>'customer_gstin',''),
    v_uid, coalesce(v_cashier, ''),
    coalesce(nullif(p_invoice->>'supply_type',''), 'intra_state'),
    coalesce((p_invoice->>'subtotal')::numeric, 0),
    coalesce((p_invoice->>'discount_amount')::numeric, 0),
    coalesce((p_invoice->>'cgst_amount')::numeric, 0),
    coalesce((p_invoice->>'sgst_amount')::numeric, 0),
    coalesce((p_invoice->>'igst_amount')::numeric, 0),
    coalesce((p_invoice->>'round_off')::numeric, 0),
    coalesce((p_invoice->>'grand_total')::numeric, 0),
    coalesce((p_invoice->>'paid_amount')::numeric, 0),
    v_credit,
    coalesce(nullif(p_invoice->>'payment_mode',''), 'cash'),
    coalesce(p_invoice->'payment_split', '{}'::jsonb),
    nullif(p_invoice->>'notes',''),
    'completed',
    v_billed_at
  )
  returning id into v_invoice_id;

  for v_item in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb))
  loop
    v_line := v_line + 1;

    insert into public.invoice_items (
      shop_id, invoice_id, variant_id, product_name, variant_label, sku, hsn_code,
      qty, unit, unit_price, tax_inclusive, discount, gst_rate, taxable_value,
      tax_amount, cgst_amount, sgst_amount, igst_amount, total, cost_price,
      serial_numbers_sold, line_no
    ) values (
      v_shop_id, v_invoice_id, nullif(v_item->>'variant_id','')::uuid,
      v_item->>'product_name', nullif(v_item->>'variant_label',''),
      nullif(v_item->>'sku',''), nullif(v_item->>'hsn_code',''),
      (v_item->>'qty')::numeric,
      coalesce(nullif(v_item->>'unit',''), 'pcs'),
      coalesce((v_item->>'unit_price')::numeric, 0),
      coalesce((v_item->>'tax_inclusive')::boolean, true),
      coalesce((v_item->>'discount')::numeric, 0),
      coalesce((v_item->>'gst_rate')::numeric, 0),
      coalesce((v_item->>'taxable_value')::numeric, 0),
      coalesce((v_item->>'tax_amount')::numeric, 0),
      coalesce((v_item->>'cgst_amount')::numeric, 0),
      coalesce((v_item->>'sgst_amount')::numeric, 0),
      coalesce((v_item->>'igst_amount')::numeric, 0),
      coalesce((v_item->>'total')::numeric, 0),
      coalesce((v_item->>'cost_price')::numeric, 0),
      coalesce(v_item->'serial_numbers_sold', '[]'::jsonb),
      v_line
    );

    -- Stock out. Negative stock is permitted: an offline device may legitimately
    -- have sold goods the server has not heard about yet. Reports surface it.
    if nullif(v_item->>'variant_id','') is not null then
      update public.product_variants
         set stock_qty = stock_qty - (v_item->>'qty')::numeric,
             updated_at = now()
       where id = (v_item->>'variant_id')::uuid and shop_id = v_shop_id;
    end if;

    -- Consume IMEI / serials.
    for v_serial in
      select jsonb_array_elements_text(coalesce(v_item->'serial_numbers_sold', '[]'::jsonb))
    loop
      update public.serial_numbers
         set status = 'sold', invoice_id = v_invoice_id, sold_at = v_billed_at
       where shop_id = v_shop_id and serial_no = v_serial and status = 'in_stock';
    end loop;
  end loop;

  -- Khata: the ledger trigger moves customers.current_balance.
  if v_credit > 0 and v_customer is not null then
    insert into public.customer_ledger
      (shop_id, customer_id, type, amount, payment_mode, reference_id, notes, created_by)
    values
      (v_shop_id, v_customer, 'credit_sale', v_credit, null, v_invoice_id::text,
       'Credit sale ' || v_number, v_uid);
  end if;

  -- Mirror the live counter onto `shops` so the settings screen can show what
  -- the next bill will be. Purely cosmetic -- `invoice_counters` is the real
  -- record -- and skipped when a late bill from an earlier year syncs, which
  -- must not rewind the display. The flag tells the guard trigger this
  -- particular counter move is the legitimate one; `true` scopes it to this
  -- transaction so it cannot leak into another request.
  if v_shop.invoice_seq_fy is null or v_fy >= v_shop.invoice_seq_fy then
    perform set_config('nera.issuing_invoice', 'on', true);
    update public.shops
       set next_invoice_seq = v_seq + 1,
           invoice_seq_fy   = v_fy
     where id = v_shop_id;
    perform set_config('nera.issuing_invoice', 'off', true);
  end if;

  return jsonb_build_object(
    'invoice_id', v_invoice_id,
    'invoice_number', v_number,
    'billed_at', v_billed_at,
    'duplicate', false
  );
end;
$$;

-- Online checkout uses the very same path, so there is exactly one place where
-- an invoice number can be minted.
create or replace function public.finalize_invoice(p_invoice jsonb, p_items jsonb)
returns jsonb
language sql security definer set search_path = public, pg_temp as $$
  select public.sync_offline_invoice(p_invoice, p_items);
$$;

-- ===========================================================================
-- 13. RPC — CANCEL / RETURN
-- ===========================================================================
create or replace function public.cancel_invoice(p_invoice_id uuid, p_reason text default null)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_inv  public.invoices;
  v_item public.invoice_items;
begin
  select * into v_inv from public.invoices where id = p_invoice_id;
  if not found then
    raise exception 'INVOICE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if not public.is_shop_manager(v_inv.shop_id) then
    raise exception 'MANAGER_ONLY' using errcode = '42501';
  end if;
  if v_inv.status = 'cancelled' then
    return jsonb_build_object('invoice_id', v_inv.id, 'status', 'cancelled', 'already', true);
  end if;

  -- Put the goods back.
  for v_item in select * from public.invoice_items where invoice_id = p_invoice_id loop
    if v_item.variant_id is not null then
      update public.product_variants
         set stock_qty = stock_qty + v_item.qty, updated_at = now()
       where id = v_item.variant_id;
    end if;
  end loop;

  update public.serial_numbers
     set status = 'returned', invoice_id = null, sold_at = null
   where invoice_id = p_invoice_id;

  -- Reverse any credit that was extended.
  if v_inv.credit_amount > 0 and v_inv.customer_id is not null then
    insert into public.customer_ledger
      (shop_id, customer_id, type, amount, reference_id, notes, created_by)
    values
      (v_inv.shop_id, v_inv.customer_id, 'return_credit', v_inv.credit_amount,
       v_inv.id::text, 'Cancelled ' || v_inv.invoice_number || coalesce(' — ' || p_reason, ''), auth.uid());
  end if;

  update public.invoices
     set status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid(),
         notes = coalesce(notes || ' | ', '') || 'CANCELLED: ' || coalesce(p_reason, 'no reason given')
   where id = p_invoice_id;

  return jsonb_build_object('invoice_id', p_invoice_id, 'status', 'cancelled', 'already', false);
end;
$$;

-- ===========================================================================
-- 14. RPC — PLATFORM ADMIN
-- ===========================================================================
create or replace function public.admin_list_shops()
returns table (
  id uuid, name text, category text, gst_mode text, gstin text, state_code text,
  phone text, owner_name text, owner_email text, subscription_status text,
  created_at timestamptz, staff_count bigint, invoice_count bigint, gross_sales numeric
)
language sql stable security definer set search_path = public, pg_temp as $$
  select s.id, s.name, s.category, s.gst_mode, s.gstin, s.state_code, s.phone,
         coalesce(o.full_name, '')                                as owner_name,
         coalesce(u.email, '')                                    as owner_email,
         s.subscription_status, s.created_at,
         (select count(*) from public.shop_members m where m.shop_id = s.id and m.is_active),
         (select count(*) from public.invoices i where i.shop_id = s.id and i.status = 'completed'),
         coalesce((select sum(i.grand_total) from public.invoices i
                    where i.shop_id = s.id and i.status = 'completed'), 0)
    from public.shops s
    left join lateral (
      select m.full_name, m.user_id from public.shop_members m
       where m.shop_id = s.id and m.role = 'owner' order by m.created_at limit 1
    ) o on true
    left join auth.users u on u.id = o.user_id
   where public.is_platform_admin()
   order by s.created_at desc;
$$;

create or replace function public.admin_set_subscription(p_shop_id uuid, p_status text)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not public.is_platform_admin() then
    raise exception 'PLATFORM_ADMIN_ONLY' using errcode = '42501';
  end if;
  if p_status not in ('trial','active','suspended') then
    raise exception 'BAD_STATUS' using errcode = '22023';
  end if;
  update public.shops set subscription_status = p_status where id = p_shop_id;
  return jsonb_build_object('shop_id', p_shop_id, 'subscription_status', p_status);
end;
$$;

-- ===========================================================================
-- 15. RPC — STAFF MANAGEMENT
--   Cashier accounts are created by the owner signing the cashier up through
--   Supabase Auth, then linking the resulting user to the shop by email.
-- ===========================================================================
create or replace function public.add_staff_by_email(
  p_shop_id uuid, p_email text, p_full_name text, p_role text default 'cashier'
)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_user uuid;
begin
  if not public.is_shop_manager(p_shop_id) then
    raise exception 'MANAGER_ONLY' using errcode = '42501';
  end if;
  if p_role not in ('admin','cashier') then
    raise exception 'BAD_ROLE' using errcode = '22023';
  end if;

  select id into v_user from auth.users where lower(email) = lower(btrim(p_email)) limit 1;
  if v_user is null then
    raise exception 'USER_NOT_REGISTERED' using errcode = 'P0002';
  end if;

  insert into public.shop_members (shop_id, user_id, full_name, role, is_active)
  values (p_shop_id, v_user, coalesce(nullif(btrim(p_full_name), ''), p_email), p_role, true)
  on conflict (shop_id, user_id)
  do update set role = excluded.role, full_name = excluded.full_name, is_active = true;

  return jsonb_build_object('shop_id', p_shop_id, 'user_id', v_user, 'role', p_role);
end;
$$;

-- ===========================================================================
-- 16. GST SUMMARY (GSTR-1 style, HSN + slab)
-- ===========================================================================
create or replace function public.gst_summary(p_shop_id uuid, p_from date, p_to date)
returns table (
  gst_rate numeric, hsn_code text, taxable_value numeric,
  cgst numeric, sgst numeric, igst numeric, total numeric, invoice_count bigint
)
language sql stable security definer set search_path = public, pg_temp as $$
  select ii.gst_rate,
         coalesce(nullif(ii.hsn_code, ''), '—') as hsn_code,
         sum(ii.taxable_value)::numeric(14,2),
         sum(ii.cgst_amount)::numeric(14,2),
         sum(ii.sgst_amount)::numeric(14,2),
         sum(ii.igst_amount)::numeric(14,2),
         sum(ii.total)::numeric(14,2),
         count(distinct ii.invoice_id)
    from public.invoice_items ii
    join public.invoices i on i.id = ii.invoice_id
   where ii.shop_id = p_shop_id
     and i.status = 'completed'
     and public.is_shop_manager(p_shop_id)
     and (i.billed_at at time zone 'Asia/Kolkata')::date between p_from and p_to
   group by ii.gst_rate, coalesce(nullif(ii.hsn_code, ''), '—')
   order by ii.gst_rate, hsn_code;
$$;

-- ===========================================================================
-- 17. STORAGE — shop logos
-- ===========================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('shop-logos', 'shop-logos', true, 2097152,
        array['image/png','image/jpeg','image/webp','image/svg+xml'])
on conflict (id) do nothing;

drop policy if exists "shop logos are public" on storage.objects;
create policy "shop logos are public" on storage.objects for select to public
  using (bucket_id = 'shop-logos');

drop policy if exists "members upload shop logos" on storage.objects;
create policy "members upload shop logos" on storage.objects for insert to authenticated
  with check (bucket_id = 'shop-logos' and auth.uid() is not null);

drop policy if exists "members replace shop logos" on storage.objects;
create policy "members replace shop logos" on storage.objects for update to authenticated
  using (bucket_id = 'shop-logos' and owner = auth.uid());

drop policy if exists "members delete shop logos" on storage.objects;
create policy "members delete shop logos" on storage.objects for delete to authenticated
  using (bucket_id = 'shop-logos' and owner = auth.uid());

-- ===========================================================================
-- 18. GRANTS
-- ===========================================================================
grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant execute on all functions in schema public to authenticated;

-- ===========================================================================
-- 19. SEED HELP
--   Make yourself the platform owner after signing up once:
--     insert into public.platform_admins (user_id, note)
--     select id, 'founder' from auth.users where email = 'you@example.com'
--     on conflict do nothing;
-- ===========================================================================
