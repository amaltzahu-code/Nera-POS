import { describe, it, expect } from 'vitest'
import {
  round,
  calcLineTax,
  calcCartTotals,
  resolveSupplyType,
  invoiceTitle,
  amountInWords,
} from './gstCalculator'
import type { CartLine, GstRate } from '@/types'

function line(over: Partial<CartLine> = {}): CartLine {
  return {
    key: 'k1',
    variant_id: 'v1',
    product_id: 'p1',
    name: 'Test item',
    variant_label: 'Default',
    sku: 'SKU1',
    barcode: null,
    hsn_code: '6109',
    unit: 'pcs',
    gst_rate: 5 as GstRate,
    tax_inclusive: true,
    unit_price: 100,
    mrp: 100,
    cost_price: 60,
    qty: 1,
    discount: 0,
    track_serial: false,
    serials: [],
    stock_qty: 10,
    ...over,
  }
}

describe('round', () => {
  it('rounds half-up and survives float drift', () => {
    expect(round(1.005, 2)).toBe(1.01)
    expect(round(2.675, 2)).toBe(2.68)
    expect(round(0.1 + 0.2, 2)).toBe(0.3)
    expect(round(-1.005, 2)).toBe(-1.01)
  })
})

describe('resolveSupplyType', () => {
  it('is intra-state for a walk-in customer', () => {
    expect(resolveSupplyType('regular_gst', '33', null)).toBe('intra_state')
    expect(resolveSupplyType('regular_gst', '33', '')).toBe('intra_state')
  })
  it('is intra-state within the same state', () => {
    expect(resolveSupplyType('regular_gst', '33', '33')).toBe('intra_state')
  })
  it('is inter-state across states', () => {
    expect(resolveSupplyType('regular_gst', '33', '29')).toBe('inter_state')
  })
  it('is non-GST for composition and unregistered shops', () => {
    expect(resolveSupplyType('composition', '33', '29')).toBe('non_gst')
    expect(resolveSupplyType('non_gst', '33', '33')).toBe('non_gst')
  })
})

describe('calcLineTax — tax-inclusive (MRP) pricing', () => {
  it('extracts 5% GST from a 100 rupee tag price', () => {
    const t = calcLineTax(
      { qty: 1, unit_price: 100, gst_rate: 5, tax_inclusive: true },
      'regular_gst',
      'intra_state',
    )
    // 100 / 1.05 = 95.238095...
    expect(t.taxable_value).toBe(95.24)
    expect(t.tax_amount).toBe(4.76)
    expect(t.cgst_amount).toBe(2.38)
    expect(t.sgst_amount).toBe(2.38)
    expect(t.igst_amount).toBe(0)
    expect(t.total).toBe(100)
  })

  it('extracts 18% GST and keeps the customer-facing total intact', () => {
    const t = calcLineTax(
      { qty: 2, unit_price: 1180, gst_rate: 18, tax_inclusive: true },
      'regular_gst',
      'intra_state',
    )
    expect(t.gross).toBe(2360)
    expect(t.taxable_value).toBe(2000)
    expect(t.tax_amount).toBe(360)
    expect(t.cgst_amount).toBe(180)
    expect(t.sgst_amount).toBe(180)
    expect(t.total).toBe(2360)
  })

  it('puts the whole tax in IGST for an inter-state supply', () => {
    const t = calcLineTax(
      { qty: 1, unit_price: 1180, gst_rate: 18, tax_inclusive: true },
      'regular_gst',
      'inter_state',
    )
    expect(t.igst_amount).toBe(180)
    expect(t.cgst_amount).toBe(0)
    expect(t.sgst_amount).toBe(0)
  })
})

