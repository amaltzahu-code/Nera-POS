// ---------------------------------------------------------------------------
// Indian GST engine.
//
// Everything money-related in this app flows through here. The rules are the
// statutory ones, written out plainly:
//
//   * MRP-style pricing (tax_inclusive) is the Indian retail norm: the price on
//     the tag already contains GST, so tax is *extracted* from it, not added.
//   * Place of supply decides the split. Same state as the shop -> CGST + SGST,
//     half each. Different state -> IGST, the whole amount.
//   * Composition dealers and unregistered shops charge no GST at all and must
//     not print a tax breakup. Their documents are a "Bill of Supply" and a
//     plain "Retail Invoice" respectively.
//
// Rounding policy: every rupee figure is rounded half-up to 2 decimals at the
// point it becomes a reportable number (per line, then per invoice). The
// invoice grand total is rounded to the nearest rupee and the difference is
// carried in round_off, which is how Indian tax invoices are expected to read.
// ---------------------------------------------------------------------------

import type { CartLine, GstMode, GstRate, SupplyType } from '@/types'

/** Round half-up to `dp` decimals, immune to binary-float drift (1.005 -> 1.01). */
export function round(value: number, dp = 2): number {
  if (!Number.isFinite(value)) return 0
  const factor = 10 ** dp
  // The epsilon nudge defeats cases like 1.005 * 100 === 100.49999999999999
  const scaled = value * factor
  const corrected = scaled >= 0 ? scaled + 1e-9 : scaled - 1e-9
  return Math.round(corrected) / factor
}

/** Money helper: always 2dp. */
export const r2 = (v: number) => round(v, 2)

/** Quantity helper: 3dp, so 250 g reads as 0.250 kg. */
export const r3 = (v: number) => round(v, 3)

export interface LineTaxInput {
  qty: number
  unit_price: number
  /** Flat rupee discount applied to the whole line (not per unit). */
  discount?: number
  gst_rate: GstRate | number
  tax_inclusive: boolean
}

export interface LineTax {
  /** qty x unit_price, before any discount. */
  gross: number
  discount: number
  /** Value the tax is computed on, after discount. Goes to invoice subtotal. */
  taxable_value: number
  tax_amount: number
  cgst_amount: number
  sgst_amount: number
  igst_amount: number
  /** taxable_value + tax_amount — what the customer pays for this line. */
  total: number
  effective_rate: number
}

/**
 * Decide the place-of-supply treatment.
 *
 * A walk-in customer has no state of their own, so the supply is intra-state by
 * definition (over-the-counter sale). A B2B customer in another state makes it
 * inter-state and the whole tax becomes IGST.
 */
export function resolveSupplyType(
  gstMode: GstMode,
  shopStateCode: string | null | undefined,
  customerStateCode: string | null | undefined,
): SupplyType {
  if (gstMode !== 'regular_gst') return 'non_gst'
  const shop = (shopStateCode ?? '').trim()
  const cust = (customerStateCode ?? '').trim()
  if (!cust || !shop) return 'intra_state'
  return cust === shop ? 'intra_state' : 'inter_state'
}

/**
 * Tax for a single line.
 *
 * Inclusive:  base = price / (1 + rate/100);  tax = price - base
 * Exclusive:  base = price;                   tax = base * rate/100
 */
