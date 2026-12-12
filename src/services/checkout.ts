import { db } from '@/db/dexie'
import { newOfflineTempId } from '@/lib/device'
import { syncEngine } from '@/services/syncEngine'
import { adjustLocalStock } from '@/services/catalog'
import { calcCartTotals } from '@/utils/gstCalculator'
import type {
  CartLine, Customer, Invoice, InvoiceItem, InvoiceWithItems,
  PaymentMode, Shop, ShopMember,
} from '@/types'

/**
 * Turning a cart into a bill.
 *
 * The order of operations here is deliberate and is the heart of the
 * offline-first promise:
 *
 *   1. price the cart
 *   2. write the invoice to IndexedDB (it now exists, come what may)
 *   3. deduct local stock, so the next customer cannot be oversold
 *   4. hand it to the outbox
 *   5. return — the caller prints
 *
 * Nothing in that sequence touches the network. Step 4 may or may not reach
 * Postgres; either way the sale is recorded and the receipt prints.
 */

export interface CheckoutInput {
  shop: Shop
  member: ShopMember
  lines: CartLine[]
  customer: Customer | null
  billDiscount: number
  paymentMode: PaymentMode
  /** Cash actually taken. The remainder becomes khata credit. */
  paidAmount: number
  paymentSplit?: Record<string, number>
  notes?: string
}

export interface CheckoutResult {
  /** Local, provisional invoice. invoice_number is a placeholder until sync. */
  invoice: Invoice
  items: InvoiceItem[]
  offlineTempId: string
  /** True when the bill went straight to the server and got a real number. */
  synced: boolean
}

export async function checkout(input: CheckoutInput): Promise<CheckoutResult> {
  const { shop, member, lines, customer, billDiscount, paymentMode } = input

  if (lines.length === 0) throw new Error('Cannot bill an empty cart.')

  const totals = calcCartTotals(lines, {
    gstMode: shop.gst_mode,
    shopStateCode: shop.state_code,
    customerStateCode: customer?.state_code ?? null,
    billDiscount,
  })

  const paidAmount = Math.min(Math.max(0, input.paidAmount), totals.grand_total)
  const creditAmount = Number((totals.grand_total - paidAmount).toFixed(2))

  if (creditAmount > 0 && !customer) {
    throw new Error('Select a customer before putting an amount on credit.')
  }

  const offlineTempId = newOfflineTempId()
  const billedAt = new Date().toISOString()

  const items: InvoiceItem[] = totals.lines.map((line, index) => ({
    shop_id: shop.id,
    variant_id: line.variant_id,
    product_name: line.name,
    variant_label: line.variant_label,
    sku: line.sku,
    hsn_code: line.hsn_code,
    qty: line.qty,
    unit: line.unit,
    unit_price: line.unit_price,
    tax_inclusive: line.tax_inclusive,
    discount: line.tax.discount,
    gst_rate: line.gst_rate,
    taxable_value: line.tax.taxable_value,
    tax_amount: line.tax.tax_amount,
    cgst_amount: line.tax.cgst_amount,
    sgst_amount: line.tax.sgst_amount,
    igst_amount: line.tax.igst_amount,
    total: line.tax.total,
    cost_price: line.cost_price,
    serial_numbers_sold: line.serials ?? [],
    line_no: index + 1,
  }))

  // The local id doubles as the provisional invoice number, so a reprint
  // before sync still shows something meaningful and traceable.
  const invoice: Invoice = {
    id: offlineTempId,
    shop_id: shop.id,
    offline_temp_id: offlineTempId,
    invoice_number: `DRAFT-${offlineTempId.slice(-6).toUpperCase()}`,
    customer_id: customer?.id ?? null,
    customer_name: customer?.name ?? null,
    customer_phone: customer?.phone ?? null,
    customer_gstin: customer?.gstin ?? null,
    cashier_id: member.user_id,
    cashier_name: member.full_name,
    supply_type: totals.supply_type,
    subtotal: totals.subtotal,
    discount_amount: totals.discount_amount,
    cgst_amount: totals.cgst_amount,
    sgst_amount: totals.sgst_amount,
    igst_amount: totals.igst_amount,
    round_off: totals.round_off,
    grand_total: totals.grand_total,
    paid_amount: paidAmount,
    credit_amount: creditAmount,
    payment_mode: paymentMode,
    payment_split: input.paymentSplit ?? {},
    notes: input.notes ?? null,
    status: 'completed',
    cancelled_at: null,
    billed_at: billedAt,
    created_at: billedAt,
  }

  // 2 — persist locally first.
  await db.invoices.put(invoice)
  await db.invoiceItems.bulkPut(
    items.map((it, i) => ({ ...it, id: `${offlineTempId}-${i}`, invoice_id: offlineTempId })),
  )

  // 3 — local stock, and local serial status.
  await adjustLocalStock(
    items
      .filter((i) => i.variant_id)
      .map((i) => ({ variant_id: i.variant_id!, qty: i.qty })),
  )
  const soldSerials = items.flatMap((i) => i.serial_numbers_sold)
  if (soldSerials.length) {
    await db.transaction('rw', db.serials, async () => {
      for (const sn of soldSerials) {
        const row = await db.serials.where('serial_no').equals(sn).first()
        if (row) await db.serials.update(row.id, { status: 'sold' })
      }
    })
  }

  // 4 — hand to the outbox. It flushes on its own schedule.
  const payload: InvoiceWithItems = { invoice, items }
  await syncEngine.enqueue(payload)

  // 5 — give the caller something to print straight away. If the network is
  // healthy the outbox usually lands within a second; wait briefly for the
  // real number so the printed receipt carries it.
  const synced = await waitForNumber(offlineTempId, 1200)
  const finalInvoice = (await db.invoices.get(offlineTempId)) ?? invoice

  return {
    invoice: synced
      ? ((await findSynced(offlineTempId)) ?? finalInvoice)
      : finalInvoice,
    items,
    offlineTempId,
    synced,
  }
}

