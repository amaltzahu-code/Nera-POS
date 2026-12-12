import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import clsx from 'clsx'
import {
  ShieldCheck, Search, Store, Download, LogOut, ArrowLeft, CirclePause, CirclePlay, Hourglass,
} from 'lucide-react'
import { useAuth } from '@/context/AuthContext'
import { useToast } from '@/context/ToastContext'
import { supabase, withTimeout, friendlyError } from '@/lib/supabase'
import {
  Button, Input, Badge, EmptyState, StatCard, Select, FullPageLoader, ConfirmDialog,
} from '@/components/ui'
import { money, dateOnly } from '@/utils/format'
import { toCsv, downloadCsv } from '@/utils/csv'
import { stateName } from '@/lib/indianStates'
import type { SubscriptionStatus } from '@/types'

interface AdminShop {
  id: string
  name: string
  category: string
  gst_mode: string
  gstin: string | null
  state_code: string
  phone: string | null
  owner_name: string
  owner_email: string
  subscription_status: SubscriptionStatus
  created_at: string
  staff_count: number
  invoice_count: number
  gross_sales: number
}

const CATEGORY_LABELS: Record<string, string> = {
  apparel: 'Apparel',
  supermarket: 'Supermarket',
  mobile_electronics: 'Mobile & Electronics',
  auto_accessories: 'Vehicle Accessories',
  general: 'General retail',
}