describe('calcLineTax — tax-exclusive pricing', () => {
  it('adds 12% on top of the base price', () => {
    const t = calcLineTax(
      { qty: 3, unit_price: 100, gst_rate: 12, tax_inclusive: false },
      'regular_gst',
      'intra_state',
    )
    expect(t.taxable_value).toBe(300)
    expect(t.tax_amount).toBe(36)
    expect(t.cgst_amount).toBe(18)
    expect(t.sgst_amount).toBe(18)
    expect(t.total).toBe(336)
  })

  it('charges nothing at a 0% slab', () => {
    const t = calcLineTax(
      { qty: 2, unit_price: 50, gst_rate: 0, tax_inclusive: false },
      'regular_gst',
      'intra_state',
    )
    expect(t.tax_amount).toBe(0)
    expect(t.total).toBe(100)
  })
})

describe('calcLineTax — discounts reduce the taxable value', () => {
  it('taxes the post-discount amount, not the tag price', () => {
    const t = calcLineTax(
      { qty: 1, unit_price: 1000, discount: 100, gst_rate: 18, tax_inclusive: false },
      'regular_gst',
      'intra_state',
    )
    expect(t.taxable_value).toBe(900)
    expect(t.tax_amount).toBe(162)
    expect(t.total).toBe(1062)
  })

  it('never lets a discount exceed the line value', () => {
    const t = calcLineTax(
      { qty: 1, unit_price: 100, discount: 500, gst_rate: 18, tax_inclusive: true },
      'regular_gst',
      'intra_state',
    )
    expect(t.discount).toBe(100)
    expect(t.total).toBe(0)
  })
})

describe('calcLineTax — composition and non-GST shops', () => {
  it('adds no tax for a composition dealer', () => {
    const t = calcLineTax(
      { qty: 1, unit_price: 100, gst_rate: 18, tax_inclusive: true },
      'composition',
      'non_gst',
    )
    expect(t.tax_amount).toBe(0)
    expect(t.cgst_amount).toBe(0)
    expect(t.sgst_amount).toBe(0)
    expect(t.igst_amount).toBe(0)
    expect(t.taxable_value).toBe(100)
    expect(t.total).toBe(100)
  })

  it('adds no tax for an unregistered shop', () => {
    const t = calcLineTax(
      { qty: 2, unit_price: 250, gst_rate: 12, tax_inclusive: false },
      'non_gst',
      'non_gst',
    )
    expect(t.tax_amount).toBe(0)
    expect(t.total).toBe(500)
  })
})

describe('calcLineTax — fractional quantities', () => {
  it('prices 250 g of a kg-rated item', () => {
    const t = calcLineTax(
      { qty: 0.25, unit_price: 420, gst_rate: 5, tax_inclusive: true },
      'regular_gst',
      'intra_state',
    )
    expect(t.gross).toBe(105)
    expect(t.taxable_value).toBe(100)
    expect(t.tax_amount).toBe(5)
    expect(t.total).toBe(105)
  })
})

