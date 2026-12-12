import { useCallback, useEffect, useMemo, useState } from 'react'
import { Download, FileSpreadsheet, TrendingUp, Percent, Calendar } from 'lucide-react'
import { useAuth } from '@/context/AuthContext'
import { useToast } from '@/context/ToastContext'
import { supabase, withTimeout, friendlyError } from '@/lib/supabase'
import { Button, Input, Badge, EmptyState, StatCard, Alert, Tabs, FullPageLoader } from '@/components/ui'
import { money, toInputDate, daysAgo, dateOnly } from '@/utils/format'
import { toCsv, downloadCsv } from '@/utils/csv'
import { r2 } from '@/utils/gstCalculator'
import type { Invoice, InvoiceItem } from '@/types'

interface GstRow {
  gst_rate: number
  hsn_code: string
  taxable_value: number
  cgst: number
  sgst: number
  igst: number
  total: number
  invoice_count: number
}

type Tab = 'gst' | 'sales' | 'items'

export default function Reports() {
  const { shop, can } = useAuth()
  const toast = useToast()

  const [tab, setTab] = useState<Tab>('gst')
  const [from, setFrom] = useState(toInputDate(daysAgo(30)))
  const [to, setTo] = useState(toInputDate())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [gstRows, setGstRows] = useState<GstRow[]>([])
  const [invoices, setInvoices] = useState<Invoice[]>([])
  const [items, setItems] = useState<InvoiceItem[]>([])

  const load = useCallback(async () => {
    if (!shop) return
    setLoading(true)
    setError(null)
    try {
      const [{ data: gstData, error: gstErr }, { data: invData }, { data: itemData }] =
        await Promise.all([
          withTimeout(
            supabase.rpc('gst_summary', { p_shop_id: shop.id, p_from: from, p_to: to }),
            20_000,
            'gst summary',
          ),
          withTimeout(
            supabase
              .from('invoices')
              .select('*')
              .eq('shop_id', shop.id)
              .eq('status', 'completed')
              .gte('billed_at', `${from}T00:00:00`)
              .lte('billed_at', `${to}T23:59:59`)
              .order('billed_at'),
            20_000,
            'invoices',
          ),
          withTimeout(
            supabase
              .from('invoice_items')
              .select('*, invoices!inner(billed_at,status)')
              .eq('shop_id', shop.id)
              .gte('invoices.billed_at', `${from}T00:00:00`)
              .lte('invoices.billed_at', `${to}T23:59:59`)
              .eq('invoices.status', 'completed')
              .limit(5000),
            25_000,
            'items',
          ),
        ])

      if (gstErr) throw gstErr
      setGstRows((gstData ?? []) as GstRow[])
      setInvoices((invData ?? []) as Invoice[])
      setItems((itemData ?? []) as InvoiceItem[])
    } catch (e) {
      setError(friendlyError(e))
    } finally {
      setLoading(false)
    }
  }, [shop, from, to])

  useEffect(() => {
    void load()
  }, [load])

  /* ---------------------------------------------------------- aggregates */

  const gstTotals = useMemo(() => {
    const t = { taxable: 0, cgst: 0, sgst: 0, igst: 0, total: 0 }
    for (const r of gstRows) {
      t.taxable = r2(t.taxable + Number(r.taxable_value))
      t.cgst = r2(t.cgst + Number(r.cgst))
      t.sgst = r2(t.sgst + Number(r.sgst))
      t.igst = r2(t.igst + Number(r.igst))
      t.total = r2(t.total + Number(r.total))
    }
    return t
  }, [gstRows])

  /** Rate-wise rollup, the shape a GSTR-1 summary wants. */
  const bySlab = useMemo(() => {
    const map = new Map<number, { taxable: number; cgst: number; sgst: number; igst: number }>()
    for (const r of gstRows) {
      const rate = Number(r.gst_rate)
      const row = map.get(rate) ?? { taxable: 0, cgst: 0, sgst: 0, igst: 0 }
      row.taxable = r2(row.taxable + Number(r.taxable_value))
      row.cgst = r2(row.cgst + Number(r.cgst))
      row.sgst = r2(row.sgst + Number(r.sgst))
      row.igst = r2(row.igst + Number(r.igst))
      map.set(rate, row)
    }
    return [...map.entries()].sort((a, b) => a[0] - b[0])
  }, [gstRows])

  const salesStats = useMemo(() => {
    const gross = invoices.reduce((a, i) => a + i.grand_total, 0)
    const collected = invoices.reduce((a, i) => a + i.paid_amount, 0)
    const credit = invoices.reduce((a, i) => a + i.credit_amount, 0)
    const discount = invoices.reduce((a, i) => a + i.discount_amount, 0)

    const byMode = new Map<string, number>()
    for (const i of invoices) byMode.set(i.payment_mode, (byMode.get(i.payment_mode) ?? 0) + i.grand_total)

    const byDay = new Map<string, { sales: number; bills: number }>()
    for (const i of invoices) {
      const day = i.billed_at.slice(0, 10)
      const row = byDay.get(day) ?? { sales: 0, bills: 0 }
      row.sales += i.grand_total
      row.bills += 1
      byDay.set(day, row)
    }

    const cost = items.reduce((a, it) => a + Number(it.cost_price) * Number(it.qty), 0)
    const taxable = invoices.reduce((a, i) => a + i.subtotal, 0)

    return {
      gross,
      collected,
      credit,
      discount,
      bills: invoices.length,
      average: invoices.length ? gross / invoices.length : 0,
      byMode: [...byMode.entries()].sort((a, b) => b[1] - a[1]),
      byDay: [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0])),
      grossProfit: r2(taxable - cost),
      cost: r2(cost),
    }
  }, [invoices, items])

  const topItems = useMemo(() => {
    const map = new Map<string, { name: string; qty: number; revenue: number; profit: number }>()
    for (const it of items) {
      const key = `${it.product_name}|${it.variant_label ?? ''}`
      const row = map.get(key) ?? {
        name: it.variant_label && it.variant_label !== 'Default'
          ? `${it.product_name} · ${it.variant_label}`
          : it.product_name,
        qty: 0,
        revenue: 0,
        profit: 0,
      }
      row.qty += Number(it.qty)
      row.revenue += Number(it.total)
      row.profit += Number(it.taxable_value) - Number(it.cost_price) * Number(it.qty)
      map.set(key, row)
    }
    return [...map.values()].sort((a, b) => b.revenue - a.revenue).slice(0, 50)
  }, [items])

  /* ------------------------------------------------------------- exports */

  const exportGst = () => {
    downloadCsv(
      `GSTR1-HSN-${shop?.gstin ?? shop?.name}-${from}-to-${to}`,
      toCsv(
        gstRows.map((r) => ({
          hsn_code: r.hsn_code,
          gst_rate: r.gst_rate,
          taxable_value: r.taxable_value,
          cgst: r.cgst,
          sgst: r.sgst,
          igst: r.igst,
          total_value: r.total,
          invoices: r.invoice_count,
        })),
      ),
    )
    toast.success('HSN summary exported')
  }

  const exportSales = () => {
    downloadCsv(
      `sales-daywise-${from}-to-${to}`,
      toCsv(salesStats.byDay.map(([day, r]) => ({ date: day, bills: r.bills, sales: r2(r.sales) }))),
    )
  }

  const exportItems = () => {
    downloadCsv(
      `item-sales-${from}-to-${to}`,
      toCsv(
        topItems.map((t) => ({
          item: t.name,
          qty_sold: r2(t.qty),
          revenue: r2(t.revenue),
          ...(can('margins.view') ? { gross_profit: r2(t.profit) } : {}),
        })),
      ),
    )
  }

  const setRange = (days: number) => {
    setFrom(toInputDate(daysAgo(days)))
    setTo(toInputDate())
  }

  const setThisMonth = () => {
    const now = new Date()
    setFrom(toInputDate(new Date(now.getFullYear(), now.getMonth(), 1)))
    setTo(toInputDate())
  }

  if (!shop) return null
  const isGst = shop.gst_mode === 'regular_gst'

  return (
    <div className="p-3 sm:p-4 lg:p-6">
      <div className="mb-4">
        <h1 className="text-xl font-bold text-slate-900">Reports</h1>
        <p className="text-sm text-slate-500">
          {isGst ? 'GST returns, sales and margins' : 'Sales and margins'} ·{' '}
          {dateOnly(from)} to {dateOnly(to)}
        </p>
      </div>

      {/* range */}
      <div className="card mb-4 p-3">
        <div className="flex flex-wrap items-end gap-2">
          <Input type="date" label="From" value={from} onChange={(e) => setFrom(e.target.value)} className="w-40" />
          <Input type="date" label="To" value={to} onChange={(e) => setTo(e.target.value)} className="w-40" />
          <div className="flex flex-wrap gap-1.5 pb-0.5">
            {[
              { label: 'Today', days: 0 },
              { label: '7 days', days: 7 },
              { label: '30 days', days: 30 },
              { label: '90 days', days: 90 },
            ].map((r) => (
              <button
                key={r.label}
                onClick={() => setRange(r.days)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-600 transition hover:border-brand-400 hover:bg-brand-50"
              >
                {r.label}
              </button>
            ))}
            <button
              onClick={setThisMonth}
              className="flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-600 transition hover:border-brand-400 hover:bg-brand-50"
            >
              <Calendar size={12} /> This month
            </button>
          </div>
        </div>
      </div>

      <Tabs
        className="mb-4"
        value={tab}
        onChange={setTab}
        tabs={[
          ...(isGst ? [{ value: 'gst' as Tab, label: 'GST summary' }] : []),
          { value: 'sales', label: 'Sales' },
          { value: 'items', label: 'Items' },
        ]}
      />

      {error && (
        <Alert tone="error" className="mb-4" title="Could not load reports">
          {error}
        </Alert>
      )}

      {loading ? (
        <FullPageLoader message="Crunching the numbers…" />
      ) : tab === 'gst' && isGst ? (
        <>
          <div className="mb-4 grid grid-cols-2 gap-2.5 lg:grid-cols-5">
            <StatCard label="Taxable value" value={money(gstTotals.taxable)} />
            <StatCard label="CGST" value={money(gstTotals.cgst)} tone="indigo" />
            <StatCard label="SGST" value={money(gstTotals.sgst)} tone="indigo" />
            <StatCard label="IGST" value={money(gstTotals.igst)} tone="indigo" />
            <StatCard
              label="Total GST"
              value={money(r2(gstTotals.cgst + gstTotals.sgst + gstTotals.igst))}
              tone="green"
            />
          </div>

          {/* slab rollup */}
          <div className="card mb-4 overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <Percent size={15} /> Rate-wise summary
              </h2>
            </div>
            {bySlab.length === 0 ? (
              <EmptyState title="No taxable sales in this period" />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[560px] text-sm">
                  <thead>
                    <tr className="table-head border-b border-slate-200">
                      <th className="px-4 py-2.5">Slab</th>
                      <th className="px-4 py-2.5 text-right">Taxable value</th>
                      <th className="px-4 py-2.5 text-right">CGST</th>
                      <th className="px-4 py-2.5 text-right">SGST</th>
                      <th className="px-4 py-2.5 text-right">IGST</th>
                      <th className="px-4 py-2.5 text-right">Total tax</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tnum">
                    {bySlab.map(([rate, r]) => (
                      <tr key={rate} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5">
                          <Badge tone="slate">{rate}%</Badge>
                        </td>
                        <td className="px-4 py-2.5 text-right">{money(r.taxable)}</td>
                        <td className="px-4 py-2.5 text-right">{money(r.cgst)}</td>
                        <td className="px-4 py-2.5 text-right">{money(r.sgst)}</td>
                        <td className="px-4 py-2.5 text-right">{money(r.igst)}</td>
                        <td className="px-4 py-2.5 text-right font-bold">
                          {money(r2(r.cgst + r.sgst + r.igst))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-slate-300 bg-slate-50 font-bold tnum">
                      <td className="px-4 py-2.5">Total</td>
                      <td className="px-4 py-2.5 text-right">{money(gstTotals.taxable)}</td>
                      <td className="px-4 py-2.5 text-right">{money(gstTotals.cgst)}</td>
                      <td className="px-4 py-2.5 text-right">{money(gstTotals.sgst)}</td>
                      <td className="px-4 py-2.5 text-right">{money(gstTotals.igst)}</td>
                      <td className="px-4 py-2.5 text-right">
                        {money(r2(gstTotals.cgst + gstTotals.sgst + gstTotals.igst))}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>

          {/* HSN detail */}
          <div className="card overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <FileSpreadsheet size={15} /> HSN-wise summary (GSTR-1 Table 12)
              </h2>
              <Button size="sm" variant="outline" icon={<Download size={14} />} onClick={exportGst}>
                CSV
              </Button>
            </div>
            {gstRows.length === 0 ? (
              <EmptyState title="Nothing to report yet" />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-sm">
                  <thead>
                    <tr className="table-head border-b border-slate-200">
                      <th className="px-4 py-2.5">HSN</th>
                      <th className="px-4 py-2.5">Rate</th>
                      <th className="px-4 py-2.5 text-right">Taxable</th>
                      <th className="px-4 py-2.5 text-right">CGST</th>
                      <th className="px-4 py-2.5 text-right">SGST</th>
                      <th className="px-4 py-2.5 text-right">IGST</th>
                      <th className="px-4 py-2.5 text-right">Bills</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tnum">
                    {gstRows.map((r, i) => (
                      <tr key={`${r.hsn_code}-${r.gst_rate}-${i}`} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5 font-mono text-xs">{r.hsn_code}</td>
                        <td className="px-4 py-2.5">{r.gst_rate}%</td>
                        <td className="px-4 py-2.5 text-right">{money(Number(r.taxable_value))}</td>
                        <td className="px-4 py-2.5 text-right">{money(Number(r.cgst))}</td>
                        <td className="px-4 py-2.5 text-right">{money(Number(r.sgst))}</td>
                        <td className="px-4 py-2.5 text-right">{money(Number(r.igst))}</td>
                        <td className="px-4 py-2.5 text-right text-slate-500">{r.invoice_count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="border-t border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-500">
              Figures come from completed invoices only. Cancelled bills are excluded, as GST
              requires.
            </p>
          </div>
        </>
      ) : tab === 'sales' ? (
        <>
          <div className="mb-4 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
            <StatCard label="Gross sales" value={money(salesStats.gross)} tone="indigo" sub={`${salesStats.bills} bills`} />
            <StatCard label="Collected" value={money(salesStats.collected)} tone="green" />
            <StatCard label="On credit" value={money(salesStats.credit)} tone={salesStats.credit > 0 ? 'red' : 'slate'} />
            <StatCard label="Average bill" value={money(salesStats.average)} icon={<TrendingUp size={16} />} />
          </div>

          {can('margins.view') && (
            <div className="mb-4 grid grid-cols-2 gap-2.5 lg:grid-cols-3">
              <StatCard label="Cost of goods" value={money(salesStats.cost)} />
              <StatCard label="Gross profit" value={money(salesStats.grossProfit)} tone="green" />
              <StatCard label="Discounts given" value={money(salesStats.discount)} tone="amber" />
            </div>
          )}

          <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
            <div className="card overflow-hidden">
              <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
                <h2 className="text-sm font-bold text-slate-900">Day by day</h2>
                <Button size="sm" variant="outline" icon={<Download size={14} />} onClick={exportSales}>
                  CSV
                </Button>
              </div>
              {salesStats.byDay.length === 0 ? (
                <EmptyState title="No sales in this period" />
              ) : (
                <DayChart data={salesStats.byDay} />
              )}
            </div>

            <div className="card overflow-hidden">
              <h2 className="border-b border-slate-200 px-4 py-3 text-sm font-bold text-slate-900">
                Payment modes
              </h2>
              {salesStats.byMode.length === 0 ? (
                <EmptyState title="—" />
              ) : (
                <ul className="divide-y divide-slate-100">
                  {salesStats.byMode.map(([mode, value]) => (
                    <li key={mode} className="flex items-center justify-between px-4 py-3">
                      <span className="text-sm capitalize text-slate-700">{mode}</span>
                      <div className="text-right">
                        <p className="font-bold tnum text-slate-900">{money(value)}</p>
                        <p className="text-xs text-slate-400">
                          {salesStats.gross > 0 ? ((value / salesStats.gross) * 100).toFixed(0) : 0}%
                        </p>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </>
      ) : (
        <div className="card overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
            <h2 className="text-sm font-bold text-slate-900">Best sellers</h2>
            <Button size="sm" variant="outline" icon={<Download size={14} />} onClick={exportItems}>
              CSV
            </Button>
          </div>
          {topItems.length === 0 ? (
            <EmptyState title="No items sold in this period" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[520px] text-sm">
                <thead>
                  <tr className="table-head border-b border-slate-200">
                    <th className="px-4 py-2.5">#</th>
                    <th className="px-4 py-2.5">Item</th>
                    <th className="px-4 py-2.5 text-right">Qty sold</th>
                    <th className="px-4 py-2.5 text-right">Revenue</th>
                    {can('margins.view') && <th className="px-4 py-2.5 text-right">Gross profit</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tnum">
                  {topItems.map((t, i) => (
                    <tr key={t.name} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 text-slate-400">{i + 1}</td>
                      <td className="px-4 py-2.5 font-medium text-slate-900">{t.name}</td>
                      <td className="px-4 py-2.5 text-right">{r2(t.qty)}</td>
                      <td className="px-4 py-2.5 text-right font-semibold">{money(t.revenue)}</td>
                      {can('margins.view') && (
                        <td className="px-4 py-2.5 text-right text-emerald-600">
                          {money(t.profit)}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/** Plain bars — readable at a glance, no charting dependency to ship. */
function DayChart({ data }: { data: Array<[string, { sales: number; bills: number }]> }) {
  const max = Math.max(...data.map(([, r]) => r.sales), 1)
  return (
    <div className="max-h-[420px] overflow-y-auto p-4">
      <ul className="space-y-2">
        {data.map(([day, r]) => (
          <li key={day}>
            <div className="mb-1 flex items-center justify-between text-xs">
              <span className="font-medium text-slate-600">{dateOnly(day)}</span>
              <span className="tnum text-slate-500">
                {r.bills} bill{r.bills === 1 ? '' : 's'} ·{' '}
                <strong className="text-slate-900">{money(r.sales)}</strong>
              </span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-slate-100">
              <div
                className="h-full rounded-full bg-brand-500"
                style={{ width: `${Math.max(2, (r.sales / max) * 100)}%` }}
              />
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}
