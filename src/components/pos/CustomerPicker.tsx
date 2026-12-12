import { useEffect, useMemo, useState } from 'react'
import { Search, UserPlus, Phone, X, IndianRupee } from 'lucide-react'
import { db } from '@/db/dexie'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/context/AuthContext'
import { useToast } from '@/context/ToastContext'
import { Modal, Input, Button, Badge, EmptyState, Select } from '@/components/ui'
import { INDIAN_STATES, isValidGstin, stateCodeFromGstin } from '@/lib/indianStates'
import { money, normalisePhone } from '@/utils/format'
import { newId } from '@/lib/device'
import { friendlyError } from '@/lib/supabase'
import type { Customer } from '@/types'

/** Pick an existing khata customer, or add one in two fields and carry on. */
export function CustomerPicker({
  open,
  onClose,
  onSelect,
}: {
  open: boolean
  onClose: () => void
  onSelect: (customer: Customer | null) => void
}) {
  const { shop } = useAuth()
  const [query, setQuery] = useState('')
  const [all, setAll] = useState<Customer[]>([])
  const [adding, setAdding] = useState(false)

  useEffect(() => {
    if (!open || !shop) return
    setQuery('')
    setAdding(false)
    void db.customers
      .where('shop_id')
      .equals(shop.id)
      .toArray()
      .then((rows) => setAll(rows.filter((r) => r.is_active)))
  }, [open, shop])

  const results = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = q
      ? all.filter(
          (c) =>
            c.name.toLowerCase().includes(q) ||
            (c.phone ?? '').includes(q) ||
            (c.gstin ?? '').toLowerCase().includes(q),
        )
      : all
    return [...list]
      .sort((a, b) => b.current_balance - a.current_balance || a.name.localeCompare(b.name))
      .slice(0, 50)
  }, [all, query])

  if (adding) {
    return (
      <QuickAddCustomer
        open={open}
        prefill={query}
        onClose={() => setAdding(false)}
        onCreated={(c) => {
          setAll((list) => [c, ...list])
          onSelect(c)
        }}
      />
    )
  }

  return (
    <Modal open={open} onClose={onClose} title="Customer" size="md">
      <Input
        autoFocus
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Name, phone or GSTIN"
        prefix={<Search size={15} />}
      />

      <div className="mt-3 flex gap-2">
        <Button
          variant="outline"
          block
          icon={<UserPlus size={16} />}
          onClick={() => setAdding(true)}
        >
          Add new customer
        </Button>
        <Button variant="secondary" icon={<X size={16} />} onClick={() => onSelect(null)}>
          Walk-in
        </Button>
      </div>

      <div className="mt-3 max-h-[46vh] space-y-1.5 overflow-y-auto">
        {results.length === 0 ? (
          <EmptyState
            title={query ? 'No match' : 'No customers yet'}
            description={
              query ? 'Add them as a new customer.' : 'Customers you add while billing appear here.'
            }
          />
        ) : (
          results.map((c) => (
            <button
              key={c.id}
              onClick={() => onSelect(c)}
              className="flex w-full items-center gap-3 rounded-lg border border-slate-200 px-3 py-2.5 text-left transition hover:border-brand-300 hover:bg-brand-50/40"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-slate-900">{c.name}</p>
                <p className="truncate text-xs text-slate-500">
                  {c.phone ? (
                    <span className="inline-flex items-center gap-1">
                      <Phone size={11} /> {c.phone}
                    </span>
                  ) : (
                    'No phone'
                  )}
                  {c.gstin && ` · ${c.gstin}`}
                </p>
              </div>
              {c.current_balance > 0 ? (
                <Badge tone="red">{money(c.current_balance)} due</Badge>
              ) : c.current_balance < 0 ? (
                <Badge tone="green">{money(-c.current_balance)} advance</Badge>
              ) : null}
            </button>
          ))
        )}
      </div>
    </Modal>
  )
}

/* ---------------------------------------------------------------- quick add */

