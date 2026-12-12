import { describe, it, expect } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { ReceiptDocument } from './Receipt'
import { calcCartTotals } from '@/utils/gstCalculator'
import type { CartLine, GstMode, Invoice, InvoiceItem, Shop } from '@/types'

/**
 * Renders the real receipt components. This is the end-to-end check that what
 * the cashier hands the customer carries the same numbers the GST engine
 * produced — a mistake here is a mistake on a legal document.
 */

function makeShop(over: Partial<Shop> = {}): Shop {
  return {
    id: 'shop-1',
    name: 'Sri Lakshmi Textiles',
    category: 'apparel',
    gst_mode: 'regular_gst',
    gstin: '33AAAAA0000A1Z5',
    state_code: '33',
    address: '12, Gandhi Road, Coimbatore',
    phone: '9876543210',
    email: null,
    logo_url: null,
    upi_id: 'lakshmi@okaxis',
    invoice_prefix: 'INV',
    next_invoice_seq: 2,
    invoice_seq_fy: '26-27',
    print_format: '80mm',
    receipt_header: null,
    receipt_footer: 'Thank you! Visit again.',
    subscription_status: 'active',
    trial_ends_at: null,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...over,
  }
}

function makeLine(over: Partial<CartLine> = {}): CartLine {
  return {
    key: 'k',
    variant_id: 'v1',
    product_id: 'p1',
    name: 'Cotton T-Shirt',
    variant_label: 'Size: M | Color: Black',
    sku: 'TSHIRT-M-BLK',
    barcode: null,
    hsn_code: '6109',
    unit: 'pcs',
    gst_rate: 5,
    tax_inclusive: true,
    unit_price: 399,
    mrp: 499,
    cost_price: 180,
    qty: 1,
    discount: 0,
    track_serial: false,
    serials: [],
    stock_qty: 10,
    ...over,
  }
}

/** Price a cart, then shape it exactly as checkout() would for printing. */
function bill(lines: CartLine[], gstMode: GstMode, customerState?: string) {
  const shop = makeShop({ gst_mode: gstMode })
  const totals = calcCartTotals(lines, {
    gstMode,
    shopStateCode: shop.state_code,
    customerStateCode: customerState ?? null,
  })

  const items: InvoiceItem[] = totals.lines.map((l, i) => ({
    shop_id: shop.id,
    variant_id: l.variant_id,
    product_name: l.name,
    variant_label: l.variant_label,
    sku: l.sku,
    hsn_code: l.hsn_code,
    qty: l.qty,
    unit: l.unit,
    unit_price: l.unit_price,
    tax_inclusive: l.tax_inclusive,
    discount: l.tax.discount,
    gst_rate: l.gst_rate,
    taxable_value: l.tax.taxable_value,
    tax_amount: l.tax.tax_amount,
    cgst_amount: l.tax.cgst_amount,
    sgst_amount: l.tax.sgst_amount,
    igst_amount: l.tax.igst_amount,
    total: l.tax.total,
    cost_price: l.cost_price,
    serial_numbers_sold: l.serials,
    line_no: i + 1,
  }))

  const invoice: Invoice = {
    id: 'inv-1',
    shop_id: shop.id,
    offline_temp_id: 'OFF-abc-1',
    invoice_number: 'INV/26-27/0001',
    customer_id: null,
    customer_name: 'Ramesh Kumar',
    customer_phone: '9876543211',
    customer_gstin: null,
    cashier_id: null,
    cashier_name: 'Priya',
    supply_type: totals.supply_type,
    subtotal: totals.subtotal,
    discount_amount: totals.discount_amount,
    cgst_amount: totals.cgst_amount,
    sgst_amount: totals.sgst_amount,
    igst_amount: totals.igst_amount,
    round_off: totals.round_off,
    grand_total: totals.grand_total,
    paid_amount: totals.grand_total,
    credit_amount: 0,
    payment_mode: 'cash',
    payment_split: {},
    notes: null,
    status: 'completed',
    cancelled_at: null,
    billed_at: '2026-12-12T10:30:00Z',
    created_at: '2026-12-12T10:30:00Z',
  }

  return { shop, invoice, items, totals }
}