export function calcLineTax(
  line: LineTaxInput,
  gstMode: GstMode,
  supplyType: SupplyType,
): LineTax {
  const qty = Math.max(0, line.qty || 0)
  const gross = r2(qty * (line.unit_price || 0))
  const discount = r2(Math.min(Math.max(0, line.discount || 0), gross))
  const net = r2(gross - discount)

  // Composition and non-GST shops: the amount is the amount. No tax component.
  if (gstMode !== 'regular_gst' || supplyType === 'non_gst') {
    return {
      gross,
      discount,
      taxable_value: net,
      tax_amount: 0,
      cgst_amount: 0,
      sgst_amount: 0,
      igst_amount: 0,
      total: net,
      effective_rate: 0,
    }
  }

  const rate = Number(line.gst_rate) || 0

  let taxable: number
  let tax: number
  if (line.tax_inclusive) {
    taxable = r2(net / (1 + rate / 100))
    tax = r2(net - taxable)
  } else {
    taxable = net
    tax = r2(net * (rate / 100))
  }

  let cgst = 0
  let sgst = 0
  let igst = 0
  if (supplyType === 'inter_state') {
    igst = tax
  } else {
    // Halve, then give any stray paisa to CGST so cgst + sgst === tax exactly.
    sgst = r2(tax / 2)
    cgst = r2(tax - sgst)
  }

  return {
    gross,
    discount,
    taxable_value: taxable,
    tax_amount: tax,
    cgst_amount: cgst,
    sgst_amount: sgst,
    igst_amount: igst,
    total: r2(taxable + tax),
    effective_rate: rate,
  }
}

export interface CartTotals {
  lines: Array<CartLine & { tax: LineTax }>
  /** Sum of taxable values — the invoice "subtotal". */
  subtotal: number
  /** Line discounts + the apportioned bill discount. */
  discount_amount: number
  cgst_amount: number
  sgst_amount: number
  igst_amount: number
  tax_amount: number
  /** subtotal + tax, before rupee rounding. */
  net_total: number
  round_off: number
  /** The payable figure, rounded to the nearest rupee. */
  grand_total: number
  item_count: number
  qty_count: number
  /** Rate-wise breakup for the receipt's tax table. */
  taxBreakup: Array<{
    rate: number
    taxable: number
    cgst: number
    sgst: number
    igst: number
  }>
  supply_type: SupplyType
}

/**
 * Price a whole cart.
 *
 * A bill-level discount is apportioned across lines in proportion to their
 * value before it reaches the tax maths — that is the only way the resulting
 * CGST/SGST/IGST figures stay defensible, since a discount reduces the taxable
 * value of the goods it was given against.
 */
export function calcCartTotals(
  lines: CartLine[],
  opts: {
    gstMode: GstMode
    shopStateCode: string | null | undefined
    customerStateCode?: string | null
    /** Flat rupee discount on the whole bill. */
    billDiscount?: number
    /** Round the payable total to the nearest rupee. Default true. */
    roundToRupee?: boolean
  },
): CartTotals {
  const supply_type = resolveSupplyType(opts.gstMode, opts.shopStateCode, opts.customerStateCode)
  const roundToRupee = opts.roundToRupee !== false

  // Value of each line after its own discount — the basis for apportionment.
  const lineNets = lines.map((l) =>
    Math.max(0, r2(l.qty * l.unit_price) - r2(Math.max(0, l.discount || 0))),
  )
  const netSum = r2(lineNets.reduce((a, b) => a + b, 0))
  const billDiscount = r2(Math.min(Math.max(0, opts.billDiscount || 0), netSum))

  // Apportion, giving the rounding remainder to the last line so the parts add
  // back up to exactly the discount that was granted.
  const shares: number[] = lines.map((_, i) =>
    netSum > 0 ? r2((billDiscount * lineNets[i]) / netSum) : 0,
  )
  if (billDiscount > 0 && shares.length > 0) {
    const allocated = r2(shares.reduce((a, b) => a + b, 0))
    shares[shares.length - 1] = r2(shares[shares.length - 1] + (billDiscount - allocated))
  }

  const priced = lines.map((line, i) => {
    const tax = calcLineTax(
      {
        qty: line.qty,
        unit_price: line.unit_price,
        discount: r2(Math.max(0, line.discount || 0) + shares[i]),
        gst_rate: line.gst_rate,
        tax_inclusive: line.tax_inclusive,
      },
      opts.gstMode,
      supply_type,
    )
    return { ...line, tax }
  })

  const sum = (pick: (t: LineTax) => number) => r2(priced.reduce((a, l) => a + pick(l.tax), 0))

  const subtotal = sum((t) => t.taxable_value)
  const discount_amount = sum((t) => t.discount)
  const cgst_amount = sum((t) => t.cgst_amount)
  const sgst_amount = sum((t) => t.sgst_amount)
  const igst_amount = sum((t) => t.igst_amount)
  const tax_amount = r2(cgst_amount + sgst_amount + igst_amount)
  const net_total = r2(subtotal + tax_amount)

  const grand_total = roundToRupee ? Math.round(net_total) : net_total
  const round_off = r2(grand_total - net_total)

  // Group by rate for the printed tax table.
  const byRate = new Map<number, { rate: number; taxable: number; cgst: number; sgst: number; igst: number }>()
  for (const l of priced) {
    if (l.tax.tax_amount === 0 && l.tax.effective_rate === 0) continue
    const key = l.tax.effective_rate
    const row = byRate.get(key) ?? { rate: key, taxable: 0, cgst: 0, sgst: 0, igst: 0 }
    row.taxable = r2(row.taxable + l.tax.taxable_value)
    row.cgst = r2(row.cgst + l.tax.cgst_amount)
    row.sgst = r2(row.sgst + l.tax.sgst_amount)
    row.igst = r2(row.igst + l.tax.igst_amount)
    byRate.set(key, row)
  }

  return {
    lines: priced,
    subtotal,
    discount_amount,
    cgst_amount,
    sgst_amount,
    igst_amount,
    tax_amount,
    net_total,
    round_off,
    grand_total,
    item_count: lines.length,
    qty_count: r3(lines.reduce((a, l) => a + (l.qty || 0), 0)),
    taxBreakup: [...byRate.values()].sort((a, b) => a.rate - b.rate),
    supply_type,
  }
}

