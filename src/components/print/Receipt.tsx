import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import clsx from 'clsx'
import type { Invoice, InvoiceItem, PrintFormat, Shop } from '@/types'
import { amount, dateTime, qty as fmtQty } from '@/utils/format'
import { amountInWords, invoiceTitle, compositionDeclaration } from '@/utils/gstCalculator'
import { stateName } from '@/lib/indianStates'
import { buildUpiUri, UpiQr } from '@/lib/upi'

export interface ReceiptData {
  shop: Shop
  invoice: Pick<
    Invoice,
    | 'invoice_number' | 'billed_at' | 'customer_name' | 'customer_phone' | 'customer_gstin'
    | 'cashier_name' | 'supply_type' | 'subtotal' | 'discount_amount' | 'cgst_amount'
    | 'sgst_amount' | 'igst_amount' | 'round_off' | 'grand_total' | 'paid_amount'
    | 'credit_amount' | 'payment_mode' | 'status'
  > & { customer_state_code?: string | null }
  items: InvoiceItem[]
}

/* ======================================================================== */
/* Printing controller                                                      */
/* ======================================================================== */

/**
 * Printing is done by rendering the receipt into a portal on <body> and
 * toggling a class that selects the right @page rule. The browser's own print
 * dialog then produces a correctly sized 58 mm / 80 mm roll or A4 sheet —
 * no PDF library, no server round trip, and it works offline.
 */
export function usePrinter() {
  const [job, setJob] = useState<{ data: ReceiptData; format: PrintFormat } | null>(null)

  const print = useCallback((data: ReceiptData, format: PrintFormat) => {
    setJob({ data, format })
  }, [])

  useEffect(() => {
    if (!job) return

    const cls = `printing-${job.format === 'a4' ? 'a4' : job.format === '58mm' ? '58' : '80'}`
    document.body.classList.add(cls)

    // Named @page rules (`page: thermal58`) are not supported everywhere, and
    // getting the paper size wrong on a thermal roll wastes a whole receipt.
    // Injecting a plain `@page { size: ... }` for the duration of the job is
    // understood by every browser that can print at all.
    const style = document.createElement('style')
    style.setAttribute('data-nera-print', '')
    style.textContent =
      job.format === 'a4'
        ? '@page { size: A4 portrait; margin: 10mm; }'
        : job.format === '58mm'
          ? '@page { size: 58mm auto; margin: 2mm; }'
          : '@page { size: 80mm auto; margin: 3mm; }'
    document.head.appendChild(style)

    const cleanup = () => {
      document.body.classList.remove(cls)
      style.remove()
    }

    // One frame for the portal to paint before the dialog blocks the thread.
    const id = requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        window.print()
        cleanup()
        setJob(null)
      })
    })

    return () => {
      cancelAnimationFrame(id)
      cleanup()
    }
  }, [job])

  const portal = job
    ? createPortal(
        <div className="print-portal">
          <ReceiptDocument {...job.data} format={job.format} />
        </div>,
        document.body,
      )
    : null

  return { print, portal, printing: Boolean(job) }
}

/* ======================================================================== */
/* Document                                                                 */
/* ======================================================================== */

export function ReceiptDocument({
  shop,
  invoice,
  items,
  format,
}: ReceiptData & { format: PrintFormat }) {
  if (format === 'a4') return <A4Invoice shop={shop} invoice={invoice} items={items} />
  return <ThermalReceipt shop={shop} invoice={invoice} items={items} width={format} />
}

/** On-screen preview. Same markup, framed like paper. */
export function ReceiptPreview({
  data,
  format,
  className,
}: {
  data: ReceiptData
  format: PrintFormat
  className?: string
}) {
  return (
    <div className={clsx('print-preview overflow-auto bg-slate-200 p-4', className)}>
      <ReceiptDocument {...data} format={format} />
    </div>
  )
}

/* ---------------------------------------------------------------- thermal */

