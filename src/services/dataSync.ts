import { supabase, withTimeout } from '@/lib/supabase'
import { db, getMeta, setMeta } from '@/db/dexie'
import type { Customer, Invoice, Product, ProductVariant, SerialNumber, Shop } from '@/types'

/**
 * Pull side of the sync: Postgres -> IndexedDB.
 *
 * Pulls are incremental. Each table keeps a watermark (the newest updated_at
 * seen) in `meta`, so a till that has been running all day re-downloads only
 * what actually changed. The first pull after login has no watermark and
 * fetches everything.
 */

const PAGE = 1000

const wmKey = (shopId: string, table: string) => `wm:${shopId}:${table}`

async function pullTable<T extends { updated_at?: string }>(
  shopId: string,
  table: 'products' | 'product_variants' | 'customers',
  store: (rows: T[]) => Promise<unknown>,
): Promise<number> {
  const since = await getMeta<string | null>(wmKey(shopId, table), null)
  let from = 0
  let total = 0
  let newest = since

  for (;;) {
    let query = supabase
      .from(table)
      .select('*')
      .eq('shop_id', shopId)
      .order('updated_at', { ascending: true })
      .range(from, from + PAGE - 1)

    if (since) query = query.gt('updated_at', since)

    const { data, error } = await withTimeout(query, 15000, `pull ${table}`)
    if (error) throw error
    const rows = (data ?? []) as T[]
    if (rows.length === 0) break

    await store(rows)
    total += rows.length

    const last = rows[rows.length - 1]?.updated_at
    if (last && (!newest || last > newest)) newest = last

    if (rows.length < PAGE) break
    from += PAGE
  }

  if (newest) await setMeta(wmKey(shopId, table), newest)
  return total
}

export interface PullResult {
  shop: Shop | null
  products: number
  variants: number
  customers: number
  serials: number
  invoices: number
  at: number
}

/**
 * Refresh the local mirror for one shop. Safe to call often; it is cheap once
 * the watermarks are warm. Throws only on a hard failure — callers treat a
 * throw as "stay on cached data".
 */
export async function pullShopData(shopId: string): Promise<PullResult> {
  const { data: shopRow, error: shopErr } = await withTimeout(
    supabase.from('shops').select('*').eq('id', shopId).single(),
    12000,
    'pull shop',
  )
  if (shopErr) throw shopErr
  const shop = shopRow as Shop
  await db.shops.put(shop)

  const products = await pullTable<Product>(shopId, 'products', (rows) =>
    db.products.bulkPut(rows),
  )
  const variants = await pullTable<ProductVariant>(shopId, 'product_variants', (rows) =>
    db.variants.bulkPut(rows),
  )
  const customers = await pullTable<Customer>(shopId, 'customers', (rows) =>
    db.customers.bulkPut(rows),
  )

  // Serials have no updated_at; only unsold ones matter at the till, and the
  // set is small, so it is refetched whole.
  const { data: serialRows } = await withTimeout(
    supabase.from('serial_numbers').select('*').eq('shop_id', shopId).eq('status', 'in_stock'),
    15000,
    'pull serials',
  )
  const serials = (serialRows ?? []) as SerialNumber[]
  await db.transaction('rw', db.serials, async () => {
    await db.serials.where('shop_id').equals(shopId).delete()
    if (serials.length) await db.serials.bulkPut(serials)
  })

  // Recent invoice history, for reprint and today's-sales views while offline.
  const { data: invoiceRows } = await withTimeout(
    supabase
      .from('invoices')
      .select('*')
      .eq('shop_id', shopId)
      .order('billed_at', { ascending: false })
      .limit(300),
    15000,
    'pull invoices',
  )
  const invoices = (invoiceRows ?? []) as Invoice[]
  if (invoices.length) await db.invoices.bulkPut(invoices)

  await setMeta(`lastPull:${shopId}`, Date.now())

  return {
    shop,
    products,
    variants,
    customers,
    serials: serials.length,
    invoices: invoices.length,
    at: Date.now(),
  }
}

/** Timestamp of the last successful pull, for the "synced 2 min ago" label. */
export const lastPullAt = (shopId: string) => getMeta<number | null>(`lastPull:${shopId}`, null)

/**
 * Forget the watermarks so the next pull re-downloads everything. Used by the
 * "Reload catalogue" button when a device looks out of step.
 */
export async function resetMirror(shopId: string): Promise<void> {
  await Promise.all([
    setMeta(wmKey(shopId, 'products'), null),
    setMeta(wmKey(shopId, 'product_variants'), null),
    setMeta(wmKey(shopId, 'customers'), null),
  ])
  await db.transaction('rw', [db.products, db.variants, db.customers], async () => {
    await db.products.where('shop_id').equals(shopId).delete()
    await db.variants.where('shop_id').equals(shopId).delete()
    await db.customers.where('shop_id').equals(shopId).delete()
  })
}
