import { useEffect, useMemo, useState } from 'react'
import clsx from 'clsx'
import { Banknote, CreditCard, Smartphone, NotebookPen, Split, IndianRupee, TriangleAlert } from 'lucide-react'
import { Modal, Button, Input, Alert, Badge } from '@/components/ui'
import { money } from '@/utils/format'
import { r2 } from '@/utils/gstCalculator'
import { buildUpiUri, UpiQr } from '@/lib/upi'
import type { Customer, PaymentMode, Shop } from '@/types'

const MODES: Array<{ value: PaymentMode; label: string; Icon: typeof Banknote }> = [
  { value: 'cash', label: 'Cash', Icon: Banknote },
  { value: 'upi', label: 'UPI', Icon: Smartphone },
  { value: 'card', label: 'Card', Icon: CreditCard },
  { value: 'credit', label: 'Udhaar', Icon: NotebookPen },
  { value: 'split', label: 'Split', Icon: Split },
]

export interface PaymentResult {
  mode: PaymentMode
  paidAmount: number
  split: Record<string, number>
}

export function PaymentModal({
  open,
  onClose,
  onConfirm,
  total,
  shop,
  customer,
  busy,
}: {
  open: boolean
  onClose: () => void
  onConfirm: (result: PaymentResult) => void
  total: number
  shop: Shop
  customer: Customer | null
  busy?: boolean
}) {
  const [mode, setMode] = useState<PaymentMode>('cash')
  const [tendered, setTendered] = useState('')
  const [splitCash, setSplitCash] = useState('')
  const [splitUpi, setSplitUpi] = useState('')
  const [splitCard, setSplitCard] = useState('')

  useEffect(() => {
    if (!open) return
    setMode('cash')
    setTendered('')
    setSplitCash('')
    setSplitUpi('')
    setSplitCard('')
  }, [open])

  const num = (v: string) => Number(v.replace(/[^\d.]/g, '')) || 0

  const splitTotal = r2(num(splitCash) + num(splitUpi) + num(splitCard))

  const paidAmount = useMemo(() => {
    if (mode === 'credit') return 0
    if (mode === 'split') return Math.min(splitTotal, total)
    return total
  }, [mode, splitTotal, total])

  const creditAmount = r2(total - paidAmount)
  const changeDue = mode === 'cash' && num(tendered) > total ? r2(num(tendered) - total) : 0

  const overLimit =
    customer !== null &&
    customer.credit_limit > 0 &&
    creditAmount > 0 &&
    customer.current_balance + creditAmount > customer.credit_limit

  const needsCustomer = creditAmount > 0 && !customer

  const confirm = () => {
    const split: Record<string, number> = {}
    if (mode === 'split') {
      if (num(splitCash)) split.cash = num(splitCash)
      if (num(splitUpi)) split.upi = num(splitUpi)
      if (num(splitCard)) split.card = num(splitCard)
      if (creditAmount > 0) split.credit = creditAmount
    }
    onConfirm({ mode, paidAmount, split })
  }

  // Quick-tender buttons: the exact amount, then the usual notes above it.
  const denominations = useMemo(() => {
    const options = new Set<number>([Math.ceil(total)])
    for (const note of [50, 100, 200, 500, 2000]) {
      const rounded = Math.ceil(total / note) * note
      if (rounded >= total) options.add(rounded)
    }
    return [...options].sort((a, b) => a - b).slice(0, 5)
  }, [total])

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Payment"
      size="md"
      closeOnBackdrop={!busy}
      footer={
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              {creditAmount > 0 ? 'On credit' : 'Receiving'}
            </p>
            <p className="truncate text-lg font-bold tnum text-slate-900">
              {money(creditAmount > 0 ? creditAmount : paidAmount)}
            </p>
          </div>
          <Button
            size="lg"
            onClick={confirm}
            loading={busy}
            disabled={needsCustomer || (mode === 'split' && splitTotal === 0)}
            className="min-w-[160px]"
          >
            Charge &amp; Print
          </Button>
        </div>
      }
    >
      <div className="rounded-xl bg-slate-900 px-4 py-4 text-center text-white">
        <p className="text-xs font-semibold uppercase tracking-widest text-white/60">Amount payable</p>
        <p className="mt-1 text-4xl font-bold tnum">{money(total)}</p>
      </div>

      {/* mode selector */}
      <div className="mt-4 grid grid-cols-5 gap-1.5">
        {MODES.map(({ value, label, Icon }) => (
          <button
            key={value}
            onClick={() => setMode(value)}
            className={clsx(
              'flex flex-col items-center gap-1 rounded-xl border-2 py-2.5 text-[11px] font-semibold transition',
              mode === value
                ? 'border-brand-600 bg-brand-50 text-brand-700'
                : 'border-slate-200 text-slate-600 hover:border-slate-300',
            )}
          >
            <Icon size={18} />
            {label}
          </button>
        ))}
      </div>

      {/* per-mode body */}
      <div className="mt-4">
        {mode === 'cash' && (
          <div className="space-y-3">
            <Input
              label="Cash tendered"
              value={tendered}
              onChange={(e) => setTendered(e.target.value.replace(/[^\d.]/g, ''))}
              inputMode="decimal"
              prefix={<IndianRupee size={14} />}
              placeholder={String(Math.ceil(total))}
              autoFocus
            />
            <div className="flex flex-wrap gap-1.5">
              {denominations.map((d) => (
                <button
                  key={d}
                  onClick={() => setTendered(String(d))}
                  className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-semibold text-slate-700 transition hover:border-brand-400 hover:bg-brand-50"
                >
                  ₹{d}
                </button>
              ))}
            </div>
            {changeDue > 0 && (
              <div className="rounded-xl bg-emerald-50 px-4 py-3 text-center ring-1 ring-emerald-200">
                <p className="text-xs font-semibold uppercase tracking-wide text-emerald-700">
                  Return to customer
                </p>
                <p className="text-2xl font-bold tnum text-emerald-700">{money(changeDue)}</p>
              </div>
            )}
          </div>
        )}

        {mode === 'upi' && (
          <div className="flex flex-col items-center gap-3">
            {shop.upi_id ? (
              <>
                <div className="rounded-xl bg-white p-3 ring-1 ring-slate-200">
                  <UpiQr
                    value={buildUpiUri({
                      vpa: shop.upi_id,
                      payeeName: shop.name,
                      amount: total,
                      note: 'POS sale',
                    })}
                    size={180}
                  />
                </div>
                <p className="text-sm font-semibold text-slate-700">{shop.upi_id}</p>
                <p className="text-xs text-slate-500">
                  Customer scans with any UPI app. Confirm once you see the payment.
                </p>
              </>
            ) : (
              <Alert tone="warning" title="No UPI ID set">
                Add your UPI ID in Settings to show a payment QR here. You can still record the
                payment as UPI.
              </Alert>
            )}
          </div>
        )}

        {mode === 'card' && (
          <Alert tone="info">
            Run the amount on your card machine, then confirm here to print the bill.
          </Alert>
        )}

        {mode === 'credit' && (
          <div className="space-y-3">
            {customer ? (
              <div className="rounded-lg border border-slate-200 p-3">
                <p className="text-sm font-semibold text-slate-900">{customer.name}</p>
                <p className="mt-0.5 text-xs text-slate-500">
                  Current balance: <strong>{money(customer.current_balance)}</strong>
                  {customer.credit_limit > 0 && ` · Limit ${money(customer.credit_limit)}`}
                </p>
                <p className="mt-2 text-sm">
                  New balance after this bill:{' '}
                  <strong className="tnum">{money(customer.current_balance + total)}</strong>
                </p>
              </div>
            ) : (
              <Alert tone="error" title="Select a customer first">
                An udhaar bill has to be written against a name in the khata.
              </Alert>
            )}
          </div>
        )}

        {mode === 'split' && (
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-2">
              <Input
                label="Cash"
                value={splitCash}
                onChange={(e) => setSplitCash(e.target.value.replace(/[^\d.]/g, ''))}
                inputMode="decimal"
                placeholder="0"
              />
              <Input
                label="UPI"
                value={splitUpi}
                onChange={(e) => setSplitUpi(e.target.value.replace(/[^\d.]/g, ''))}
                inputMode="decimal"
                placeholder="0"
              />
              <Input
                label="Card"
                value={splitCard}
                onChange={(e) => setSplitCard(e.target.value.replace(/[^\d.]/g, ''))}
                inputMode="decimal"
                placeholder="0"
              />
            </div>
            <div className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-sm">
              <span className="text-slate-600">Collected</span>
              <span className="font-bold tnum">{money(splitTotal)}</span>
            </div>
            {creditAmount > 0 && (
              <div className="flex items-center justify-between rounded-lg bg-amber-50 px-3 py-2 text-sm ring-1 ring-amber-200">
                <span className="font-semibold text-amber-800">Remaining on khata</span>
                <span className="font-bold tnum text-amber-800">{money(creditAmount)}</span>
              </div>
            )}
            {splitTotal > total && (
              <p className="text-xs font-medium text-amber-700">
                That is {money(splitTotal - total)} more than the bill — only {money(total)} will be
                recorded as paid.
              </p>
            )}
          </div>
        )}
      </div>

      {/* guards */}
      {needsCustomer && (
        <Alert tone="error" className="mt-4" title="Customer required">
          Close this, pick a customer, then take the payment.
        </Alert>
      )}
      {overLimit && customer && (
        <Alert tone="warning" className="mt-4" title="Over the credit limit">
          <span className="flex items-center gap-1.5">
            <TriangleAlert size={14} />
            {customer.name} would owe {money(customer.current_balance + creditAmount)} against a
            limit of {money(customer.credit_limit)}.
          </span>
          <Badge tone="amber" className="mt-2">
            You can still proceed
          </Badge>
        </Alert>
      )}
    </Modal>
  )
}