describe('calcCartTotals', () => {
  it('sums a mixed-slab cart and rounds to the rupee', () => {
    const totals = calcCartTotals(
      [
        line({ key: 'a', unit_price: 100, gst_rate: 5 as GstRate, qty: 1 }),
        line({ key: 'b', unit_price: 1180, gst_rate: 18 as GstRate, qty: 1 }),
      ],
      { gstMode: 'regular_gst', shopStateCode: '33', customerStateCode: '33' },
    )
    expect(totals.subtotal).toBe(1095.24) // 95.24 + 1000
    expect(totals.tax_amount).toBe(184.76) // 4.76 + 180
    expect(totals.net_total).toBe(1280)
    expect(totals.grand_total).toBe(1280)
    expect(totals.round_off).toBe(0)
    expect(totals.taxBreakup).toHaveLength(2)
  })

  it('carries the rupee rounding difference in round_off', () => {
    const totals = calcCartTotals([line({ unit_price: 99.6, gst_rate: 0 as GstRate })], {
      gstMode: 'regular_gst',
      shopStateCode: '33',
    })
    expect(totals.net_total).toBe(99.6)
    expect(totals.grand_total).toBe(100)
    expect(totals.round_off).toBe(0.4)
  })

  it('always keeps subtotal + tax + round_off === grand_total', () => {
    const totals = calcCartTotals(
      [
        line({ key: 'a', unit_price: 33.33, gst_rate: 12 as GstRate, qty: 3 }),
        line({ key: 'b', unit_price: 7.77, gst_rate: 28 as GstRate, qty: 7 }),
        line({ key: 'c', unit_price: 199.95, gst_rate: 5 as GstRate, qty: 1.5 }),
      ],
      { gstMode: 'regular_gst', shopStateCode: '27', customerStateCode: '27' },
    )
    expect(round(totals.subtotal + totals.tax_amount + totals.round_off, 2)).toBe(
      totals.grand_total,
    )
  })

  it('apportions a bill discount across lines so the parts add back up', () => {
    const totals = calcCartTotals(
      [
        line({ key: 'a', unit_price: 300, gst_rate: 18 as GstRate, tax_inclusive: false }),
        line({ key: 'b', unit_price: 700, gst_rate: 18 as GstRate, tax_inclusive: false }),
      ],
      { gstMode: 'regular_gst', shopStateCode: '33', billDiscount: 100 },
    )
    expect(totals.discount_amount).toBe(100)
    expect(totals.subtotal).toBe(900) // 270 + 630
    expect(totals.tax_amount).toBe(162)
  })

  it('splits CGST and SGST so they always sum to the tax exactly', () => {
    const totals = calcCartTotals([line({ unit_price: 101, gst_rate: 5 as GstRate })], {
      gstMode: 'regular_gst',
      shopStateCode: '33',
      customerStateCode: '33',
    })
    expect(round(totals.cgst_amount + totals.sgst_amount, 2)).toBe(totals.tax_amount)
  })

  it('routes everything to IGST when the customer is out of state', () => {
    const totals = calcCartTotals([line({ unit_price: 1180, gst_rate: 18 as GstRate })], {
      gstMode: 'regular_gst',
      shopStateCode: '33',
      customerStateCode: '29',
    })
    expect(totals.supply_type).toBe('inter_state')
    expect(totals.igst_amount).toBe(180)
    expect(totals.cgst_amount).toBe(0)
  })

  it('prints no tax breakup for a composition dealer', () => {
    const totals = calcCartTotals([line({ unit_price: 500, gst_rate: 18 as GstRate })], {
      gstMode: 'composition',
      shopStateCode: '33',
      customerStateCode: '29',
    })
    expect(totals.tax_amount).toBe(0)
    expect(totals.taxBreakup).toHaveLength(0)
    expect(totals.supply_type).toBe('non_gst')
    expect(totals.grand_total).toBe(500)
  })

  it('handles an empty cart', () => {
    const totals = calcCartTotals([], { gstMode: 'regular_gst', shopStateCode: '33' })
    expect(totals.grand_total).toBe(0)
    expect(totals.subtotal).toBe(0)
    expect(totals.lines).toHaveLength(0)
  })
})

describe('invoiceTitle', () => {
  it('names the document the shop is allowed to issue', () => {
    expect(invoiceTitle('regular_gst')).toBe('TAX INVOICE')
    expect(invoiceTitle('composition')).toBe('BILL OF SUPPLY')
    expect(invoiceTitle('non_gst')).toBe('RETAIL INVOICE')
  })
})

describe('amountInWords', () => {
  it('uses Indian grouping', () => {
    expect(amountInWords(0)).toBe('Rupees Zero Only')
    expect(amountInWords(1)).toBe('Rupees One Only')
    expect(amountInWords(1234)).toBe('Rupees One Thousand Two Hundred Thirty Four Only')
    expect(amountInWords(100000)).toBe('Rupees One Lakh Only')
    expect(amountInWords(12345678)).toBe(
      'Rupees One Crore Twenty Three Lakh Forty Five Thousand Six Hundred Seventy Eight Only',
    )
  })
  it('spells out paise', () => {
    expect(amountInWords(1234.5)).toBe(
      'Rupees One Thousand Two Hundred Thirty Four and Fifty Paise Only',
    )
  })
})