/** Heading mandated for the document type the shop may legally issue. */
export function invoiceTitle(gstMode: GstMode): string {
  switch (gstMode) {
    case 'regular_gst':
      return 'TAX INVOICE'
    case 'composition':
      return 'BILL OF SUPPLY'
    default:
      return 'RETAIL INVOICE'
  }
}

/** Line a composition dealer must carry on every document. */
export function compositionDeclaration(gstMode: GstMode): string | null {
  if (gstMode !== 'composition') return null
  return 'Composition taxable person, not eligible to collect tax on supplies.'
}

// ---------------------------------------------------------------------------
// Rupees in words — required on A4 tax invoices.
// ---------------------------------------------------------------------------
const ONES = [
  '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten',
  'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen',
  'Eighteen', 'Nineteen',
]
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety']

function twoDigits(n: number): string {
  if (n < 20) return ONES[n]
  const t = Math.floor(n / 10)
  const o = n % 10
  return TENS[t] + (o ? ' ' + ONES[o] : '')
}

/** 1234.50 -> "Rupees One Thousand Two Hundred Thirty Four and Fifty Paise Only" */
export function amountInWords(amount: number): string {
  const value = Math.abs(r2(amount))
  const rupees = Math.floor(value)
  const paise = Math.round(r2(value - rupees) * 100)

  const chunk = (n: number): string => {
    // Indian grouping: crore, lakh, thousand, hundred.
    const parts: string[] = []
    const crore = Math.floor(n / 10000000)
    const lakh = Math.floor((n % 10000000) / 100000)
    const thousand = Math.floor((n % 100000) / 1000)
    const hundred = Math.floor((n % 1000) / 100)
    const rest = n % 100
    if (crore) parts.push(`${chunk(crore)} Crore`)
    if (lakh) parts.push(`${twoDigits(lakh)} Lakh`)
    if (thousand) parts.push(`${twoDigits(thousand)} Thousand`)
    if (hundred) parts.push(`${ONES[hundred]} Hundred`)
    if (rest) parts.push(twoDigits(rest))
    return parts.join(' ').trim()
  }

  const rupeeWords = rupees === 0 ? 'Zero' : chunk(rupees)
  const sign = amount < 0 ? 'Minus ' : ''
  if (paise > 0) {
    return `${sign}Rupees ${rupeeWords} and ${twoDigits(paise)} Paise Only`
  }
  return `${sign}Rupees ${rupeeWords} Only`
}
