import { useEffect, useState } from 'react'
import clsx from 'clsx'
import { Banknote, Smartphone, CreditCard, Landmark, IndianRupee } from 'lucide-react'
import { Modal, Button, Input, Textarea, Alert } from '@/components/ui'
import { supabase, friendlyError } from '@/lib/supabase'
import { db } from '@/db/dexie'
import { useAuth } from '@/context/AuthContext'
import { useToast } from '@/context/ToastContext'
import { money } from '@/utils/format'
import { r2 } from '@/utils/gstCalculator'
import { newId } from '@/lib/device'
import { buildUpiUri, UpiQr } from '@/lib/upi'
import type { Customer, LedgerEntry } from '@/types'

const MODES = [
  { value: 'cash', label: 'Cash', Icon: Banknote },
  { value: 'upi', label: 'UPI', Icon: Smartphone },
  { value: 'card', label: 'Card', Icon: CreditCard },
  { value: 'bank', label: 'Bank', Icon: Landmark },
] as const

/**
 * Record money received against a khata balance.
 *
 * This writes only a ledger row — customers.current_balance is maintained by a
 * database trigger, so there is exactly one place the arithmetic happens and
 * the running balance can never drift from its history.
 */
export function RecordPaymentModal({
  open,
  onClose,
  onRecorded,
  customer,
}: {
  open: boolean
  onClose: () => void
  onRecorded: () => void
  customer: Customer
}) {
  const { shop, user } = useAuth()
  const toast = useToast()

  const [amount, setAmount] = useState('')
  const [mode, setMode] = useState<(typeof MODES)[number]['value']>('cash')
  const [reference, setReference] = useState('')
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setAmount(customer.current_balance > 0 ? String(customer.current_balance) : '')
    setMode('cash')
    setReference('')
    setNotes('')
    setError(null)
  }, [open, customer])

  const value = r2(Number(amount.replace(/[^\d.]/g, '')) || 0)
  const newBalance = r2(customer.current_balance - value)

  const submit = async () => {
    if (!shop) return
    if (value <= 0) {
      setError('Enter the amount received.')
      return
    }
    setBusy(true)
    setError(null)

    const entry: LedgerEntry = {
      id: newId(),
      shop_id: shop.id,
      customer_id: customer.id,
      type: 'payment_received',
      amount: value,
      payment_mode: mode,
      reference_id: reference.trim() || null,
      notes: notes.trim() || null,
      created_by: user?.id ?? null,
      created_at: new Date().toISOString(),
    }

    try {
      const { error: insertError } = await supabase.from('customer_ledger').insert({
        id: entry.id,
        shop_id: entry.shop_id,
        customer_id: entry.customer_id,
        type: entry.type,
        amount: entry.amount,
        payment_mode: entry.payment_mode,
        reference_id: entry.reference_id,
        notes: entry.notes,
      })
      if (insertError) throw insertError

      // Mirror locally so the new balance shows at once, even on a slow link.
      await db.ledger.put(entry)
      await db.customers.update(customer.id, { current_balance: newBalance })

      toast.success(`${money(value)} received from ${customer.name}`)
      onRecorded()
    } catch (e) {
      setError(friendlyError(e))
    } finally {
      setBusy(false)
    }
  }

  const quick = [customer.current_balance, 500, 1000, 2000].filter(
    (v, i, arr) => v > 0 && arr.indexOf(v) === i,
  )

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Record payment"
      subtitle={customer.name}
      size="md"
      footer={
        <div className="flex items-center gap-3">
          <div className="flex-1">
            <p className="text-xs text-slate-500">Balance after</p>
            <p
              className={clsx(
                'text-lg font-bold tnum',
                newBalance > 0 ? 'text-rose-600' : newBalance < 0 ? 'text-emerald-600' : 'text-slate-900',
              )}
            >
              {money(Math.abs(newBalance))}
              <span className="ml-1 text-xs font-medium text-slate-400">
                {newBalance > 0 ? 'due' : newBalance < 0 ? 'advance' : 'settled'}
              </span>
            </p>
          </div>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={submit} loading={busy}>
            Record {value > 0 ? money(value) : ''}
          </Button>
        </div>
      }
    >
      {error && (
        <Alert tone="error" className="mb-3">
          {error}
        </Alert>
      )}

      <div className="mb-4 rounded-xl bg-slate-50 px-4 py-3 text-center">
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
          Current balance
        </p>
        <p
          className={clsx(
            'text-2xl font-bold tnum',
            customer.current_balance > 0 ? 'text-rose-600' : 'text-emerald-600',
          )}
        >
          {money(Math.abs(customer.current_balance))}
        </p>
      </div>

      <Input
        autoFocus
        label="Amount received"
        required
        value={amount}
        onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))}
        inputMode="decimal"
        prefix={<IndianRupee size={14} />}
      />

      {quick.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {quick.map((v) => (
            <button
              key={v}
              onClick={() => setAmount(String(v))}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-semibold text-slate-700 transition hover:border-brand-400 hover:bg-brand-50"
            >
              {v === customer.current_balance ? `Full ${money(v)}` : `₹${v}`}
            </button>
          ))}
        </div>
      )}

      <p className="label-base mt-4">Received by</p>
      <div className="grid grid-cols-4 gap-1.5">
        {MODES.map(({ value: v, label, Icon }) => (
          <button
            key={v}
            onClick={() => setMode(v)}
            className={clsx(
              'flex flex-col items-center gap-1 rounded-xl border-2 py-2.5 text-[11px] font-semibold transition',
              mode === v
                ? 'border-brand-600 bg-brand-50 text-brand-700'
                : 'border-slate-200 text-slate-600 hover:border-slate-300',
            )}
          >
            <Icon size={17} />
            {label}
          </button>
        ))}
      </div>

      {mode === 'upi' && shop?.upi_id && value > 0 && (
        <div className="mt-3 flex flex-col items-center gap-2 rounded-xl bg-slate-50 p-3">
          <UpiQr
            value={buildUpiUri({
              vpa: shop.upi_id,
              payeeName: shop.name,
              amount: value,
              note: `Khata — ${customer.name}`,
            })}
            size={140}
          />
          <p className="text-xs font-semibold text-slate-600">{shop.upi_id}</p>
        </div>
      )}

      {(mode === 'upi' || mode === 'bank' || mode === 'card') && (
        <Input
          className="mt-3"
          label="Reference / UTR"
          value={reference}
          onChange={(e) => setReference(e.target.value)}
          placeholder="Optional"
        />
      )}

      <Textarea
        className="mt-3"
        label="Note"
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        rows={2}
        placeholder="Optional"
      />
    </Modal>
  )
}
