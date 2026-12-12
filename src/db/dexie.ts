import Dexie, { type Table } from 'dexie'
import type {
  Customer,
  HeldBill,
  Invoice,
  InvoiceItem,
  LedgerEntry,
  PendingInvoice,
  Product,
  ProductVariant,
  SerialNumber,
  Shop,
  ShopMember,
} from '@/types'

/**
 * The local mirror.
 *
 * Everything the POS screen needs to sell — catalogue, customers, shop
 * settings — lives here, so a till keeps billing through a dead connection.
 * `pending` is the outbox: bills that have been printed and handed to the
 * customer but not yet acknowledged by Postgres.
 */

export interface MetaRow {
  key: string
  value: unknown
  updated_at: number
}

class NeraDB extends Dexie {
  shops!: Table<Shop, string>
  members!: Table<ShopMember, string>
  products!: Table<Product, string>
  variants!: Table<ProductVariant, string>
  serials!: Table<SerialNumber, string>
  customers!: Table<Customer, string>
  ledger!: Table<LedgerEntry, string>
  invoices!: Table<Invoice, string>
  invoiceItems!: Table<InvoiceItem & { id: string }, string>
  pending!: Table<PendingInvoice, string>
  held!: Table<HeldBill, string>
  meta!: Table<MetaRow, string>

  constructor() {
    super('nera_pos')

    this.version(1).stores({
      shops: 'id',
      members: 'id, shop_id, user_id',
      // Compound indexes let the catalogue filter by shop without a full scan.
      products: 'id, shop_id, [shop_id+is_active], category_name, updated_at',
      variants: 'id, shop_id, product_id, [shop_id+is_active], sku, barcode, updated_at',
      serials: 'id, shop_id, variant_id, serial_no, [variant_id+status]',
      customers: 'id, shop_id, phone, [shop_id+is_active], updated_at',
      ledger: 'id, shop_id, customer_id, created_at',
      invoices: 'id, shop_id, invoice_number, offline_temp_id, billed_at, customer_id',
      invoiceItems: 'id, invoice_id, shop_id, variant_id',
      pending: 'offline_temp_id, shop_id, created_at',
      held: 'id, shop_id, created_at',
      meta: 'key',
    })
  }
}

export const db = new NeraDB()

// ---------------------------------------------------------------------------
// meta helpers — sync watermarks and small bits of device state
// ---------------------------------------------------------------------------
export async function getMeta<T>(key: string, fallback: T): Promise<T> {
  try {
    const row = await db.meta.get(key)
    return row ? (row.value as T) : fallback
  } catch {
    return fallback
  }
}

export async function setMeta(key: string, value: unknown): Promise<void> {
  await db.meta.put({ key, value, updated_at: Date.now() })
}

/** Clears tenant data on sign-out so a shared till never leaks between shops. */
export async function clearShopData(): Promise<void> {
  await db.transaction(
    'rw',
    [db.shops, db.members, db.products, db.variants, db.serials, db.customers, db.ledger, db.invoices, db.invoiceItems, db.held, db.meta],
    async () => {
      await Promise.all([
        db.shops.clear(),
        db.members.clear(),
        db.products.clear(),
        db.variants.clear(),
        db.serials.clear(),
        db.customers.clear(),
        db.ledger.clear(),
        db.invoices.clear(),
        db.invoiceItems.clear(),
        db.held.clear(),
        db.meta.clear(),
      ])
    },
  )
  // `pending` is deliberately left alone: unsynced bills must survive a
  // sign-out, otherwise a cashier logging off loses real sales.
}

/** True when there is unsynced money sitting on this device. */
export async function hasUnsyncedWork(): Promise<boolean> {
  return (await db.pending.count()) > 0
}
