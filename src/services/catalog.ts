import { db } from '@/db/dexie'
import type { CatalogItem, Product, ProductVariant } from '@/types'

/**
 * Catalogue reads always go to IndexedDB, never to the network — on purpose.
 * The till must behave identically whether or not there is signal, and a local
 * read is also far faster than a round trip, which is what makes scan-to-cart
 * feel instant.
 */

export async function loadCatalog(shopId: string): Promise<CatalogItem[]> {
  const [products, variants] = await Promise.all([
    db.products.where('shop_id').equals(shopId).toArray(),
    db.variants.where('shop_id').equals(shopId).toArray(),
  ])

  const byId = new Map(products.map((p) => [p.id, p]))
  const items: CatalogItem[] = []
  for (const v of variants) {
    if (!v.is_active) continue
    const product = byId.get(v.product_id)
    if (!product || !product.is_active) continue
    items.push({ ...v, product })
  }
  return items.sort((a, b) => a.product.name.localeCompare(b.product.name))
}

/** Exact barcode hit — what a wedge scanner needs. */
export async function findByBarcode(shopId: string, code: string): Promise<CatalogItem | null> {
  const trimmed = code.trim()
  if (!trimmed) return null

  let variant = await db.variants.where('barcode').equals(trimmed).first()
  if (!variant || variant.shop_id !== shopId) {
    // Some shops print the SKU as the barcode.
    variant = await db.variants.where('sku').equals(trimmed).first()
  }
  if (!variant || variant.shop_id !== shopId || !variant.is_active) return null

  const product = await db.products.get(variant.product_id)
  if (!product) return null
  return { ...variant, product }
}

const norm = (s: string | null | undefined) => (s ?? '').toLowerCase()

/**
 * Ranked search across name, brand, SKU, barcode, category and — for auto and
 * mobile accessory shops — the compatible-model tags, so a cashier can type
 * "Pulsar 150" and get every part that fits it.
 */
export function searchCatalog(items: CatalogItem[], rawQuery: string, limit = 60): CatalogItem[] {
  const query = rawQuery.trim().toLowerCase()
  if (!query) return items.slice(0, limit)

  const terms = query.split(/\s+/).filter(Boolean)

  const scored: Array<{ item: CatalogItem; score: number }> = []

  for (const item of items) {
    const name = norm(item.product.name)
    const brand = norm(item.product.brand)
    const sku = norm(item.sku)
    const barcode = norm(item.barcode)
    const label = norm(item.variant_label)
    const category = norm(item.product.category_name)
    const models = norm(item.product.compatible_models)
    const haystack = `${name} ${brand} ${sku} ${barcode} ${label} ${category} ${models}`

    // Every term must appear somewhere, so "red shirt l" narrows properly.
    if (!terms.every((t) => haystack.includes(t))) continue

    let score = 0
    if (barcode === query || sku === query) score += 1000
    if (name.startsWith(query)) score += 200
    if (name.includes(query)) score += 100
    if (brand.startsWith(query)) score += 60
    if (models.includes(query)) score += 50
    if (category.includes(query)) score += 20
    if (item.stock_qty > 0) score += 10
    // Shorter names that match are usually the better hit.
    score -= Math.min(name.length, 40) / 10

    scored.push({ item, score })
  }

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((s) => s.item)
}

export function categoriesOf(items: CatalogItem[]): string[] {
  const set = new Set<string>()
  for (const i of items) {
    const c = i.product.category_name?.trim()
    if (c) set.add(c)
  }
  return [...set].sort((a, b) => a.localeCompare(b))
}

/** Locally adjust stock after an offline sale, so the next bill sees it. */
export async function adjustLocalStock(
  deltas: Array<{ variant_id: string; qty: number }>,
): Promise<void> {
  await db.transaction('rw', db.variants, async () => {
    for (const d of deltas) {
      const v = await db.variants.get(d.variant_id)
      if (!v) continue
      await db.variants.update(d.variant_id, {
        stock_qty: Number((v.stock_qty - d.qty).toFixed(3)),
      } as Partial<ProductVariant>)
    }
  })
}

export async function lowStockItems(shopId: string): Promise<CatalogItem[]> {
  const items = await loadCatalog(shopId)
  return items
    .filter((i) => i.low_stock_threshold > 0 && i.stock_qty <= i.low_stock_threshold)
    .sort((a, b) => a.stock_qty - b.stock_qty)
}

export async function availableSerials(variantId: string): Promise<string[]> {
  const rows = await db.serials.where('variant_id').equals(variantId).toArray()
  return rows.filter((r) => r.status === 'in_stock').map((r) => r.serial_no).sort()
}

/** Human label for a product in a given shop category. */
export function describeVariant(item: CatalogItem): string {
  const bits: string[] = []
  if (item.product.brand) bits.push(item.product.brand)
  if (item.variant_label && item.variant_label !== 'Default') bits.push(item.variant_label)
  return bits.join(' · ')
}

export type { Product, ProductVariant }
