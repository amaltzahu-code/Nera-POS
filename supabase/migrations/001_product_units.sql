-- ===========================================================================
-- 001 — product unit constraint
--
-- Run this straight in the Supabase SQL Editor. It touches no data and drops
-- no tables, and it is safe to run more than once.
--
-- NOTE ON THE ORIGINAL DIAGNOSIS
--   `products_unit_check` in supabase/schema.sql already allows 'set' and
--   'pair' (and 'ml'). If you are seeing products_unit_check violations on
--   import, the cause is almost certainly the *value being sent* -- 'Meter',
--   'Nos', 'KGS', 'Pieces' -- not the constraint being too narrow. That is
--   fixed in the app by src/utils/units.ts.
--
--   This migration is still worth running: it proves your live constraint
--   matches the schema in this repo, and step 1 tells you whether it already
--   did.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- STEP 1 — look at what your database actually enforces today.
--          Run this on its own first.
-- ---------------------------------------------------------------------------
select conname, pg_get_constraintdef(oid) as definition
  from pg_constraint
 where conrelid = 'public.products'::regclass
   and conname in ('products_unit_check', 'products_gst_rate_check');

-- ---------------------------------------------------------------------------
-- STEP 2 — find any rows that would block a stricter constraint.
--          Expect zero. If not, step 3 tells you how to clear them.
-- ---------------------------------------------------------------------------
select id, name, unit
  from public.products
 where unit is null
    or unit not in ('pcs','kg','gm','ltr','ml','mtr','box','pair','set');

-- ---------------------------------------------------------------------------
-- STEP 3 — only if STEP 2 returned rows. Parks the unknown values on 'pcs',
--          which is what the importer now does too. Review the list first:
--          this rewrites data.
-- ---------------------------------------------------------------------------
-- update public.products
--    set unit = 'pcs', updated_at = now()
--  where unit is null
--     or unit not in ('pcs','kg','gm','ltr','ml','mtr','box','pair','set');

-- ---------------------------------------------------------------------------
-- STEP 4 — assert the constraint. Idempotent: the DROP ... IF EXISTS means
--          re-running simply re-asserts the same rule.
-- ---------------------------------------------------------------------------
alter table public.products
  drop constraint if exists products_unit_check;

alter table public.products
  add constraint products_unit_check
  check (unit in ('pcs','kg','gm','ltr','ml','mtr','box','pair','set'));

-- invoice_items.unit is a snapshot of whatever was sold and is deliberately
-- left unconstrained: a historical bill must keep printing exactly as issued,
-- even if the shop later stops using that unit.

-- ---------------------------------------------------------------------------
-- STEP 5 — confirm. The definition should now list all nine units.
-- ---------------------------------------------------------------------------
select pg_get_constraintdef(oid) as products_unit_check_now
  from pg_constraint
 where conrelid = 'public.products'::regclass
   and conname = 'products_unit_check';