/** Poll briefly for the outbox to clear this bill. Never blocks for long. */
async function waitForNumber(offlineTempId: string, ms: number): Promise<boolean> {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    const stillPending = await db.pending.get(offlineTempId)
    if (!stillPending) return true
    await new Promise((r) => setTimeout(r, 120))
  }
  return false
}

async function findSynced(offlineTempId: string): Promise<Invoice | undefined> {
  const rows = await db.invoices.where('offline_temp_id').equals(offlineTempId).toArray()
  return rows.find((r) => !r.invoice_number.startsWith('DRAFT-')) ?? rows[0]
}

/** WhatsApp bill summary — the way most Indian shops "email" a receipt. */
export function buildWhatsAppMessage(
  shop: Shop,
  invoice: Invoice,
  items: InvoiceItem[],
): string {
  const lines = items
    .map((i) => `• ${i.product_name} × ${i.qty} = ₹${i.total.toFixed(2)}`)
    .join('\n')

  const credit =
    invoice.credit_amount > 0 ? `\n*Balance due: ₹${invoice.credit_amount.toFixed(2)}*` : ''

  const upi = shop.upi_id && invoice.credit_amount > 0 ? `\nPay by UPI: ${shop.upi_id}` : ''

  return [
    `*${shop.name}*`,
    shop.phone ? `${shop.phone}` : '',
    '',
    `Bill: ${invoice.invoice_number}`,
    `Date: ${new Date(invoice.billed_at).toLocaleString('en-IN')}`,
    '',
    lines,
    '',
    `Total: *₹${invoice.grand_total.toFixed(2)}*`,
    `Paid: ₹${invoice.paid_amount.toFixed(2)} (${invoice.payment_mode})${credit}${upi}`,
    '',
    shop.receipt_footer ?? 'Thank you!',
  ]
    .filter((l) => l !== '')
    .join('\n')
}

export function whatsappLink(phone: string | null, message: string): string {
  const digits = (phone ?? '').replace(/\D/g, '')
  const to = digits.length === 10 ? `91${digits}` : digits
  const text = encodeURIComponent(message)
  return to ? `https://wa.me/${to}?text=${text}` : `https://wa.me/?text=${text}`
}