describe('thermal receipt', () => {
  it('renders an 80 mm tax invoice with the shop, bill number and total', () => {
    const { shop, invoice, items } = bill([makeLine()], 'regular_gst')
    const html = renderToStaticMarkup(
      <ReceiptDocument shop={shop} invoice={invoice} items={items} format="80mm" />,
    )
    expect(html).toContain('receipt-80')
    expect(html).toContain('Sri Lakshmi Textiles')
    expect(html).toContain('TAX INVOICE')
    expect(html).toContain('GSTIN: 33AAAAA0000A1Z5')
    expect(html).toContain('INV/26-27/0001')
    expect(html).toContain('Cotton T-Shirt')
    expect(html).toContain('399.00')
  })

  it('uses the narrow layout at 58 mm', () => {
    const { shop, invoice, items } = bill([makeLine()], 'regular_gst')
    const html = renderToStaticMarkup(
      <ReceiptDocument shop={shop} invoice={invoice} items={items} format="58mm" />,
    )
    expect(html).toContain('receipt-58')
    expect(html).not.toContain('receipt-80')
  })

  it('shows CGST and SGST for a local sale, never IGST', () => {
    const { shop, invoice, items } = bill([makeLine({ unit_price: 1180, gst_rate: 18 })], 'regular_gst', '33')
    const html = renderToStaticMarkup(
      <ReceiptDocument shop={shop} invoice={invoice} items={items} format="80mm" />,
    )
    expect(invoice.cgst_amount).toBe(90)
    expect(invoice.sgst_amount).toBe(90)
    expect(html).toContain('CGST')
    expect(html).toContain('SGST')
    expect(html).not.toContain('>IGST<')
  })

  it('shows IGST alone for an out-of-state sale', () => {
    const { shop, invoice, items } = bill([makeLine({ unit_price: 1180, gst_rate: 18 })], 'regular_gst', '29')
    const html = renderToStaticMarkup(
      <ReceiptDocument shop={shop} invoice={invoice} items={items} format="80mm" />,
    )
    expect(invoice.igst_amount).toBe(180)
    expect(html).toContain('IGST')
    expect(html).not.toContain('>CGST<')
  })

  it('prints a Bill of Supply with the declaration and no tax lines for a composition dealer', () => {
    const { shop, invoice, items } = bill([makeLine()], 'composition')
    const html = renderToStaticMarkup(
      <ReceiptDocument shop={shop} invoice={invoice} items={items} format="80mm" />,
    )
    expect(html).toContain('BILL OF SUPPLY')
    expect(html).toContain('not eligible to collect tax')
    expect(html).not.toContain('CGST')
    expect(invoice.grand_total).toBe(399)
  })

  it('prints a plain Retail Invoice for an unregistered shop', () => {
    const { shop, invoice, items } = bill([makeLine()], 'non_gst')
    const html = renderToStaticMarkup(
      <ReceiptDocument shop={shop} invoice={invoice} items={items} format="58mm" />,
    )
    expect(html).toContain('RETAIL INVOICE')
    expect(html).not.toContain('GSTIN')
  })

  it('lists IMEI numbers against a serialised line', () => {
    const { shop, invoice, items } = bill(
      [makeLine({ name: 'Redmi 13C', track_serial: true, serials: ['861234567890123'] })],
      'regular_gst',
    )
    const html = renderToStaticMarkup(
      <ReceiptDocument shop={shop} invoice={invoice} items={items} format="80mm" />,
    )
    expect(html).toContain('861234567890123')
  })

  it('renders a UPI QR when money is still owed', () => {
    const { shop, invoice, items } = bill([makeLine()], 'regular_gst')
    const unpaid = { ...invoice, paid_amount: 100, credit_amount: 299 }
    const html = renderToStaticMarkup(
      <ReceiptDocument shop={shop} invoice={unpaid} items={items} format="80mm" />,
    )
    expect(html).toContain('UPI payment QR code')
    expect(html).toContain('lakshmi@okaxis')
    expect(html).toContain('BALANCE (Udhaar)')
  })

  it('marks a cancelled bill unmistakably', () => {
    const { shop, invoice, items } = bill([makeLine()], 'regular_gst')
    const html = renderToStaticMarkup(
      <ReceiptDocument shop={shop} invoice={{ ...invoice, status: 'cancelled' }} items={items} format="80mm" />,
    )
    expect(html).toContain('*** CANCELLED ***')
  })
})

describe('A4 tax invoice', () => {
  it('carries the statutory extras a thermal receipt leaves out', () => {
    const { shop, invoice, items } = bill(
      [makeLine(), makeLine({ key: 'k2', name: 'Cotton Socks', unit_price: 121, qty: 2, gst_rate: 5 })],
      'regular_gst',
      '33',
    )
    const html = renderToStaticMarkup(
      <ReceiptDocument shop={shop} invoice={invoice} items={items} format="a4" />,
    )
    expect(html).toContain('receipt-a4')
    expect(html).toContain('Amount in words')
    expect(html).toContain('Rupees')
    expect(html).toContain('Authorised Signatory')
    expect(html).toContain('Place of supply')
    expect(html).toContain('Tamil Nadu')
    expect(html).toContain('HSN')
    expect(html).toContain('6109')
    expect(html).toContain('Intra-State (CGST+SGST)')
  })

  it('states the inter-state treatment on the face of the invoice', () => {
    const { shop, invoice, items } = bill([makeLine()], 'regular_gst', '29')
    const html = renderToStaticMarkup(
      <ReceiptDocument shop={shop} invoice={invoice} items={items} format="a4" />,
    )
    expect(html).toContain('Inter-State (IGST)')
  })

  it('totals on the printed invoice reconcile to the grand total', () => {
    const { invoice } = bill(
      [
        makeLine({ unit_price: 333.33, qty: 3, gst_rate: 12 }),
        makeLine({ key: 'k2', unit_price: 77.77, qty: 7, gst_rate: 28 }),
      ],
      'regular_gst',
      '33',
    )
    const reconstructed =
      invoice.subtotal +
      invoice.cgst_amount +
      invoice.sgst_amount +
      invoice.igst_amount +
      invoice.round_off
    expect(Number(reconstructed.toFixed(2))).toBe(invoice.grand_total)
  })
})
