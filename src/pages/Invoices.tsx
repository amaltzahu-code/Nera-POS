import { useCallback, useEffect, useMemo, useState } from 'react'
import clsx from 'clsx'
import {
  Search, Printer, Ban, ReceiptIndianRupee, Download, MessageCircle, Eye, CloudOff,
} from 'lucide-react'
import { useAuth } from '@/context/AuthContext'
import { useToast } from '@/context/ToastContext'
import { db } from '@/db/dexie'
import { supabase, withTimeout, friendlyError } from '@/lib/supabase'
import { syncEngine } from '@/services/syncEngine'
import { buildWhatsAppMessage, whatsappLink } from '@/services/checkout'
import { usePrinter } from '@/components/print/Receipt'
import {
  Button, Input, Badge, EmptyState, StatCard, Modal, Select, ConfirmDialog, Tabs, Alert,
} from '@/components/ui'
import { money, dateTime, toInputDate, daysAgo } from '@/utils/format'
import { toCsv, downloadCsv } from '@/utils/csv'
import { ReceiptPreview } from '@/components/print/Receipt'
import type { Invoice, InvoiceItem, PendingInvoice, PrintFormat } from '@/types'

export default function Invoices() {
  const { shop, can } = useAuth()
  const toast = useToast()
  const { print, portal } = usePrinter()

  const [invoices, setInvoices] = useState<Invoice[]>([])
  const [pending, setPending] = useState<PendingInvoice[]>([])
  const [loading, setLoading] = useState(true)
  const [query, setQuery] = useState('')
  const [from, setFrom] = useState(toInputDate(daysAgo(30)))
  const [to, setTo] = useState(toInputDate())
  const [payment, setPayment] = useState('')
  const [tab, setTab] = useState<'synced' | 'pending'>('synced')
  const [viewing, setViewing] = useState<{ invoice: Invoice; items: InvoiceItem[] } | null>(null)
  const [cancelling, setCancelling] = useState<Invoice | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    if (!shop) return
    setLoading(true)
    try {
      const { data, error } = await withTimeout(
        supabase
          .from('invoices')
          .select('*')
          .eq('shop_id', shop.id)
          .gte('billed_at', `${from}T00:00:00`)
          .lte('billed_at', `${to}T23:59:59`)
          .order('billed_at', { ascending: false })
          .limit(500),
        15_000,
        'invoices',
      )
      if (error) throw error
      const rows = (data ?? []) as Invoice[]
      setInvoices(rows)
      await db.invoices.bulkPut(rows)
    } catch {
      // Offline: show whatever is cached for the window.
      const cached = await db.invoices.where('shop_id').equals(shop.id).toArray()
      setInvoices(
        cached
          .filter((i) => i.billed_at >= `${from}T00:00:00` && i.billed_at <= `${to}T23:59:59`)
          .sort((a, b) => b.billed_at.localeCompare(a.billed_at)),
      )
    } finally {
      setLoading(false)
    }
    setPending(await syncEngine.listPending())
  }, [shop, from, to])

  useEffect(() => {
    void load()
  }, [load])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return invoices.filter((i) => {
      if (payment && i.payment_mode !== payment) return false
      if (!q) return true
      return (
        i.invoice_number.toLowerCase().includes(q) ||
        (i.customer_name ?? '').toLowerCase().includes(q) ||
        (i.customer_phone ?? '').includes(q) ||
        (i.cashier_name ?? '').toLowerCase().includes(q)
      )
    })
  }, [invoices, query, payment])

  const stats = useMemo(() => {
    const live = filtered.filter((i) => i.status === 'completed')
    return {
      count: live.length,
      sales: live.reduce((a, i) => a + i.grand_total, 0),
      collected: live.reduce((a, i) => a + i.paid_amount, 0),
      credit: live.reduce((a, i) => a + i.credit_amount, 0),
      cancelled: filtered.length - live.length,
    }
  }, [filtered])

  const openInvoice = async (invoice: Invoice) => {
    let items: InvoiceItem[] = []
    try {
      const { data } = await withTimeout(
        supabase.from('invoice_items').select('*').eq('invoice_id', invoice.id).order('line_no'),
        10_000,
        'items',
      )
      items = (data ?? []) as InvoiceItem[]
    } catch {
      items = (await db.invoiceItems.where('invoice_id').equals(invoice.id).toArray()) as InvoiceItem[]
    }
    if (items.length === 0) {
      items = (await db.invoiceItems
        .where('invoice_id')
        .equals(invoice.offline_temp_id)
        .toArray()) as InvoiceItem[]
    }
    setViewing({ invoice, items })
  }

  const cancelInvoice = async () => {
    if (!cancelling) return
    setBusy(true)
    try {
      const { error } = await supabase.rpc('cancel_invoice', {
        p_invoice_id: cancelling.id,
        p_reason: 'Cancelled from invoice history',
      })
      if (error) throw error
      toast.success(`${cancelling.invoice_number} cancelled and stock restored`)
      setCancelling(null)
      await load()
    } catch (e) {
      toast.error(friendlyError(e))
    } finally {
      setBusy(false)
    }
  }

  const exportCsv = () => {
    downloadCsv(
      `${shop?.name ?? 'shop'}-invoices-${from}-to-${to}`,
      toCsv(
        filtered.map((i) => ({
          invoice_number: i.invoice_number,
          date: i.billed_at,
          customer: i.customer_name ?? 'Walk-in',
          phone: i.customer_phone ?? '',
          gstin: i.customer_gstin ?? '',
          cashier: i.cashier_name ?? '',
          supply_type: i.supply_type,
          taxable: i.subtotal,
          discount: i.discount_amount,
          cgst: i.cgst_amount,
          sgst: i.sgst_amount,
          igst: i.igst_amount,
          round_off: i.round_off,
          grand_total: i.grand_total,
          paid: i.paid_amount,
          credit: i.credit_amount,
          payment_mode: i.payment_mode,
          status: i.status,
        })),
      ),
    )
    toast.success(`${filtered.length} invoices exported`)
  }

  if (!shop) return null

  return (
    <div className="p-3 sm:p-4 lg:p-6">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-bold text-slate-900">Invoices</h1>
          <p className="text-sm text-slate-500">Reprint, share or cancel past bills</p>
        </div>
        <Button variant="outline" size="sm" icon={<Download size={15} />} onClick={exportCsv}>
          <span className="hidden sm:inline">Export CSV</span>
        </Button>
      </div>

      <div className="mb-4 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <StatCard label="Bills" value={stats.count} icon={<ReceiptIndianRupee size={16} />} sub={stats.cancelled > 0 ? `${stats.cancelled} cancelled` : undefined} />
        <StatCard label="Sales" value={money(stats.sales)} tone="indigo" />
        <StatCard label="Collected" value={money(stats.collected)} tone="green" />
        <StatCard label="On credit" value={money(stats.credit)} tone={stats.credit > 0 ? 'red' : 'slate'} />
      </div>

      {pending.length > 0 && (
        <Tabs
          className="mb-3"
          value={tab}
          onChange={setTab}
          tabs={[
            { value: 'synced', label: 'History' },
            {
              value: 'pending',
              label: 'Waiting to sync',
              badge: <Badge tone="amber">{pending.length}</Badge>,
            },
          ]}
        />
      )}

      {tab === 'pending' ? (
        <PendingList
          pending={pending}
          onChanged={() => void load()}
        />
      ) : (
        <>
          <div className="card mb-3 grid gap-2.5 p-3 sm:grid-cols-2 lg:grid-cols-4">
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Bill no, customer, cashier…"
              prefix={<Search size={15} />}
              className="lg:col-span-2"
            />
            <Input type="date" label="From" value={from} onChange={(e) => setFrom(e.target.value)} />
            <Input type="date" label="To" value={to} onChange={(e) => setTo(e.target.value)} />
            <Select
              value={payment}
              onChange={(e) => setPayment(e.target.value)}
              options={[
                { value: 'cash', label: 'Cash' },
                { value: 'upi', label: 'UPI' },
                { value: 'card', label: 'Card' },
                { value: 'credit', label: 'Credit' },
                { value: 'split', label: 'Split' },
              ]}
              placeholder="All payment modes"
              className="sm:col-span-2 lg:col-span-1"
            />
          </div>

          <div className="card overflow-hidden">
            {loading ? (
              <div className="space-y-px p-3">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div key={i} className="skeleton h-14" />
                ))}
              </div>
            ) : filtered.length === 0 ? (
              <EmptyState
                icon={<ReceiptIndianRupee size={24} />}
                title="No invoices in this range"
                description="Try widening the dates."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] text-sm">
                  <thead>
                    <tr className="table-head border-b border-slate-200">
                      <th className="px-3 py-2.5">Bill</th>
                      <th className="px-3 py-2.5">Customer</th>
                      <th className="px-3 py-2.5">Payment</th>
                      <th className="px-3 py-2.5 text-right">Total</th>
                      <th className="px-3 py-2.5 text-right">Credit</th>
                      <th className="w-28 px-3 py-2.5" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filtered.map((inv) => (
                      <tr
                        key={inv.id}
                        className={clsx(
                          'transition hover:bg-slate-50',
                          inv.status === 'cancelled' && 'opacity-60',
                        )}
                      >
                        <td className="px-3 py-2.5">
                          <p className="flex items-center gap-1.5 font-semibold text-slate-900">
                            {inv.invoice_number}
                            {inv.status === 'cancelled' && <Badge tone="red">Cancelled</Badge>}
                          </p>
                          <p className="text-xs text-slate-500">{dateTime(inv.billed_at)}</p>
                        </td>
                        <td className="px-3 py-2.5">
                          <p className="text-slate-800">{inv.customer_name ?? 'Walk-in'}</p>
                          <p className="text-xs text-slate-500">
                            {inv.cashier_name ? `by ${inv.cashier_name}` : ''}
                          </p>
                        </td>
                        <td className="px-3 py-2.5">
                          <Badge tone={inv.payment_mode === 'credit' ? 'red' : 'slate'}>
                            {inv.payment_mode}
                          </Badge>
                          {inv.supply_type === 'inter_state' && (
                            <Badge tone="blue" className="ml-1">
                              IGST
                            </Badge>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right font-bold tnum text-slate-900">
                          {money(inv.grand_total)}
                        </td>
                        <td className="px-3 py-2.5 text-right tnum">
                          {inv.credit_amount > 0 ? (
                            <span className="font-semibold text-rose-600">
                              {money(inv.credit_amount)}
                            </span>
                          ) : (
                            <span className="text-slate-300">—</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="flex justify-end gap-0.5">
                            <button
                              onClick={() => void openInvoice(inv)}
                              title="View"
                              className="rounded-lg p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                            >
                              <Eye size={15} />
                            </button>
                            {can('invoice.cancel') && inv.status === 'completed' && (
                              <button
                                onClick={() => setCancelling(inv)}
                                title="Cancel"
                                className="rounded-lg p-2 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600"
                              >
                                <Ban size={15} />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {/* viewer */}
      {viewing && (
        <InvoiceViewer
          data={viewing}
          onClose={() => setViewing(null)}
          onPrint={(format) =>
            print(
              { shop, invoice: viewing.invoice, items: viewing.items },
              format,
            )
          }
        />
      )}

      <ConfirmDialog
        open={Boolean(cancelling)}
        title={`Cancel ${cancelling?.invoice_number}?`}
        message={
          <>
            Stock goes back on the shelf and any credit on this bill is reversed in the khata. The
            invoice stays in your records marked as cancelled — GST law does not allow deleting a
            number that has been issued.
          </>
        }
        confirmLabel="Cancel invoice"
        busy={busy}
        onConfirm={cancelInvoice}
        onCancel={() => setCancelling(null)}
      />

      {portal}
    </div>
  )
}

/* ------------------------------------------------------------ viewer */

function InvoiceViewer({
  data,
  onClose,
  onPrint,
}: {
  data: { invoice: Invoice; items: InvoiceItem[] }
  onClose: () => void
  onPrint: (format: PrintFormat) => void
}) {
  const { shop } = useAuth()
  const [format, setFormat] = useState<PrintFormat>(shop?.print_format ?? '80mm')
  if (!shop) return null

  const share = () => {
    const message = buildWhatsAppMessage(shop, data.invoice, data.items)
    window.open(whatsappLink(data.invoice.customer_phone, message), '_blank', 'noopener')
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={data.invoice.invoice_number}
      subtitle={`${dateTime(data.invoice.billed_at)} · ${data.invoice.customer_name ?? 'Walk-in'}`}
      size="lg"
      footer={
        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={format}
            onChange={(e) => setFormat(e.target.value as PrintFormat)}
            options={[
              { value: '58mm', label: '58 mm thermal' },
              { value: '80mm', label: '80 mm thermal' },
              { value: 'a4', label: 'A4 tax invoice' },
            ]}
            className="w-44"
          />
          <div className="flex-1" />
          <Button variant="outline" icon={<MessageCircle size={16} />} onClick={share}>
            WhatsApp
          </Button>
          <Button icon={<Printer size={16} />} onClick={() => onPrint(format)}>
            Print
          </Button>
        </div>
      }
    >
      <ReceiptPreview
        data={{ shop, invoice: data.invoice, items: data.items }}
        format={format}
        className="max-h-[56vh] rounded-xl"
      />
    </Modal>
  )
}

/* ------------------------------------------------------------ pending */

function PendingList({
  pending,
  onChanged,
}: {
  pending: PendingInvoice[]
  onChanged: () => void
}) {
  const toast = useToast()
  const [busy, setBusy] = useState(false)

  const retry = async () => {
    setBusy(true)
    try {
      const status = await syncEngine.flush(true)
      toast.success(
        status.pending === 0 ? 'Everything synced' : `${status.pending} still waiting`,
      )
      onChanged()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="card overflow-hidden">
      <div className="flex items-center gap-3 border-b border-slate-200 px-4 py-3">
        <CloudOff size={18} className="text-amber-500" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold text-slate-900">Bills waiting to upload</p>
          <p className="text-xs text-slate-500">
            These are saved on this device and have already been given to the customer.
          </p>
        </div>
        <Button size="sm" onClick={retry} loading={busy}>
          Sync now
        </Button>
      </div>

      {pending.length === 0 ? (
        <EmptyState title="Nothing waiting" description="Every bill has reached the server." />
      ) : (
        <ul className="divide-y divide-slate-100">
          {pending.map((p) => (
            <li key={p.offline_temp_id} className="px-4 py-3">
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <p className="font-mono text-xs text-slate-500">{p.offline_temp_id}</p>
                  <p className="text-sm font-semibold text-slate-900">
                    {money(p.payload.invoice.grand_total)} ·{' '}
                    {p.payload.invoice.customer_name ?? 'Walk-in'}
                  </p>
                  <p className="text-xs text-slate-500">{dateTime(p.created_at)}</p>
                  {p.last_error && (
                    <Alert tone="warning" className="mt-2">
                      {p.last_error}
                      {p.attempts > 0 && ` (${p.attempts} attempt${p.attempts === 1 ? '' : 's'})`}
                    </Alert>
                  )}
                </div>
                <Badge tone="amber">{p.payload.items.length} items</Badge>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
