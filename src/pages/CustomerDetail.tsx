import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import clsx from 'clsx'
import {
  ArrowLeft, MessageCircle, Phone, ReceiptIndianRupee, Wallet, Pencil, Trash2,
} from 'lucide-react'
import { useAuth } from '@/context/AuthContext'
import { useToast } from '@/context/ToastContext'
import { db } from '@/db/dexie'
import { supabase, withTimeout, friendlyError } from '@/lib/supabase'
import { RecordPaymentModal } from '@/components/customers/RecordPaymentModal'
import {
  Button, Badge, EmptyState, StatCard, FullPageLoader, ConfirmDialog, Modal, Input, Select,
} from '@/components/ui'
import { money, dateTime, waNumber } from '@/utils/format'
import { INDIAN_STATES, isValidGstin, stateName } from '@/lib/indianStates'
import type { Customer, Invoice, LedgerEntry } from '@/types'

export default function CustomerDetail() {
  const { id } = useParams<{ id: string }>()
  const { shop, can } = useAuth()
  const toast = useToast()
  const navigate = useNavigate()

  const [customer, setCustomer] = useState<Customer | null>(null)
  const [ledger, setLedger] = useState<LedgerEntry[]>([])
  const [invoices, setInvoices] = useState<Invoice[]>([])
  const [loading, setLoading] = useState(true)
  const [payOpen, setPayOpen] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    if (!id || !shop) return
    setLoading(true)
    try {
      // Local first for instant paint, then refresh from the server.
      const local = await db.customers.get(id)
      if (local) setCustomer(local)

      const [{ data: fresh }, { data: ledgerRows }, { data: invoiceRows }] = await Promise.all([
        withTimeout(supabase.from('customers').select('*').eq('id', id).single(), 10_000, 'customer'),
        withTimeout(
          supabase
            .from('customer_ledger')
            .select('*')
            .eq('customer_id', id)
            .order('created_at', { ascending: false })
            .limit(200),
          10_000,
          'ledger',
        ),
        withTimeout(
          supabase
            .from('invoices')
            .select('*')
            .eq('customer_id', id)
            .order('billed_at', { ascending: false })
            .limit(50),
          10_000,
          'invoices',
        ),
      ])

      if (fresh) {
        setCustomer(fresh as Customer)
        await db.customers.put(fresh as Customer)
      }
      setLedger((ledgerRows ?? []) as LedgerEntry[])
      setInvoices((invoiceRows ?? []) as Invoice[])
    } catch {
      // Offline: whatever is cached stands.
      const cached = await db.ledger.where('customer_id').equals(id).toArray()
      setLedger(cached.sort((a, b) => b.created_at.localeCompare(a.created_at)))
    } finally {
      setLoading(false)
    }
  }, [id, shop])

  useEffect(() => {
    void load()
  }, [load])

  const remind = () => {
    if (!customer || !shop) return
    const wa = waNumber(customer.phone)
    if (!wa) {
      toast.error('No mobile number saved for this customer.')
      return
    }
    const message =
      `Namaste ${customer.name},\n\n` +
      `A gentle reminder from *${shop.name}*.\n` +
      `Outstanding balance: *₹${customer.current_balance.toFixed(2)}*\n\n` +
      (shop.upi_id ? `Pay by UPI: ${shop.upi_id}\n\n` : '') +
      `Thank you!`
    window.open(`https://wa.me/${wa}?text=${encodeURIComponent(message)}`, '_blank', 'noopener')
  }

  const deactivate = async () => {
    if (!customer) return
    setBusy(true)
    try {
      const { error } = await supabase
        .from('customers')
        .update({ is_active: false })
        .eq('id', customer.id)
      if (error) throw error
      await db.customers.update(customer.id, { is_active: false })
      toast.success(`${customer.name} removed`)
      navigate('/customers', { replace: true })
    } catch (e) {
      toast.error(friendlyError(e))
    } finally {
      setBusy(false)
      setDeleteOpen(false)
    }
  }

  if (loading && !customer) return <FullPageLoader message="Loading customer…" />
  if (!customer) {
    return (
      <div className="p-6">
        <EmptyState
          title="Customer not found"
          description="They may have been removed."
          action={
            <Link to="/customers">
              <Button variant="secondary">Back to customers</Button>
            </Link>
          }
        />
      </div>
    )
  }

  const totalBilled = invoices
    .filter((i) => i.status === 'completed')
    .reduce((a, i) => a + i.grand_total, 0)
  const totalPaid = ledger
    .filter((l) => l.type === 'payment_received')
    .reduce((a, l) => a + l.amount, 0)

  return (
    <div className="p-3 sm:p-4 lg:p-6">
      <Link
        to="/customers"
        className="mb-3 inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 transition hover:text-slate-900"
      >
        <ArrowLeft size={16} /> All customers
      </Link>

      {/* header */}
      <div className="card mb-4 p-4">
        <div className="flex flex-wrap items-start gap-4">
          <div
            className={clsx(
              'flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl text-lg font-bold',
              customer.current_balance > 0
                ? 'bg-rose-50 text-rose-600'
                : 'bg-emerald-50 text-emerald-600',
            )}
          >
            {customer.name.slice(0, 2).toUpperCase()}
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-bold text-slate-900">{customer.name}</h1>
              {customer.gstin && <Badge tone="blue">B2B · {customer.gstin}</Badge>}
              {customer.credit_limit > 0 && customer.current_balance > customer.credit_limit && (
                <Badge tone="amber">Over limit</Badge>
              )}
            </div>
            <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-slate-500">
              {customer.phone && (
                <a
                  href={`tel:${customer.phone}`}
                  className="inline-flex items-center gap-1 hover:text-slate-900"
                >
                  <Phone size={13} /> {customer.phone}
                </a>
              )}
              {customer.state_code && <span>{stateName(customer.state_code)}</span>}
              {customer.credit_limit > 0 && <span>Limit {money(customer.credit_limit)}</span>}
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            {customer.current_balance > 0 && customer.phone && (
              <Button variant="outline" icon={<MessageCircle size={16} />} onClick={remind}>
                Remind
              </Button>
            )}
            {can('customer.payment') && (
              <Button icon={<Wallet size={16} />} onClick={() => setPayOpen(true)}>
                Record payment
              </Button>
            )}
            {can('customer.manage') && (
              <>
                <Button variant="ghost" icon={<Pencil size={16} />} onClick={() => setEditOpen(true)} />
                <Button
                  variant="ghost"
                  icon={<Trash2 size={16} />}
                  onClick={() => setDeleteOpen(true)}
                />
              </>
            )}
          </div>
        </div>
      </div>

      {/* stats */}
      <div className="mb-4 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <StatCard
          label="Balance"
          value={money(Math.abs(customer.current_balance))}
          sub={
            customer.current_balance > 0
              ? 'Owed to you'
              : customer.current_balance < 0
                ? 'Advance with you'
                : 'Settled'
          }
          tone={customer.current_balance > 0 ? 'red' : customer.current_balance < 0 ? 'green' : 'slate'}
        />
        <StatCard label="Lifetime billed" value={money(totalBilled)} />
        <StatCard label="Total paid" value={money(totalPaid)} tone="green" />
        <StatCard label="Bills" value={invoices.length} icon={<ReceiptIndianRupee size={16} />} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* ledger */}
        <section className="card overflow-hidden">
          <h2 className="border-b border-slate-200 px-4 py-3 text-sm font-bold text-slate-900">
            Khata ledger
          </h2>
          {ledger.length === 0 ? (
            <EmptyState title="No entries yet" description="Credit sales and payments appear here." />
          ) : (
            <ul className="max-h-[480px] divide-y divide-slate-100 overflow-y-auto">
              {ledger.map((entry) => {
                const isCredit = entry.type === 'credit_sale' || entry.type === 'opening_balance'
                return (
                  <li key={entry.id} className="flex items-start gap-3 px-4 py-3">
                    <span
                      className={clsx(
                        'mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold',
                        isCredit ? 'bg-rose-50 text-rose-600' : 'bg-emerald-50 text-emerald-600',
                      )}
                    >
                      {isCredit ? '+' : '−'}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-slate-900">
                        {entry.type === 'credit_sale'
                          ? 'Credit sale'
                          : entry.type === 'payment_received'
                            ? `Payment received${entry.payment_mode ? ` (${entry.payment_mode})` : ''}`
                            : entry.type === 'return_credit'
                              ? 'Return / reversal'
                              : 'Opening balance'}
                      </p>
                      <p className="text-xs text-slate-500">{dateTime(entry.created_at)}</p>
                      {entry.notes && <p className="mt-0.5 text-xs text-slate-600">{entry.notes}</p>}
                    </div>
                    <p
                      className={clsx(
                        'shrink-0 font-bold tnum',
                        isCredit ? 'text-rose-600' : 'text-emerald-600',
                      )}
                    >
                      {money(entry.amount)}
                    </p>
                  </li>
                )
              })}
            </ul>
          )}
        </section>

        {/* invoices */}
        <section className="card overflow-hidden">
          <h2 className="border-b border-slate-200 px-4 py-3 text-sm font-bold text-slate-900">
            Bills
          </h2>
          {invoices.length === 0 ? (
            <EmptyState title="No bills yet" />
          ) : (
            <ul className="max-h-[480px] divide-y divide-slate-100 overflow-y-auto">
              {invoices.map((inv) => (
                <li key={inv.id} className="flex items-center gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                      {inv.invoice_number}
                      {inv.status === 'cancelled' && <Badge tone="red">Cancelled</Badge>}
                    </p>
                    <p className="text-xs text-slate-500">{dateTime(inv.billed_at)}</p>
                  </div>
                  <div className="text-right">
                    <p className="font-bold tnum text-slate-900">{money(inv.grand_total)}</p>
                    {inv.credit_amount > 0 && (
                      <p className="text-xs font-semibold tnum text-rose-600">
                        {money(inv.credit_amount)} on credit
                      </p>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {payOpen && (
        <RecordPaymentModal
          open
          customer={customer}
          onClose={() => setPayOpen(false)}
          onRecorded={() => {
            setPayOpen(false)
            void load()
          }}
        />
      )}

      <EditCustomerModal
        open={editOpen}
        customer={customer}
        onClose={() => setEditOpen(false)}
        onSaved={() => {
          setEditOpen(false)
          void load()
        }}
      />

      <ConfirmDialog
        open={deleteOpen}
        title={`Remove ${customer.name}?`}
        message={
          customer.current_balance !== 0
            ? `This account still has a balance of ${money(Math.abs(customer.current_balance))}. Removing it hides the customer but keeps every past bill and ledger entry.`
            : 'The customer is hidden from lists. Past bills are kept.'
        }
        confirmLabel="Remove"
        busy={busy}
        onConfirm={deactivate}
        onCancel={() => setDeleteOpen(false)}
      />
    </div>
  )
}

function EditCustomerModal({
  open,
  onClose,
  onSaved,
  customer,
}: {
  open: boolean
  onClose: () => void
  onSaved: () => void
  customer: Customer
}) {
  const toast = useToast()
  const [name, setName] = useState(customer.name)
  const [phone, setPhone] = useState(customer.phone ?? '')
  const [gstin, setGstin] = useState(customer.gstin ?? '')
  const [stateCode, setStateCode] = useState(customer.state_code ?? '')
  const [creditLimit, setCreditLimit] = useState(String(customer.credit_limit || ''))
  const [busy, setBusy] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})

  useEffect(() => {
    if (!open) return
    setName(customer.name)
    setPhone(customer.phone ?? '')
    setGstin(customer.gstin ?? '')
    setStateCode(customer.state_code ?? '')
    setCreditLimit(String(customer.credit_limit || ''))
    setErrors({})
  }, [open, customer])

  const save = async () => {
    const next: Record<string, string> = {}
    if (!name.trim()) next.name = 'Name is required'
    if (gstin.trim() && !isValidGstin(gstin)) next.gstin = 'That GSTIN does not look right'
    setErrors(next)
    if (Object.keys(next).length) return

    setBusy(true)
    try {
      const patch = {
        name: name.trim(),
        phone: phone.trim() || null,
        gstin: gstin.trim().toUpperCase() || null,
        state_code: stateCode || null,
        credit_limit: Number(creditLimit) || 0,
      }
      const { error } = await supabase.from('customers').update(patch).eq('id', customer.id)
      if (error) throw error
      await db.customers.update(customer.id, patch)
      toast.success('Customer updated')
      onSaved()
    } catch (e) {
      toast.error(friendlyError(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Edit customer"
      size="md"
      footer={
        <div className="flex gap-2">
          <Button variant="secondary" block onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button block onClick={save} loading={busy}>
            Save
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        <Input label="Name" required value={name} onChange={(e) => setName(e.target.value)} error={errors.name} />
        <Input label="Mobile" value={phone} onChange={(e) => setPhone(e.target.value)} prefix="+91" inputMode="numeric" />
        <Input
          label="GSTIN"
          value={gstin}
          onChange={(e) => setGstin(e.target.value.toUpperCase())}
          error={errors.gstin}
          maxLength={15}
        />
        <Select
          label="State"
          value={stateCode}
          onChange={(e) => setStateCode(e.target.value)}
          options={INDIAN_STATES.map((s) => ({ value: s.code, label: `${s.name} (${s.code})` }))}
          placeholder="Same as shop"
        />
        <Input
          label="Credit limit"
          value={creditLimit}
          onChange={(e) => setCreditLimit(e.target.value.replace(/[^\d.]/g, ''))}
          inputMode="decimal"
          prefix="₹"
          hint="0 means no limit"
        />
      </div>
    </Modal>
  )
}