export function QuickAddCustomer({
  open,
  onClose,
  onCreated,
  prefill = '',
}: {
  open: boolean
  onClose: () => void
  onCreated: (customer: Customer) => void
  prefill?: string
}) {
  const { shop } = useAuth()
  const toast = useToast()

  // A number typed in the search box is almost always a phone number.
  const looksLikePhone = /^\d{6,}$/.test(prefill.trim())
  const [name, setName] = useState(looksLikePhone ? '' : prefill)
  const [phone, setPhone] = useState(looksLikePhone ? prefill : '')
  const [gstin, setGstin] = useState('')
  const [stateCode, setStateCode] = useState(shop?.state_code ?? '')
  const [creditLimit, setCreditLimit] = useState('')
  const [busy, setBusy] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})

  const submit = async () => {
    if (!shop) return
    const next: Record<string, string> = {}
    if (!name.trim()) next.name = 'Name is required'
    const normalised = normalisePhone(phone)
    if (phone.trim() && (!normalised || normalised.length !== 10))
      next.phone = 'Enter a 10-digit mobile number'
    if (gstin.trim() && !isValidGstin(gstin)) next.gstin = 'That GSTIN does not look right'
    setErrors(next)
    if (Object.keys(next).length > 0) return

    setBusy(true)
    const customer: Customer = {
      id: newId(),
      shop_id: shop.id,
      name: name.trim(),
      phone: normalised,
      gstin: gstin.trim() ? gstin.trim().toUpperCase() : null,
      // A GSTIN carries its own state, and that is what decides IGST vs CGST.
      state_code: gstin.trim() ? stateCodeFromGstin(gstin) : stateCode || null,
      address: null,
      credit_limit: Number(creditLimit) || 0,
      current_balance: 0,
      is_active: true,
      updated_at: new Date().toISOString(),
    }

    try {
      // Local first so billing continues even if this insert cannot reach the
      // server; the row syncs with the next catalogue pull.
      await db.customers.put(customer)
      const { error } = await supabase.from('customers').insert({
        id: customer.id,
        shop_id: customer.shop_id,
        name: customer.name,
        phone: customer.phone,
        gstin: customer.gstin,
        state_code: customer.state_code,
        credit_limit: customer.credit_limit,
      })
      if (error && !/Failed to fetch|NetworkError|timeout/i.test(error.message)) {
        throw error
      }
      toast.success(`${customer.name} added`)
      onCreated(customer)
    } catch (e) {
      await db.customers.delete(customer.id)
      toast.error(friendlyError(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="New customer"
      subtitle="Only the name is required"
      size="md"
      footer={
        <div className="flex gap-2">
          <Button variant="secondary" block onClick={onClose} disabled={busy}>
            Back
          </Button>
          <Button block onClick={submit} loading={busy}>
            Save &amp; select
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        <Input
          autoFocus
          label="Customer name"
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
          error={errors.name}
          placeholder="Ramesh Kumar"
        />
        <Input
          label="Mobile number"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          error={errors.phone}
          inputMode="numeric"
          placeholder="9876543210"
          prefix="+91"
          hint="Used for WhatsApp bills and payment reminders"
        />
        <Input
          label="GSTIN (for B2B bills)"
          value={gstin}
          onChange={(e) => setGstin(e.target.value.toUpperCase())}
          error={errors.gstin}
          placeholder="33AAAAA0000A1Z5"
          maxLength={15}
          hint="Sets the place of supply automatically"
        />
        {!gstin.trim() && (
          <Select
            label="State (place of supply)"
            value={stateCode}
            onChange={(e) => setStateCode(e.target.value)}
            options={INDIAN_STATES.map((s) => ({ value: s.code, label: `${s.name} (${s.code})` }))}
            placeholder="Same as shop"
            hint="Only matters for GST-registered buyers in another state"
          />
        )}
        <Input
          label="Credit limit"
          value={creditLimit}
          onChange={(e) => setCreditLimit(e.target.value.replace(/[^\d.]/g, ''))}
          inputMode="decimal"
          prefix={<IndianRupee size={14} />}
          placeholder="0"
          hint="0 means no limit is enforced"
        />
      </div>
    </Modal>
  )
}