function ThermalReceipt({
  shop,
  invoice,
  items,
  width,
}: ReceiptData & { width: '58mm' | '80mm' }) {
  const isGst = shop.gst_mode === 'regular_gst'
  const narrow = width === '58mm'
  const declaration = compositionDeclaration(shop.gst_mode)
  const showUpi = Boolean(shop.upi_id) && invoice.credit_amount > 0

  return (
    <div className={clsx('print-root', narrow ? 'receipt-58' : 'receipt-80')}>
      {/* header */}
      <div className="r-center">
        <div className="r-title">{shop.name}</div>
        {shop.address && <div className="r-sm">{shop.address}</div>}
        {shop.phone && <div className="r-sm">Ph: {shop.phone}</div>}
        {isGst && shop.gstin && <div className="r-sm r-bold">GSTIN: {shop.gstin}</div>}
        {shop.receipt_header && <div className="r-sm">{shop.receipt_header}</div>}
      </div>

      <div className="r-rule" />
      <div className="r-center r-bold">{invoiceTitle(shop.gst_mode)}</div>
      {invoice.status === 'cancelled' && (
        <div className="r-center r-bold">*** CANCELLED ***</div>
      )}
      <div className="r-rule" />

      {/* meta */}
      <div className="r-row r-sm">
        <span>Bill: {invoice.invoice_number}</span>
      </div>
      <div className="r-row r-sm">
        <span>{dateTime(invoice.billed_at)}</span>
      </div>
      {invoice.cashier_name && (
        <div className="r-row r-sm">
          <span>Cashier: {invoice.cashier_name}</span>
        </div>
      )}
      {invoice.customer_name && (
        <div className="r-sm">
          Customer: {invoice.customer_name}
          {invoice.customer_phone ? ` (${invoice.customer_phone})` : ''}
        </div>
      )}
      {invoice.customer_gstin && <div className="r-sm">GSTIN: {invoice.customer_gstin}</div>}

      <div className="r-rule" />

      {/* items */}
      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead>
          <tr className="r-sm r-bold">
            <th style={{ textAlign: 'left', paddingBottom: 2 }}>Item</th>
            <th style={{ textAlign: 'right', width: narrow ? '14%' : '12%' }}>Qty</th>
            <th style={{ textAlign: 'right', width: narrow ? '22%' : '20%' }}>Rate</th>
            <th style={{ textAlign: 'right', width: narrow ? '26%' : '24%' }}>Amt</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item, i) => (
            <tr key={i} className="avoid-break">
              <td colSpan={4} style={{ paddingTop: 2 }}>
                <div style={{ lineHeight: 1.25 }}>
                  {item.product_name}
                  {item.variant_label && item.variant_label !== 'Default' && (
                    <span className="r-sm"> · {item.variant_label}</span>
                  )}
                  {isGst && item.hsn_code && (
                    <span className="r-sm"> [{item.hsn_code} @{item.gst_rate}%]</span>
                  )}
                </div>
                <div className="r-row r-mono" style={{ lineHeight: 1.3 }}>
                  <span className="r-sm">
                    {fmtQty(item.qty)} {item.unit} × {amount(item.unit_price)}
                    {item.discount > 0 && ` − ${amount(item.discount)}`}
                  </span>
                  <span className="r-bold">{amount(item.total)}</span>
                </div>
                {item.serial_numbers_sold?.length > 0 && (
                  <div className="r-sm">SN: {item.serial_numbers_sold.join(', ')}</div>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="r-rule" />

      {/* totals */}
      <div className="r-row r-mono">
        <span>Taxable</span>
        <span>{amount(invoice.subtotal)}</span>
      </div>
      {invoice.discount_amount > 0 && (
        <div className="r-row r-mono">
          <span>Discount</span>
          <span>− {amount(invoice.discount_amount)}</span>
        </div>
      )}
      {isGst && invoice.cgst_amount > 0 && (
        <>
          <div className="r-row r-mono">
            <span>CGST</span>
            <span>{amount(invoice.cgst_amount)}</span>
          </div>
          <div className="r-row r-mono">
            <span>SGST</span>
            <span>{amount(invoice.sgst_amount)}</span>
          </div>
        </>
      )}
      {isGst && invoice.igst_amount > 0 && (
        <div className="r-row r-mono">
          <span>IGST</span>
          <span>{amount(invoice.igst_amount)}</span>
        </div>
      )}
      {invoice.round_off !== 0 && (
        <div className="r-row r-mono">
          <span>Round off</span>
          <span>
            {invoice.round_off > 0 ? '+' : '−'} {amount(Math.abs(invoice.round_off))}
          </span>
        </div>
      )}

      <div className="r-rule-solid" />
      <div className="r-row r-total r-mono">
        <span>TOTAL</span>
        <span>₹{amount(invoice.grand_total)}</span>
      </div>
      <div className="r-rule-solid" />

      <div className="r-row r-mono r-sm">
        <span>Paid ({invoice.payment_mode.toUpperCase()})</span>
        <span>{amount(invoice.paid_amount)}</span>
      </div>
      {invoice.credit_amount > 0 && (
        <div className="r-row r-mono r-bold">
          <span>BALANCE (Udhaar)</span>
          <span>{amount(invoice.credit_amount)}</span>
        </div>
      )}

      {/* GST breakup table — statutory on a tax invoice */}
      {isGst && (invoice.cgst_amount > 0 || invoice.igst_amount > 0) && (
        <>
          <div className="r-rule" />
          <div className="r-sm r-bold">Tax summary</div>
          <TaxSummaryRows items={items} interState={invoice.supply_type === 'inter_state'} />
        </>
      )}

      {showUpi && shop.upi_id && (
        <>
          <div className="r-rule" />
          <div className="r-center">
            <div className="r-sm r-bold">Scan to pay balance</div>
            <UpiQr
              value={buildUpiUri({
                vpa: shop.upi_id,
                payeeName: shop.name,
                amount: invoice.credit_amount,
                note: `Bill ${invoice.invoice_number}`,
              })}
              size={narrow ? 92 : 112}
            />
            <div className="r-sm">{shop.upi_id}</div>
          </div>
        </>
      )}

      <div className="r-rule" />
      {declaration && <div className="r-center r-sm">{declaration}</div>}
      <div className="r-center r-sm" style={{ marginTop: 3 }}>
        {shop.receipt_footer ?? 'Thank you! Visit again.'}
      </div>
      <div className="r-center r-sm" style={{ marginTop: 6 }}>
        · · ·
      </div>
    </div>
  )
}

function TaxSummaryRows({ items, interState }: { items: InvoiceItem[]; interState: boolean }) {
  const byRate = new Map<number, { taxable: number; cgst: number; sgst: number; igst: number }>()
  for (const i of items) {
    const row = byRate.get(i.gst_rate) ?? { taxable: 0, cgst: 0, sgst: 0, igst: 0 }
    row.taxable += i.taxable_value
    row.cgst += i.cgst_amount
    row.sgst += i.sgst_amount
    row.igst += i.igst_amount
    byRate.set(i.gst_rate, row)
  }
  const rows = [...byRate.entries()].sort((a, b) => a[0] - b[0])

  return (
    <table style={{ width: '100%', borderCollapse: 'collapse' }} className="r-sm r-mono">
      <thead>
        <tr>
          <th style={{ textAlign: 'left' }}>Rate</th>
          <th style={{ textAlign: 'right' }}>Taxable</th>
          {interState ? (
            <th style={{ textAlign: 'right' }}>IGST</th>
          ) : (
            <>
              <th style={{ textAlign: 'right' }}>CGST</th>
              <th style={{ textAlign: 'right' }}>SGST</th>
            </>
          )}
        </tr>
      </thead>
      <tbody>
        {rows.map(([rate, r]) => (
          <tr key={rate}>
            <td>{rate}%</td>
            <td style={{ textAlign: 'right' }}>{amount(r.taxable)}</td>
            {interState ? (
              <td style={{ textAlign: 'right' }}>{amount(r.igst)}</td>
            ) : (
              <>
                <td style={{ textAlign: 'right' }}>{amount(r.cgst)}</td>
                <td style={{ textAlign: 'right' }}>{amount(r.sgst)}</td>
              </>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/* --------------------------------------------------------------------- A4 */

function A4Invoice({ shop, invoice, items }: ReceiptData) {
  const isGst = shop.gst_mode === 'regular_gst'
  const interState = invoice.supply_type === 'inter_state'
  const declaration = compositionDeclaration(shop.gst_mode)

  return (
    <div className="print-root receipt-a4">
      {/* masthead */}
      <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start', marginBottom: 10 }}>
        {shop.logo_url && (
          <img src={shop.logo_url} alt="" style={{ height: 56, width: 56, objectFit: 'contain' }} />
        )}
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 17, fontWeight: 800 }}>{shop.name}</div>
          {shop.address && <div>{shop.address}</div>}
          <div>
            {shop.phone && <>Ph: {shop.phone} </>}
            {shop.email && <>· {shop.email}</>}
          </div>
          {isGst && shop.gstin && (
            <div style={{ fontWeight: 700 }}>
              GSTIN: {shop.gstin} · State: {stateName(shop.state_code)} ({shop.state_code})
            </div>
          )}
        </div>
        <div style={{ textAlign: 'right' }}>
          <div className="r-title">{invoiceTitle(shop.gst_mode)}</div>
          {invoice.status === 'cancelled' && (
            <div style={{ color: '#b91c1c', fontWeight: 800 }}>CANCELLED</div>
          )}
        </div>
      </div>

      {/* parties */}
      <table style={{ marginBottom: 8 }}>
        <tbody>
          <tr>
            <td style={{ width: '50%', verticalAlign: 'top' }}>
              <div style={{ fontWeight: 700, marginBottom: 2 }}>Bill To</div>
              <div>{invoice.customer_name || 'Walk-in Customer'}</div>
              {invoice.customer_phone && <div>Ph: {invoice.customer_phone}</div>}
              {invoice.customer_gstin && <div>GSTIN: {invoice.customer_gstin}</div>}
              <div>
                Place of supply:{' '}
                {stateName(invoice.customer_state_code || shop.state_code)}
              </div>
            </td>
            <td style={{ width: '50%', verticalAlign: 'top' }}>
              <div>
                <strong>Invoice No:</strong> {invoice.invoice_number}
              </div>
              <div>
                <strong>Date:</strong> {dateTime(invoice.billed_at)}
              </div>
              <div>
                <strong>Supply:</strong>{' '}
                {interState ? 'Inter-State (IGST)' : isGst ? 'Intra-State (CGST+SGST)' : 'Not taxable'}
              </div>
              <div>
                <strong>Payment:</strong> {invoice.payment_mode.toUpperCase()}
              </div>
              {invoice.cashier_name && (
                <div>
                  <strong>Billed by:</strong> {invoice.cashier_name}
                </div>
              )}
            </td>
          </tr>
        </tbody>
      </table>

      {/* lines */}
      <table>
        <thead>
          <tr>
            <th style={{ width: 26 }}>#</th>
            <th>Description</th>
            {isGst && <th style={{ width: 54 }}>HSN</th>}
            <th style={{ width: 52, textAlign: 'right' }}>Qty</th>
            <th style={{ width: 62, textAlign: 'right' }}>Rate</th>
            <th style={{ width: 58, textAlign: 'right' }}>Disc</th>
            <th style={{ width: 70, textAlign: 'right' }}>Taxable</th>
            {isGst && !interState && (
              <>
                <th style={{ width: 62, textAlign: 'right' }}>CGST</th>
                <th style={{ width: 62, textAlign: 'right' }}>SGST</th>
              </>
            )}
            {isGst && interState && <th style={{ width: 70, textAlign: 'right' }}>IGST</th>}
            <th style={{ width: 74, textAlign: 'right' }}>Amount</th>
          </tr>
        </thead>
        <tbody className="r-mono">
          {items.map((item, i) => (
            <tr key={i} className="avoid-break">
              <td>{i + 1}</td>
              <td>
                {item.product_name}
                {item.variant_label && item.variant_label !== 'Default' && ` · ${item.variant_label}`}
                {item.serial_numbers_sold?.length > 0 && (
                  <div style={{ fontSize: 9 }}>SN: {item.serial_numbers_sold.join(', ')}</div>
                )}
              </td>
              {isGst && <td>{item.hsn_code || '—'}</td>}
              <td style={{ textAlign: 'right' }}>
                {fmtQty(item.qty)} {item.unit}
              </td>
              <td style={{ textAlign: 'right' }}>{amount(item.unit_price)}</td>
              <td style={{ textAlign: 'right' }}>{item.discount ? amount(item.discount) : '—'}</td>
              <td style={{ textAlign: 'right' }}>{amount(item.taxable_value)}</td>
              {isGst && !interState && (
                <>
                  <td style={{ textAlign: 'right' }}>
                    {amount(item.cgst_amount)}
                    <div style={{ fontSize: 8 }}>{item.gst_rate / 2}%</div>
                  </td>
                  <td style={{ textAlign: 'right' }}>
                    {amount(item.sgst_amount)}
                    <div style={{ fontSize: 8 }}>{item.gst_rate / 2}%</div>
                  </td>
                </>
              )}
              {isGst && interState && (
                <td style={{ textAlign: 'right' }}>
                  {amount(item.igst_amount)}
                  <div style={{ fontSize: 8 }}>{item.gst_rate}%</div>
                </td>
              )}
              <td style={{ textAlign: 'right', fontWeight: 700 }}>{amount(item.total)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* foot */}
      <table style={{ marginTop: 8 }}>
        <tbody>
          <tr>
            <td style={{ width: '58%', verticalAlign: 'top' }}>
              <div style={{ fontWeight: 700 }}>Amount in words</div>
              <div style={{ marginBottom: 8 }}>{amountInWords(invoice.grand_total)}</div>

              {isGst && (
                <>
                  <div style={{ fontWeight: 700, marginTop: 6 }}>Tax summary</div>
                  <TaxSummaryRows items={items} interState={interState} />
                </>
              )}

              {declaration && <div style={{ marginTop: 8, fontStyle: 'italic' }}>{declaration}</div>}
              {shop.receipt_footer && <div style={{ marginTop: 8 }}>{shop.receipt_footer}</div>}
            </td>
            <td style={{ width: '42%', verticalAlign: 'top' }}>
              <table>
                <tbody className="r-mono">
                  <tr>
                    <td>Taxable value</td>
                    <td style={{ textAlign: 'right' }}>{amount(invoice.subtotal)}</td>
                  </tr>
                  {invoice.discount_amount > 0 && (
                    <tr>
                      <td>Discount</td>
                      <td style={{ textAlign: 'right' }}>− {amount(invoice.discount_amount)}</td>
                    </tr>
                  )}
                  {isGst && !interState && (
                    <>
                      <tr>
                        <td>CGST</td>
                        <td style={{ textAlign: 'right' }}>{amount(invoice.cgst_amount)}</td>
                      </tr>
                      <tr>
                        <td>SGST</td>
                        <td style={{ textAlign: 'right' }}>{amount(invoice.sgst_amount)}</td>
                      </tr>
                    </>
                  )}
                  {isGst && interState && (
                    <tr>
                      <td>IGST</td>
                      <td style={{ textAlign: 'right' }}>{amount(invoice.igst_amount)}</td>
                    </tr>
                  )}
                  {invoice.round_off !== 0 && (
                    <tr>
                      <td>Round off</td>
                      <td style={{ textAlign: 'right' }}>
                        {invoice.round_off > 0 ? '+' : '−'} {amount(Math.abs(invoice.round_off))}
                      </td>
                    </tr>
                  )}
                  <tr style={{ fontWeight: 800, fontSize: 13 }}>
                    <td>GRAND TOTAL</td>
                    <td style={{ textAlign: 'right' }}>₹ {amount(invoice.grand_total)}</td>
                  </tr>
                  <tr>
                    <td>Paid</td>
                    <td style={{ textAlign: 'right' }}>{amount(invoice.paid_amount)}</td>
                  </tr>
                  {invoice.credit_amount > 0 && (
                    <tr style={{ fontWeight: 700 }}>
                      <td>Balance due</td>
                      <td style={{ textAlign: 'right' }}>{amount(invoice.credit_amount)}</td>
                    </tr>
                  )}
                </tbody>
              </table>

              {shop.upi_id && invoice.credit_amount > 0 && (
                <div style={{ marginTop: 10, textAlign: 'center' }}>
                  <UpiQr
                    value={buildUpiUri({
                      vpa: shop.upi_id,
                      payeeName: shop.name,
                      amount: invoice.credit_amount,
                      note: `Bill ${invoice.invoice_number}`,
                    })}
                    size={96}
                  />
                  <div style={{ fontSize: 9 }}>Scan to pay · {shop.upi_id}</div>
                </div>
              )}

              <div style={{ marginTop: 28, textAlign: 'right' }}>
                <div style={{ borderTop: '0.6px solid #000', paddingTop: 3, display: 'inline-block', minWidth: 150 }}>
                  For <strong>{shop.name}</strong>
                  <div style={{ marginTop: 18, fontSize: 10 }}>Authorised Signatory</div>
                </div>
              </div>
            </td>
          </tr>
        </tbody>
      </table>

      <div style={{ marginTop: 10, fontSize: 9, textAlign: 'center' }}>
        This is a computer-generated invoice. · Generated by NERA POS
      </div>
    </div>
  )
}

/** Wrapper that keeps children out of print output. */
export function NoPrint({ children }: { children: ReactNode }) {
  return <div className="no-print">{children}</div>
}
