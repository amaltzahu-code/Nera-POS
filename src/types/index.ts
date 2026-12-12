// ---------------------------------------------------------------------------
// Domain types. These mirror supabase/schema.sql exactly; if you change one,
// change the other.
// ---------------------------------------------------------------------------

export type ShopCategory =
  | 'apparel'
  | 'supermarket'
  | 'mobile_electronics'
  | 'auto_accessories'
  | 'general'

export type GstMode = 'regular_gst' | 'composition' | 'non_gst'
export type PrintFormat = '58mm' | '80mm' | 'a4'
export type SubscriptionStatus = 'trial' | 'active' | 'suspended'
export type Role = 'owner' | 'admin' | 'cashier'
export type Unit = 'pcs' | 'kg' | 'gm' | 'ltr' | 'ml' | 'mtr' | 'box' | 'pair' | 'set'
export type GstRate = 0 | 0.25 | 3 | 5 | 12 | 18 | 28
export type SupplyType = 'intra_state' | 'inter_state' | 'non_gst'
export type PaymentMode = 'cash' | 'upi' | 'card' | 'credit' | 'split'
export type InvoiceStatus = 'completed' | 'cancelled'
export type LedgerType = 'credit_sale' | 'payment_received' | 'return_credit' | 'opening_balance'
export type SerialStatus = 'in_stock' | 'sold' | 'returned'

export interface Shop {
  id: string
  name: string
  category: ShopCategory
  gst_mode: GstMode
  gstin: string | null
  state_code: string
  address: string | null
  phone: string | null
  email: string | null
  logo_url: string | null
  upi_id: string | null
  invoice_prefix: string
  next_invoice_seq: number
  invoice_seq_fy: string | null
  print_format: PrintFormat
  receipt_header: string | null
  receipt_footer: string | null
  subscription_status: SubscriptionStatus
  trial_ends_at: string | null
  created_at: string
  updated_at: string
}

export interface ShopMember {
  id: string
  shop_id: string
  user_id: string
  full_name: string
  phone: string | null
  role: Role
  is_active: boolean
  created_at: string
}

export interface Product {
  id: string
  shop_id: string
  name: string
  brand: string | null
  category_name: string | null
  hsn_code: string | null
  gst_rate: GstRate
  tax_inclusive: boolean
  unit: Unit
  track_serial: boolean
  has_variants: boolean
  compatible_models: string | null
  image_url: string | null
  is_active: boolean
  created_at?: string
  updated_at: string
}

export interface ProductVariant {
  id: string
  shop_id: string
  product_id: string
  sku: string
  barcode: string | null
  variant_label: string
  purchase_price: number
  mrp: number
  selling_price: number
  stock_qty: number
  low_stock_threshold: number
  expiry_date: string | null
  is_active: boolean
  created_at?: string
  updated_at: string
}

/** A variant joined to its parent product — what the POS catalogue actually renders. */
export interface CatalogItem extends ProductVariant {
  product: Product
}

export interface SerialNumber {
  id: string
  shop_id: string
  variant_id: string
  serial_no: string
  status: SerialStatus
  invoice_id: string | null
  sold_at: string | null
  created_at?: string
}

export interface Customer {
  id: string
  shop_id: string
  name: string
  phone: string | null
  gstin: string | null
  state_code: string | null
  address: string | null
  credit_limit: number
  current_balance: number
  is_active: boolean
  created_at?: string
  updated_at: string
}

export interface LedgerEntry {
  id: string
  shop_id: string
  customer_id: string
  type: LedgerType
  amount: number
  payment_mode: string | null
  reference_id: string | null
  notes: string | null
  created_by: string | null
  created_at: string
}

export interface Invoice {
  id: string
  shop_id: string
  offline_temp_id: string
  invoice_number: string
  customer_id: string | null
  customer_name: string | null
  customer_phone: string | null
  customer_gstin: string | null
  cashier_id: string | null
  cashier_name: string | null
  supply_type: SupplyType
  subtotal: number
  discount_amount: number
  cgst_amount: number
  sgst_amount: number
  igst_amount: number
  round_off: number
  grand_total: number
  paid_amount: number
  credit_amount: number
  payment_mode: PaymentMode
  payment_split: Record<string, number>
  notes: string | null
  status: InvoiceStatus
  cancelled_at: string | null
  billed_at: string
  created_at: string
}

export interface InvoiceItem {
  id?: string
  shop_id: string
  invoice_id?: string
  variant_id: string | null
  product_name: string
  variant_label: string | null
  sku: string | null
  hsn_code: string | null
  qty: number
  unit: Unit
  unit_price: number
  tax_inclusive: boolean
  discount: number
  gst_rate: GstRate
  taxable_value: number
  tax_amount: number
  cgst_amount: number
  sgst_amount: number
  igst_amount: number
  total: number
  cost_price: number
  serial_numbers_sold: string[]
  line_no: number
}

/** An invoice plus its lines, as held locally before and after sync. */
export interface InvoiceWithItems {
  invoice: Omit<Invoice, 'id' | 'invoice_number' | 'created_at'> & {
    id?: string
    invoice_number?: string
  }
  items: InvoiceItem[]
}

// ---------------------------------------------------------------------------
// Cart (POS-screen state, never persisted to Postgres directly)
// ---------------------------------------------------------------------------

export interface CartLine {
  /** Stable key for React and for merging repeat scans. */
  key: string
  variant_id: string
  product_id: string
  name: string
  variant_label: string
  sku: string
  barcode: string | null
  hsn_code: string | null
  unit: Unit
  gst_rate: GstRate
  tax_inclusive: boolean
  /** Price per unit as typed/shown. Inclusive of tax when tax_inclusive. */
  unit_price: number
  mrp: number
  cost_price: number
  qty: number
  /** Flat rupee discount on this line (not a percentage). */
  discount: number
  track_serial: boolean
  serials: string[]
  stock_qty: number
}

export interface HeldBill {
  id: string
  shop_id: string
  label: string
  lines: CartLine[]
  customer_id: string | null
  bill_discount: number
  created_at: number
}

export type SyncState = 'online' | 'syncing' | 'offline' | 'error'

export interface PendingInvoice {
  offline_temp_id: string
  shop_id: string
  payload: InvoiceWithItems
  attempts: number
  last_error: string | null
  created_at: number
  /** Set once the server has issued the real number. */
  synced_number?: string
}