/** Platform console. Read-only over tenant data, plus the subscription switch. */
export default function SuperAdmin() {
  const { member, signOut } = useAuth()
  const toast = useToast()

  const [shops, setShops] = useState<AdminShop[]>([])
  const [loading, setLoading] = useState(true)
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('')
  const [category, setCategory] = useState('')
  const [pending, setPending] = useState<{ shop: AdminShop; next: SubscriptionStatus } | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const { data, error } = await withTimeout(supabase.rpc('admin_list_shops'), 20_000, 'shops')
      if (error) throw error
      setShops((data ?? []) as AdminShop[])
    } catch (e) {
      toast.error(friendlyError(e))
    } finally {
      setLoading(false)
    }
  }, [toast])

  useEffect(() => {
    void load()
  }, [load])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return shops.filter((s) => {
      if (status && s.subscription_status !== status) return false
      if (category && s.category !== category) return false
      if (!q) return true
      return (
        s.name.toLowerCase().includes(q) ||
        s.owner_name.toLowerCase().includes(q) ||
        s.owner_email.toLowerCase().includes(q) ||
        (s.phone ?? '').includes(q) ||
        (s.gstin ?? '').toLowerCase().includes(q)
      )
    })
  }, [shops, query, status, category])

  const stats = useMemo(
    () => ({
      total: shops.length,
      active: shops.filter((s) => s.subscription_status === 'active').length,
      trial: shops.filter((s) => s.subscription_status === 'trial').length,
      suspended: shops.filter((s) => s.subscription_status === 'suspended').length,
      invoices: shops.reduce((a, s) => a + Number(s.invoice_count), 0),
      gmv: shops.reduce((a, s) => a + Number(s.gross_sales), 0),
    }),
    [shops],
  )

  const applyStatus = async () => {
    if (!pending) return
    setBusy(true)
    try {
      const { error } = await supabase.rpc('admin_set_subscription', {
        p_shop_id: pending.shop.id,
        p_status: pending.next,
      })
      if (error) throw error
      toast.success(`${pending.shop.name} set to ${pending.next}`)
      setPending(null)
      await load()
    } catch (e) {
      toast.error(friendlyError(e))
    } finally {
      setBusy(false)
    }
  }

  const exportCsv = () => {
    downloadCsv(
      `nera-pos-shops-${new Date().toISOString().slice(0, 10)}`,
      toCsv(
        filtered.map((s) => ({
          shop: s.name,
          category: s.category,
          owner: s.owner_name,
          email: s.owner_email,
          phone: s.phone ?? '',
          state: stateName(s.state_code),
          gst_mode: s.gst_mode,
          gstin: s.gstin ?? '',
          status: s.subscription_status,
          staff: s.staff_count,
          invoices: s.invoice_count,
          gross_sales: s.gross_sales,
          created: s.created_at,
        })),
      ),
    )
  }

  if (loading) return <FullPageLoader message="Loading the platform…" />

  return (
    <div className="min-h-screen bg-slate-100">
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white px-4 py-3">
        <div className="mx-auto flex max-w-7xl items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-violet-600 text-white">
            <ShieldCheck size={18} />
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="text-sm font-bold text-slate-900">Platform administration</h1>
            <p className="text-xs text-slate-500">All registered shops</p>
          </div>
          {member && (
            <Link to="/pos">
              <Button variant="ghost" size="sm" icon={<ArrowLeft size={15} />}>
                My shop
              </Button>
            </Link>
          )}
          <Button variant="ghost" size="sm" icon={<LogOut size={15} />} onClick={() => void signOut()}>
            Sign out
          </Button>
        </div>
      </header>

      <main className="mx-auto max-w-7xl p-3 sm:p-4 lg:p-6">
        <div className="mb-4 grid grid-cols-2 gap-2.5 lg:grid-cols-6">
          <StatCard label="Shops" value={stats.total} icon={<Store size={16} />} />
          <StatCard label="Active" value={stats.active} tone="green" />
          <StatCard label="On trial" value={stats.trial} tone="amber" />
          <StatCard label="Suspended" value={stats.suspended} tone={stats.suspended ? 'red' : 'slate'} />
          <StatCard label="Invoices" value={stats.invoices.toLocaleString('en-IN')} />
          <StatCard label="Platform GMV" value={money(stats.gmv)} tone="indigo" />
        </div>

        <div className="card mb-3 grid gap-2.5 p-3 sm:grid-cols-2 lg:grid-cols-4">
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Shop, owner, email, phone or GSTIN…"
            prefix={<Search size={15} />}
            className="lg:col-span-2"
          />
          <Select
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            options={[
              { value: 'trial', label: 'Trial' },
              { value: 'active', label: 'Active' },
              { value: 'suspended', label: 'Suspended' },
            ]}
            placeholder="All statuses"
          />
          <Select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            options={Object.entries(CATEGORY_LABELS).map(([value, label]) => ({ value, label }))}
            placeholder="All categories"
          />
        </div>

        <div className="mb-3 flex items-center justify-between">
          <p className="text-sm text-slate-500">
            {filtered.length} of {shops.length} shops
          </p>
          <Button variant="outline" size="sm" icon={<Download size={14} />} onClick={exportCsv}>
            Export CSV
          </Button>
        </div>

        <div className="card overflow-hidden">
          {filtered.length === 0 ? (
            <EmptyState icon={<Store size={24} />} title="No shops match" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[920px] text-sm">
                <thead>
                  <tr className="table-head border-b border-slate-200">
                    <th className="px-4 py-2.5">Shop</th>
                    <th className="px-4 py-2.5">Owner</th>
                    <th className="px-4 py-2.5">Tax</th>
                    <th className="px-4 py-2.5 text-right">Usage</th>
                    <th className="px-4 py-2.5 text-right">Sales</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filtered.map((s) => (
                    <tr key={s.id} className="transition hover:bg-slate-50">
                      <td className="px-4 py-3">
                        <p className="font-semibold text-slate-900">{s.name}</p>
                        <p className="text-xs text-slate-500">
                          {CATEGORY_LABELS[s.category] ?? s.category} · {stateName(s.state_code)}
                        </p>
                        <p className="text-xs text-slate-400">Joined {dateOnly(s.created_at)}</p>
                      </td>
                      <td className="px-4 py-3">
                        <p className="text-slate-800">{s.owner_name || '—'}</p>
                        <p className="text-xs text-slate-500">{s.owner_email}</p>
                        {s.phone && <p className="text-xs text-slate-400">{s.phone}</p>}
                      </td>
                      <td className="px-4 py-3">
                        <Badge tone={s.gst_mode === 'regular_gst' ? 'indigo' : 'slate'}>
                          {s.gst_mode === 'regular_gst'
                            ? 'GST'
                            : s.gst_mode === 'composition'
                              ? 'Composition'
                              : 'Non-GST'}
                        </Badge>
                        {s.gstin && (
                          <p className="mt-0.5 font-mono text-[10px] text-slate-500">{s.gstin}</p>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right tnum">
                        <p className="text-slate-900">{Number(s.invoice_count).toLocaleString('en-IN')} bills</p>
                        <p className="text-xs text-slate-500">{s.staff_count} staff</p>
                      </td>
                      <td className="px-4 py-3 text-right font-semibold tnum text-slate-900">
                        {money(Number(s.gross_sales))}
                      </td>
                      <td className="px-4 py-3">
                        <Badge
                          tone={
                            s.subscription_status === 'active'
                              ? 'green'
                              : s.subscription_status === 'trial'
                                ? 'amber'
                                : 'red'
                          }
                        >
                          {s.subscription_status}
                        </Badge>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex justify-end gap-1">
                          {(['trial', 'active', 'suspended'] as SubscriptionStatus[]).map((next) => {
                            const Icon =
                              next === 'active' ? CirclePlay : next === 'trial' ? Hourglass : CirclePause
                            const current = s.subscription_status === next
                            return (
                              <button
                                key={next}
                                disabled={current}
                                onClick={() => setPending({ shop: s, next })}
                                title={`Set ${next}`}
                                className={clsx(
                                  'rounded-lg p-2 transition',
                                  current
                                    ? 'cursor-default text-slate-300'
                                    : next === 'suspended'
                                      ? 'text-slate-400 hover:bg-rose-50 hover:text-rose-600'
                                      : 'text-slate-400 hover:bg-emerald-50 hover:text-emerald-600',
                                )}
                              >
                                <Icon size={16} />
                              </button>
                            )
                          })}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </main>

      <ConfirmDialog
        open={Boolean(pending)}
        title={`Set ${pending?.shop.name} to ${pending?.next}?`}
        message={
          pending?.next === 'suspended'
            ? 'Billing stops immediately for this shop. Staff can still read their history and settings, but no new invoices can be made.'
            : pending?.next === 'active'
              ? 'The shop gets full access with no trial limit.'
              : 'The shop goes back to trial status.'
        }
        confirmLabel={`Set ${pending?.next}`}
        tone={pending?.next === 'suspended' ? 'danger' : 'primary'}
        busy={busy}
        onConfirm={applyStatus}
        onCancel={() => setPending(null)}
      />
    </div>
  )
}
