import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import clsx from 'clsx'
import {
  Search, UserPlus, Users, IndianRupee, MessageCircle, ChevronRight, Download, Wallet,
} from 'lucide-react'
import { useAuth } from '@/context/AuthContext'
import { useToast } from '@/context/ToastContext'
import { db } from '@/db/dexie'
import { pullShopData } from '@/services/dataSync'
import { QuickAddCustomer } from '@/components/pos/CustomerPicker'
import { RecordPaymentModal } from '@/components/customers/RecordPaymentModal'
import { Button, Input, Badge, EmptyState, StatCard, Tabs } from '@/components/ui'
import { money, waNumber } from '@/utils/format'
import { toCsv, downloadCsv } from '@/utils/csv'
import type { Customer } from '@/types'

type View = 'all' | 'due' | 'advance'

export default function Customers() {
  const { shop, can } = useAuth()
  const toast = useToast()

  const [customers, setCustomers] = useState<Customer[]>([])
  const [loading, setLoading] = useState(true)
  const [query, setQuery] = useState('')
  const [view, setView] = useState<View>('all')
  const [addOpen, setAddOpen] = useState(false)
  const [payFor, setPayFor] = useState<Customer | null>(null)

  const refresh = useCallback(async () => {
    if (!shop) return
    setLoading(true)
    try {
      const rows = await db.customers.where('shop_id').equals(shop.id).toArray()
      setCustomers(rows.filter((r) => r.is_active))
    } finally {
      setLoading(false)
    }
  }, [shop])

  useEffect(() => {
    void refresh()
    // A khata balance moves whenever another till takes a payment, so pull
    // fresh figures whenever this screen is opened.
    if (shop && navigator.onLine) {
      void pullShopData(shop.id).then(refresh).catch(() => undefined)
    }
  }, [refresh, shop])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    let pool = customers
    if (view === 'due') pool = pool.filter((c) => c.current_balance > 0)
    if (view === 'advance') pool = pool.filter((c) => c.current_balance < 0)
    if (q) {
      pool = pool.filter(
        (c) =>
          c.name.toLowerCase().includes(q) ||
          (c.phone ?? '').includes(q) ||
          (c.gstin ?? '').toLowerCase().includes(q),
      )
    }
    return [...pool].sort((a, b) => b.current_balance - a.current_balance || a.name.localeCompare(b.name))
  }, [customers, query, view])

  const stats = useMemo(() => {
    const receivable = customers.reduce((a, c) => a + Math.max(0, c.current_balance), 0)
    const advance = customers.reduce((a, c) => a + Math.max(0, -c.current_balance), 0)
    const dueCount = customers.filter((c) => c.current_balance > 0).length
    const overLimit = customers.filter(
      (c) => c.credit_limit > 0 && c.current_balance > c.credit_limit,
    ).length
    return { receivable, advance, dueCount, overLimit, total: customers.length }
  }, [customers])

  const exportCsv = () => {
    downloadCsv(
      `${shop?.name ?? 'shop'}-khata-${new Date().toISOString().slice(0, 10)}`,
      toCsv(
        filtered.map((c) => ({
          name: c.name,
          phone: c.phone ?? '',
          gstin: c.gstin ?? '',
          balance_due: c.current_balance,
          credit_limit: c.credit_limit,
        })),
      ),
    )
    toast.success('Khata exported')
  }

  const remind = (c: Customer) => {
    const wa = waNumber(c.phone)
    if (!wa) {
      toast.error(`${c.name} has no mobile number saved.`)
      return
    }
    const message =
      `Namaste ${c.name},\n\n` +
      `This is a gentle reminder from *${shop?.name}*.\n` +
      `Your outstanding balance is *₹${c.current_balance.toFixed(2)}*.\n\n` +
      (shop?.upi_id ? `You can pay by UPI to: ${shop.upi_id}\n\n` : '') +
      `Thank you!`
    window.open(`https://wa.me/${wa}?text=${encodeURIComponent(message)}`, '_blank', 'noopener')
  }

  if (!shop) return null

  return (
    <div className="p-3 sm:p-4 lg:p-6">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-bold text-slate-900">Customers &amp; Khata</h1>
          <p className="text-sm text-slate-500">Credit ledger and payment reminders</p>
        </div>
        <Button variant="outline" size="sm" icon={<Download size={15} />} onClick={exportCsv}>
          <span className="hidden sm:inline">Export</span>
        </Button>
        <Button size="sm" icon={<UserPlus size={15} />} onClick={() => setAddOpen(true)}>
          Add customer
        </Button>
      </div>

      <div className="mb-4 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <StatCard
          label="Total receivable"
          value={money(stats.receivable)}
          tone={stats.receivable > 0 ? 'red' : 'slate'}
          sub={`${stats.dueCount} customer${stats.dueCount === 1 ? '' : 's'}`}
          icon={<IndianRupee size={16} />}
        />
        <StatCard label="Customers" value={stats.total} icon={<Users size={16} />} />
        <StatCard
          label="Advance held"
          value={money(stats.advance)}
          tone={stats.advance > 0 ? 'green' : 'slate'}
          icon={<Wallet size={16} />}
        />
        <StatCard
          label="Over limit"
          value={stats.overLimit}
          tone={stats.overLimit > 0 ? 'amber' : 'slate'}
          sub={stats.overLimit > 0 ? 'Review these accounts' : 'None'}
        />
      </div>

      <div className="card mb-3 p-3">
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search by name, phone or GSTIN…"
          prefix={<Search size={15} />}
        />
        <Tabs
          className="mt-2.5"
          value={view}
          onChange={setView}
          tabs={[
            { value: 'all', label: 'All' },
            {
              value: 'due',
              label: 'Owing',
              badge: stats.dueCount > 0 ? <Badge tone="red">{stats.dueCount}</Badge> : undefined,
            },
            { value: 'advance', label: 'In advance' },
          ]}
        />
      </div>

      <div className="card overflow-hidden">
        {loading ? (
          <div className="space-y-px p-3">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="skeleton h-16" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={<Users size={24} />}
            title={customers.length === 0 ? 'No customers yet' : 'Nothing matches'}
            description={
              customers.length === 0
                ? 'Add customers here, or create them on the fly while billing.'
                : 'Try another search.'
            }
            action={
              customers.length === 0 ? (
                <Button icon={<UserPlus size={16} />} onClick={() => setAddOpen(true)}>
                  Add customer
                </Button>
              ) : undefined
            }
          />
        ) : (
          <ul className="divide-y divide-slate-100">
            {filtered.map((c) => {
              const overLimit = c.credit_limit > 0 && c.current_balance > c.credit_limit
              return (
                <li key={c.id} className="flex items-center gap-2 px-3 py-3 transition hover:bg-slate-50">
                  <Link to={`/customers/${c.id}`} className="flex min-w-0 flex-1 items-center gap-3">
                    <span
                      className={clsx(
                        'flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-bold',
                        c.current_balance > 0
                          ? 'bg-rose-50 text-rose-600'
                          : c.current_balance < 0
                            ? 'bg-emerald-50 text-emerald-600'
                            : 'bg-slate-100 text-slate-500',
                      )}
                    >
                      {c.name.slice(0, 2).toUpperCase()}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="truncate font-semibold text-slate-900">{c.name}</span>
                        {overLimit && <Badge tone="amber">Over limit</Badge>}
                        {c.gstin && <Badge tone="blue">B2B</Badge>}
                      </span>
                      <span className="block truncate text-xs text-slate-500">
                        {c.phone ?? 'No phone'}
                        {c.credit_limit > 0 && ` · Limit ${money(c.credit_limit)}`}
                      </span>
                    </span>
                  </Link>

                  <div className="text-right">
                    <p
                      className={clsx(
                        'font-bold tnum',
                        c.current_balance > 0
                          ? 'text-rose-600'
                          : c.current_balance < 0
                            ? 'text-emerald-600'
                            : 'text-slate-400',
                      )}
                    >
                      {c.current_balance === 0
                        ? '—'
                        : money(Math.abs(c.current_balance))}
                    </p>
                    <p className="text-[11px] text-slate-400">
                      {c.current_balance > 0 ? 'due' : c.current_balance < 0 ? 'advance' : 'settled'}
                    </p>
                  </div>

                  <div className="flex items-center gap-0.5">
                    {c.current_balance > 0 && c.phone && (
                      <button
                        onClick={() => remind(c)}
                        title="WhatsApp reminder"
                        className="rounded-lg p-2 text-slate-400 transition hover:bg-emerald-50 hover:text-emerald-600"
                      >
                        <MessageCircle size={16} />
                      </button>
                    )}
                    {can('customer.payment') && c.current_balance !== 0 && (
                      <Button size="sm" variant="outline" onClick={() => setPayFor(c)}>
                        Pay
                      </Button>
                    )}
                    <Link
                      to={`/customers/${c.id}`}
                      className="rounded-lg p-2 text-slate-300 transition hover:bg-slate-100 hover:text-slate-600"
                    >
                      <ChevronRight size={16} />
                    </Link>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </div>

      <QuickAddCustomer
        open={addOpen}
        onClose={() => setAddOpen(false)}
        onCreated={() => {
          setAddOpen(false)
          void refresh()
        }}
      />

      {payFor && (
        <RecordPaymentModal
          open
          customer={payFor}
          onClose={() => setPayFor(null)}
          onRecorded={() => {
            setPayFor(null)
            void refresh()
          }}
        />
      )}
    </div>
  )
}
