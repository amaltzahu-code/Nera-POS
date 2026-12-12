import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import clsx from 'clsx'
import {
  TrendingUp, ReceiptIndianRupee, AlertTriangle, Users, ArrowRight, Wallet, PackageX,
} from 'lucide-react'
import { useAuth } from '@/context/AuthContext'
import { db } from '@/db/dexie'
import { supabase, withTimeout } from '@/lib/supabase'
import { lowStockItems } from '@/services/catalog'
import { Button, Badge, EmptyState, StatCard, FullPageLoader } from '@/components/ui'
import { money, qty as fmtQty, timeOnly, toInputDate, daysAgo } from '@/utils/format'
import { r2 } from '@/utils/gstCalculator'
import type { CatalogItem, Customer, Invoice } from '@/types'

/** Today at a glance, plus the two lists an owner actually acts on. */
export default function Dashboard() {
  const { shop, member, can } = useAuth()

  const [today, setToday] = useState<Invoice[]>([])
  const [week, setWeek] = useState<Invoice[]>([])
  const [low, setLow] = useState<CatalogItem[]>([])
  const [debtors, setDebtors] = useState<Customer[]>([])
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    if (!shop) return
    setLoading(true)
    const since = `${toInputDate(daysAgo(6))}T00:00:00`
    const todayStart = `${toInputDate()}T00:00:00`

    try {
      const { data } = await withTimeout(
        supabase
          .from('invoices')
          .select('*')
          .eq('shop_id', shop.id)
          .eq('status', 'completed')
          .gte('billed_at', since)
          .order('billed_at', { ascending: false }),
        15_000,
        'dashboard invoices',
      )
      const rows = (data ?? []) as Invoice[]
      setWeek(rows)
      setToday(rows.filter((i) => i.billed_at >= todayStart))
      await db.invoices.bulkPut(rows)
    } catch {
      const cached = await db.invoices.where('shop_id').equals(shop.id).toArray()
      const rows = cached.filter((i) => i.billed_at >= since && i.status === 'completed')
      setWeek(rows)
      setToday(rows.filter((i) => i.billed_at >= todayStart))
    }

    setLow((await lowStockItems(shop.id)).slice(0, 8))

    const customers = await db.customers.where('shop_id').equals(shop.id).toArray()
    setDebtors(
      customers
        .filter((c) => c.is_active && c.current_balance > 0)
        .sort((a, b) => b.current_balance - a.current_balance)
        .slice(0, 8),
    )

    setLoading(false)
  }, [shop])

  useEffect(() => {
    void load()
  }, [load])

  const stats = useMemo(() => {
    const sum = (rows: Invoice[], pick: (i: Invoice) => number) =>
      r2(rows.reduce((a, i) => a + pick(i), 0))

    const todaySales = sum(today, (i) => i.grand_total)
    const weekSales = sum(week, (i) => i.grand_total)
    const yesterdayStart = `${toInputDate(daysAgo(1))}T00:00:00`
    const todayStart = `${toInputDate()}T00:00:00`
    const yesterday = week.filter((i) => i.billed_at >= yesterdayStart && i.billed_at < todayStart)
    const yesterdaySales = sum(yesterday, (i) => i.grand_total)
    const change =
      yesterdaySales > 0 ? ((todaySales - yesterdaySales) / yesterdaySales) * 100 : null

    return {
      todaySales,
      todayBills: today.length,
      todayCollected: sum(today, (i) => i.paid_amount),
      todayCredit: sum(today, (i) => i.credit_amount),
      weekSales,
      change,
      receivable: r2(debtors.reduce((a, c) => a + c.current_balance, 0)),
    }
  }, [today, week, debtors])

  if (!shop) return null
  if (loading) return <FullPageLoader message="Loading your day…" />

  const hour = new Date().getHours()
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'

  return (
    <div className="p-3 sm:p-4 lg:p-6">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            {greeting}
            {member?.full_name ? `, ${member.full_name.split(' ')[0]}` : ''}
          </h1>
          <p className="text-sm text-slate-500">
            {new Date().toLocaleDateString('en-IN', {
              weekday: 'long',
              day: 'numeric',
              month: 'long',
            })}
          </p>
        </div>
        <Link to="/pos">
          <Button icon={<ReceiptIndianRupee size={16} />}>New bill</Button>
        </Link>
      </div>

      {/* today */}
      <div className="mb-4 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <StatCard
          label="Today's sales"
          value={money(stats.todaySales)}
          tone="indigo"
          icon={<TrendingUp size={16} />}
          sub={
            stats.change === null ? (
              `${stats.todayBills} bills`
            ) : (
              <span className={stats.change >= 0 ? 'text-emerald-600' : 'text-rose-600'}>
                {stats.change >= 0 ? '▲' : '▼'} {Math.abs(stats.change).toFixed(0)}% vs yesterday
              </span>
            )
          }
        />
        <StatCard label="Collected today" value={money(stats.todayCollected)} tone="green" />
        <StatCard
          label="Given on credit"
          value={money(stats.todayCredit)}
          tone={stats.todayCredit > 0 ? 'amber' : 'slate'}
        />
        <StatCard
          label="Last 7 days"
          value={money(stats.weekSales)}
          sub={`${week.length} bills`}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* recent bills */}
        <section className="card overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
            <h2 className="text-sm font-bold text-slate-900">Today's bills</h2>
            {can('invoice.viewAll') && (
              <Link
                to="/invoices"
                className="flex items-center gap-1 text-xs font-semibold text-brand-600 hover:text-brand-800"
              >
                All invoices <ArrowRight size={12} />
              </Link>
            )}
          </div>
          {today.length === 0 ? (
            <EmptyState
              icon={<ReceiptIndianRupee size={22} />}
              title="No sales yet today"
              description="Bills will appear here as you make them."
              action={
                <Link to="/pos">
                  <Button size="sm">Start billing</Button>
                </Link>
              }
            />
          ) : (
            <ul className="max-h-[360px] divide-y divide-slate-100 overflow-y-auto">
              {today.slice(0, 20).map((inv) => (
                <li key={inv.id} className="flex items-center gap-3 px-4 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-slate-900">
                      {inv.invoice_number}
                    </p>
                    <p className="truncate text-xs text-slate-500">
                      {timeOnly(inv.billed_at)} · {inv.customer_name ?? 'Walk-in'}
                    </p>
                  </div>
                  <Badge tone={inv.payment_mode === 'credit' ? 'red' : 'slate'}>
                    {inv.payment_mode}
                  </Badge>
                  <p className="w-24 text-right font-bold tnum text-slate-900">
                    {money(inv.grand_total)}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>

        <div className="space-y-4">
          {/* low stock */}
          <section className="card overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <AlertTriangle size={15} className="text-amber-500" /> Running low
              </h2>
              <Link
                to="/inventory"
                className="flex items-center gap-1 text-xs font-semibold text-brand-600 hover:text-brand-800"
              >
                Inventory <ArrowRight size={12} />
              </Link>
            </div>
            {low.length === 0 ? (
              <EmptyState icon={<PackageX size={22} />} title="Stock levels look healthy" />
            ) : (
              <ul className="divide-y divide-slate-100">
                {low.map((item) => (
                  <li key={item.id} className="flex items-center gap-3 px-4 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-slate-900">
                        {item.product.name}
                      </p>
                      <p className="truncate text-xs text-slate-500">
                        {item.variant_label !== 'Default' ? item.variant_label : item.sku}
                      </p>
                    </div>
                    <p
                      className={clsx(
                        'text-sm font-bold tnum',
                        item.stock_qty <= 0 ? 'text-rose-600' : 'text-amber-600',
                      )}
                    >
                      {fmtQty(item.stock_qty)} {item.product.unit}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* khata */}
          <section className="card overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <Wallet size={15} className="text-rose-500" /> Khata due
                {stats.receivable > 0 && (
                  <Badge tone="red">{money(stats.receivable)}</Badge>
                )}
              </h2>
              <Link
                to="/customers"
                className="flex items-center gap-1 text-xs font-semibold text-brand-600 hover:text-brand-800"
              >
                All <ArrowRight size={12} />
              </Link>
            </div>
            {debtors.length === 0 ? (
              <EmptyState icon={<Users size={22} />} title="Nobody owes you anything" />
            ) : (
              <ul className="divide-y divide-slate-100">
                {debtors.map((c) => (
                  <li key={c.id}>
                    <Link
                      to={`/customers/${c.id}`}
                      className="flex items-center gap-3 px-4 py-2.5 transition hover:bg-slate-50"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-slate-900">{c.name}</p>
                        <p className="truncate text-xs text-slate-500">{c.phone ?? 'No phone'}</p>
                      </div>
                      <p className="font-bold tnum text-rose-600">{money(c.current_balance)}</p>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  )
}
