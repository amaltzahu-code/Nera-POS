import clsx from 'clsx'
import { Minus, Plus, Trash2, Percent, ScanBarcode, UserRound, X } from 'lucide-react'
import { Button, Badge } from '@/components/ui'
import { money, qty as fmtQty } from '@/utils/format'
import type { CartTotals } from '@/utils/gstCalculator'
import type { CartLine, Customer, Shop } from '@/types'

/**
 * The cart. Quantity is editable to three decimals because a grocery sells
 * 0.250 kg as readily as an apparel shop sells 1 piece.
 */
export function CartPanel({
  lines,
  totals,
  shop,
  customer,
  billDiscount,
  onQty,
  onDiscount,
  onRemove,
  onClear,
  onPickCustomer,
  onClearCustomer,
  onEditSerials,
  canDiscount,
}: {
  lines: CartLine[]
  totals: CartTotals
  shop: Shop
  customer: Customer | null
  billDiscount: number
  onQty: (key: string, qty: number) => void
  onDiscount: (key: string, discount: number) => void
  onRemove: (key: string) => void
  onClear: () => void
  onPickCustomer: () => void
  onClearCustomer: () => void
  onEditSerials: (line: CartLine) => void
  canDiscount: boolean
}) {
  const isGst = shop.gst_mode === 'regular_gst'

  return (
    <div className="flex h-full flex-col bg-white">
      {/* customer strip */}
      <div className="flex items-center gap-2 border-b border-slate-200 px-3 py-2">
        <button
          onClick={onPickCustomer}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-1.5 text-left transition hover:bg-slate-50"
        >
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-500">
            <UserRound size={16} />
          </span>
          <span className="min-w-0">
            <span className="block truncate text-sm font-semibold text-slate-900">
              {customer?.name ?? 'Walk-in customer'}
            </span>
            <span className="block truncate text-[11px] text-slate-500">
              {customer
                ? customer.current_balance > 0
                  ? `${money(customer.current_balance)} due`
                  : (customer.phone ?? 'Tap to change')
                : 'Tap to select for khata / GST bill'}
            </span>
          </span>
        </button>
        {customer && (
          <button
            onClick={onClearCustomer}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            title="Switch to walk-in"
          >
            <X size={16} />
          </button>
        )}
      </div>

      {/* lines */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {lines.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center text-slate-400">
            <ScanBarcode size={32} />
            <p className="text-sm font-medium">Scan or tap a product to start</p>
            <p className="text-xs">F2 jumps to search</p>
          </div>
        ) : (
          <ul className="divide-y divide-slate-100">
            {totals.lines.map((line) => (
              <li key={line.key} className="px-3 py-2.5">
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold leading-tight text-slate-900">
                      {line.name}
                    </p>
                    <p className="truncate text-[11px] leading-tight text-slate-500">
                      {line.variant_label !== 'Default' && `${line.variant_label} · `}
                      {money(line.unit_price)}/{line.unit}
                      {isGst && ` · GST ${line.gst_rate}%`}
                      {line.stock_qty < line.qty && (
                        <span className="ml-1 font-semibold text-amber-600">
                          only {fmtQty(line.stock_qty)} in stock
                        </span>
                      )}
                    </p>
                    {line.track_serial && (
                      <button
                        onClick={() => onEditSerials(line)}
                        className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-brand-600 hover:text-brand-800"
                      >
                        <ScanBarcode size={11} />
                        {line.serials.length > 0
                          ? `${line.serials.length} serial${line.serials.length === 1 ? '' : 's'}`
                          : 'Add IMEI / serial'}
                      </button>
                    )}
                  </div>
                  <div className="text-right">
                    <p className="text-sm font-bold tnum text-slate-900">{money(line.tax.total)}</p>
                    {line.tax.discount > 0 && (
                      <p className="text-[11px] font-medium tnum text-emerald-600">
                        −{money(line.tax.discount)}
                      </p>
                    )}
                  </div>
                  <button
                    onClick={() => onRemove(line.key)}
                    className="-mr-1 rounded-lg p-1.5 text-slate-300 transition hover:bg-rose-50 hover:text-rose-600"
                    aria-label={`Remove ${line.name}`}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>

                <div className="mt-2 flex items-center gap-1.5">
                  <div className="flex items-center overflow-hidden rounded-lg border border-slate-300">
                    <button
                      onClick={() => onQty(line.key, Math.max(0, line.qty - stepFor(line)))}
                      className="flex h-9 w-9 items-center justify-center text-slate-600 transition hover:bg-slate-100 active:bg-slate-200"
                      aria-label="Decrease"
                    >
                      <Minus size={15} />
                    </button>
                    <input
                      value={line.qty}
                      onChange={(e) => {
                        const v = e.target.value.replace(/[^\d.]/g, '')
                        onQty(line.key, Number(v) || 0)
                      }}
                      onFocus={(e) => e.target.select()}
                      inputMode="decimal"
                      className="h-9 w-16 border-x border-slate-300 bg-white text-center text-sm font-bold tnum text-slate-900 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-brand-500"
                      aria-label={`Quantity of ${line.name}`}
                    />
                    <button
                      onClick={() => onQty(line.key, line.qty + stepFor(line))}
                      className="flex h-9 w-9 items-center justify-center text-slate-600 transition hover:bg-slate-100 active:bg-slate-200"
                      aria-label="Increase"
                    >
                      <Plus size={15} />
                    </button>
                  </div>
                  <span className="text-xs font-medium text-slate-500">{line.unit}</span>

                  {canDiscount && (
                    <div className="ml-auto flex items-center gap-1 rounded-lg border border-slate-300 px-2">
                      <Percent size={12} className="text-slate-400" />
                      <input
                        value={line.discount || ''}
                        onChange={(e) =>
                          onDiscount(line.key, Number(e.target.value.replace(/[^\d.]/g, '')) || 0)
                        }
                        onFocus={(e) => e.target.select()}
                        inputMode="decimal"
                        placeholder="Disc ₹"
                        className="h-9 w-20 bg-transparent text-right text-sm tnum text-slate-900 placeholder:text-xs placeholder:text-slate-400 focus:outline-none"
                        aria-label={`Discount on ${line.name}`}
                      />
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* totals */}
      {lines.length > 0 && (
        <div className="border-t border-slate-200 bg-slate-50 px-3 py-2.5">
          <Row label={`Taxable (${totals.item_count} item${totals.item_count === 1 ? '' : 's'})`} value={money(totals.subtotal)} />
          {totals.discount_amount > 0 && (
            <Row label="Discount" value={`− ${money(totals.discount_amount)}`} tone="green" />
          )}
          {isGst && totals.cgst_amount > 0 && (
            <>
              <Row label="CGST" value={money(totals.cgst_amount)} muted />
              <Row label="SGST" value={money(totals.sgst_amount)} muted />
            </>
          )}
          {isGst && totals.igst_amount > 0 && (
            <Row label="IGST" value={money(totals.igst_amount)} muted />
          )}
          {totals.round_off !== 0 && (
            <Row
              label="Round off"
              value={`${totals.round_off > 0 ? '+' : '−'} ${money(Math.abs(totals.round_off))}`}
              muted
            />
          )}

          <div className="mt-1.5 flex items-end justify-between border-t border-slate-300 pt-1.5">
            <div>
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Total
              </span>
              {totals.supply_type === 'inter_state' && (
                <Badge tone="blue" className="ml-1.5">
                  IGST
                </Badge>
              )}
              {billDiscount > 0 && (
                <Badge tone="green" className="ml-1.5">
                  Bill disc {money(billDiscount)}
                </Badge>
              )}
            </div>
            <span className="text-2xl font-bold tnum leading-none text-slate-900">
              {money(totals.grand_total)}
            </span>
          </div>

          <button
            onClick={onClear}
            className="mt-2 w-full rounded-lg py-1 text-xs font-semibold text-slate-400 transition hover:bg-rose-50 hover:text-rose-600"
          >
            Clear bill
          </button>
        </div>
      )}
    </div>
  )
}

/** Groceries move in 100 g steps; everything else in whole units. */
function stepFor(line: CartLine): number {
  return line.unit === 'kg' || line.unit === 'ltr' ? 0.25 : line.unit === 'gm' || line.unit === 'ml' ? 50 : 1
}

function Row({
  label,
  value,
  muted,
  tone,
}: {
  label: string
  value: string
  muted?: boolean
  tone?: 'green'
}) {
  return (
    <div className="flex items-center justify-between py-0.5 text-sm">
      <span className={clsx(muted ? 'text-xs text-slate-500' : 'text-slate-600')}>{label}</span>
      <span
        className={clsx(
          'font-semibold tnum',
          muted && 'text-xs text-slate-500',
          tone === 'green' && 'text-emerald-600',
          !muted && !tone && 'text-slate-900',
        )}
      >
        {value}
      </span>
    </div>
  )
}

export function CheckoutBar({
  total,
  itemCount,
  disabled,
  busy,
  onCheckout,
  onDiscount,
  canDiscount,
}: {
  total: number
  itemCount: number
  disabled: boolean
  busy: boolean
  onCheckout: () => void
  onDiscount: () => void
  canDiscount: boolean
}) {
  return (
    <div className="flex items-center gap-2 border-t border-slate-200 bg-white px-3 py-2.5">
      {canDiscount && (
        <Button variant="outline" size="lg" onClick={onDiscount} disabled={disabled} title="F4">
          <Percent size={16} />
        </Button>
      )}
      <Button
        size="xl"
        block
        onClick={onCheckout}
        disabled={disabled}
        loading={busy}
        className="justify-between"
      >
        <span className="flex items-center gap-2">
          Checkout
          <span className="rounded bg-white/20 px-1.5 py-0.5 text-[10px] font-bold">F8</span>
        </span>
        <span className="tnum">{money(total)}</span>
      </Button>
      {itemCount > 0 && (
        <span className="sr-only">{itemCount} items in the bill</span>
      )}
    </div>
  )
}
