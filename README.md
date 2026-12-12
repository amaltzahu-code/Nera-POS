# NERA POS

Offline-first, multi-tenant GST billing and retail management for Indian shops — apparel,
grocery, mobile and electronics, and vehicle accessories.

An installable PWA. The till keeps selling with no internet, prints a receipt immediately,
and reconciles with the server on its own once the connection returns.

---

## What it does

**Billing**
- Split catalogue/cart on desktop, tabbed on phones and tablets
- Camera scanning (`html5-qrcode`) plus USB/Bluetooth wedge scanners, which work anywhere in
  the app without clicking into a field first
- Fractional quantities (`0.250 kg`), per-line and whole-bill discounts, hold/resume bills
- Cash, UPI (with a payment QR generated on the device), card, udhaar and split payments
- Keyboard-first: `F2` search · `F4` discount · `F8` checkout · `F9` hold · `Esc` clear

**GST**
- CGST + SGST within the state, IGST across it, decided from the customer's state or GSTIN
- MRP (tax-inclusive) and net (tax-exclusive) pricing
- Tax Invoice / Bill of Supply / Retail Invoice, chosen by the shop's registration
- GSTR-1 style HSN and rate-wise summaries, CSV export

**Stock**
- Variant matrix generator — `S,M,L` × `Red,Blue` becomes six priced SKUs with codes
- IMEI/serial capture, expiry dates, low-stock alerts
- CSV import/export, Code 128 barcode label sheets

**Khata (credit)**
- Per-customer ledger with a running balance maintained by a database trigger
- Payment recording, credit limits, one-click WhatsApp reminders

**Printing** — 58 mm, 80 mm and A4, from CSS `@media print`. No PDF library, works offline.

**Roles** — `super_admin` (platform console), `owner`/`admin`, and `cashier`, who can bill and
look things up but cannot see margins, edit stock, cancel bills or reach settings.

---

## Setup

### 1. Database

Create a project at [supabase.com/dashboard](https://supabase.com/dashboard), open
**SQL Editor → New query**, paste all of [`supabase/schema.sql`](supabase/schema.sql) and run it.
It is idempotent — re-running it is safe and is how you apply updates.

Make yourself the platform owner after signing up once:

```sql
insert into public.platform_admins (user_id, note)
select id, 'founder' from auth.users where email = 'you@example.com'
on conflict do nothing;
```

### 2. Environment

```bash
cp .env.example .env
```

Fill in the Project URL and the **anon public** key from **Project Settings → API**.

> Never put the `service_role` key in a `VITE_` variable. Everything with that prefix is
> compiled into the JavaScript your customers download.

### 3. Run

```bash
npm install
npm run dev
```

The first account to sign up is taken through a wizard that creates the shop and makes them
its owner.

### 4. Deploy

Netlify is pre-configured (`netlify.toml`, `public/_redirects`):

```bash
npm run build      # -> dist/
```

Point Netlify at the repo, or drag `dist/` in. Set `VITE_SUPABASE_URL` and
`VITE_SUPABASE_ANON_KEY` under **Site settings → Environment variables**.

---

## How the offline path works

Checkout never touches the network on the critical path:

1. Price the cart (`src/utils/gstCalculator.ts`)
2. Write the invoice to IndexedDB — **it now exists, whatever happens next**
3. Deduct cached stock so the next customer cannot be oversold
4. Queue it in the outbox
5. Return, and print

Each queued bill carries an `offline_temp_id` of `OFF-<device>-<timestamp>-<rand>`. The
server's `sync_offline_invoice` RPC is idempotent on it, so a retry after an ambiguous
failure — request sent, response lost — returns the number already issued instead of
billing the customer twice. The outbox retries with exponential backoff on reconnect, on
tab focus, and every 30 seconds.

**Invoice numbers are only ever issued by the server**, inside one transaction that also
deducts stock, consumes serials and posts the khata entry. Until a bill syncs it shows a
`DRAFT-` reference; the badge in the top bar is green only when nothing is outstanding.

Counters are kept per shop **per financial year** (`invoice_counters`), which is what lets a
till that spent the weekend offline over 31 March hand in its March bills in April: they
continue last year's series instead of restarting it and re-issuing a live number.

---

## Tests

```bash
npm test        # 81 unit tests — GST engine, receipts, CSV, units, onboarding exits
npm run test:db # 68 database tests — needs a local PostgreSQL on PATH
npm run lint    # TypeScript, zero errors
```

`npm run test:db` builds a throwaway cluster in `$TMPDIR`, stands in for the Supabase-specific
pieces (`supabase/tests/00_supabase_shim.sql`), loads `schema.sql` twice to prove it is
idempotent, and then exercises the real thing:

- **Billing** — numbering, idempotent replay, stock, IMEI, khata, cancellation, a *cashier*
  completing a sale end to end
- **Security** — tenant isolation across every table, privilege escalation, cashier limits,
  subscription enforcement
- **Numbering** — financial-year rollover, late sync across the year end, 25 bills with no
  gaps or repeats
- **Constraints** — every unit and GST slab the app offers is accepted by the database, and
  un-normalised values are still refused

Set `PGBIN` if `initdb`/`psql` are not on your `PATH`:

```bash
PGBIN="/c/Program Files/PostgreSQL/17/bin" npm run test:db
```

---

## Layout

```
supabase/
  schema.sql              tables, RLS, triggers, RPCs — the whole backend
  migrations/             standalone snippets to run against a live project
  tests/                  database test suite + runner
src/
  lib/supabase.ts         client, timeouts, human-readable errors
  lib/upi.tsx             UPI deep links and on-device QR
  db/dexie.ts             the local mirror and the outbox
  services/
    syncEngine.ts         outbox: queue, retry, idempotent push
    dataSync.ts           incremental pull with per-table watermarks
    checkout.ts           cart -> bill, local-first
    catalog.ts            offline search and ranking
  utils/gstCalculator.ts  the GST engine
  utils/units.ts          unit + GST-slab normalisation for imported data
  components/print/       58 mm, 80 mm and A4 documents
  pages/                  POS, Inventory, Khata, Invoices, Reports, Settings, Staff, Admin
```

---

## Notes on a few decisions

**A bill-level discount is apportioned across lines before tax.** A discount reduces the
taxable value of the goods it was given against, so apportioning is the only way the
resulting CGST/SGST/IGST figures are defensible. The apportioned parts are forced to add
back to exactly the discount granted.

**`customers.current_balance` is written only by a trigger** on `customer_ledger`. The ledger
is the single source of truth; no application path can let the running total drift from its
own history.

**RLS is `ENABLE`, not `FORCE`.** API roles are never the table owner, so policies apply to
every client request. `FORCE` would also apply them to the owner — the role `SECURITY DEFINER`
RPCs run as — and a cashier's checkout would be unable to deduct stock or claim a number.

**Cancelled invoices are kept.** GST does not allow deleting a number that has been issued, so
cancellation restores stock, reverses the credit and marks the bill.

**Imported units and tax slabs are normalised, not rejected.** `products.unit` and
`products.gst_rate` sit behind CHECK constraints, and a spreadsheet from a working shop is
full of `Meter`, `Nos.` and `KGS`. Those are mapped in `src/utils/units.ts` before anything
reaches the database, and the import preview shows every value it had to rewrite — an
unrecognised unit becomes `pcs` rather than aborting the whole import, because a wrong label
takes seconds to correct whereas a refused import leaves the owner with no catalogue.
