import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ShoppingCart, LayoutGrid, Pause, Play, Trash2, Printer, MessageCircle, Percent, X,
} from 'lucide-react'
import { useAuth } from '@/context/AuthContext'
import { useToast } from '@/context/ToastContext'
import { useIsDesktop } from '@/hooks/useMediaQuery'
import { useHotkeys } from '@/hooks/useHotkeys'
import { useBarcodeWedge } from '@/hooks/useBarcodeWedge'
import { db } from '@/db/dexie'
import { loadCatalog, searchCatalog, categoriesOf, findByBarcode } from '@/services/catalog'
import { checkout, buildWhatsAppMessage, whatsappLink } from '@/services/checkout'
import { calcCartTotals, r2, r3 } from '@/utils/gstCalculator'
import { newId } from '@/lib/device'
import { money } from '@/utils/format'
import { CatalogPanel } from '@/components/pos/CatalogPanel'
import { CartPanel, CheckoutBar } from '@/components/pos/CartPanel'
import { PaymentModal, type PaymentResult } from '@/components/pos/PaymentModal'
import { CustomerPicker } from '@/components/pos/CustomerPicker'
import { BarcodeScannerModal } from '@/components/pos/BarcodeScannerModal'
import { SerialPickerModal } from '@/components/pos/SerialPickerModal'
import { usePrinter, type ReceiptData } from '@/components/print/Receipt'
import { Modal, Button, Input, Badge, Alert, Tabs, ConfirmDialog } from '@/components/ui'
import type { CartLine, CatalogItem, Customer, HeldBill, Invoice, InvoiceItem, PrintFormat } from '@/types'

export default function POS() {
  const { shop, member, can, isSuspended } = useAuth()
  const toast = useToast()
  const isDesktop = useIsDesktop()
  const { print, portal } = usePrinter()

  const searchRef = useRef<HTMLInputElement>(null)

  const [catalog, setCatalog] = useState<CatalogItem[]>([])
  const [loading, setLoading] = useState(true)
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<string | null>(null)

  const [lines, setLines] = useState<CartLine[]>([])
  const [customer, setCustomer] = useState<Customer | null>(null)
  const [billDiscount, setBillDiscount] = useState(0)

  const [mobileTab, setMobileTab] = useState<'catalog' | 'cart'>('catalog')
  const [scannerOpen, setScannerOpen] = useState(false)
  const [customerOpen, setCustomerOpen] = useState(false)
  const [paymentOpen, setPaymentOpen] = useState(false)
  const [discountOpen, setDiscountOpen] = useState(false)
  const [clearOpen, setClearOpen] = useState(false)
  const [serialFor, setSerialFor] = useState<CartLine | null>(null)
  const [serialPromptFor, setSerialPromptFor] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const [held, setHeld] = useState<HeldBill[]>([])
  const [heldOpen, setHeldOpen] = useState(false)
  const [lastBill, setLastBill] = useState<{ invoice: Invoice; items: InvoiceItem[] } | null>(null)

  /* ------------------------------------------------------------- catalogue */

  const refreshCatalog = useCallback(async () => {
    if (!shop) return
    setLoading(true)
    try {
      setCatalog(await loadCatalog(shop.id))
    } finally {
      setLoading(false)
    }
  }, [shop])

  useEffect(() => {
    void refreshCatalog()
  }, [refreshCatalog])

  useEffect(() => {
    if (!shop) return
    void db.held
      .where('shop_id')
      .equals(shop.id)
      .toArray()
      .then((rows) => setHeld(rows.sort((a, b) => b.created_at - a.created_at)))
  }, [shop])

  const visible = useMemo(() => {
    const pool = category
      ? catalog.filter((i) => i.product.category_name === category)
      : catalog
    return searchCatalog(pool, query)
  }, [catalog, query, category])

  const categories = useMemo(() => categoriesOf(catalog), [catalog])

  const totals = useMemo(
    () =>
      calcCartTotals(lines, {
        gstMode: shop?.gst_mode ?? 'regular_gst',
        shopStateCode: shop?.state_code,
        customerStateCode: customer?.state_code ?? null,
        billDiscount,
      }),
    [lines, shop, customer, billDiscount],
  )

  /* ------------------------------------------------------------------ cart */

  const addToCart = useCallback(
    (item: CatalogItem, addQty = 1) => {
      setLines((current) => {
        const existing = current.find((l) => l.variant_id === item.id)
        if (existing) {
          return current.map((l) =>
            l.key === existing.key ? { ...l, qty: r3(l.qty + addQty) } : l,
          )
        }
        const line: CartLine = {
          key: newId(),
          variant_id: item.id,
          product_id: item.product_id,
          name: item.product.name,
          variant_label: item.variant_label,
          sku: item.sku,
          barcode: item.barcode,
          hsn_code: item.product.hsn_code,
          unit: item.product.unit,
          gst_rate: item.product.gst_rate,
          tax_inclusive: item.product.tax_inclusive,
          unit_price: item.selling_price,
          mrp: item.mrp,
          cost_price: item.purchase_price,
          qty: addQty,
          discount: 0,
          track_serial: item.product.track_serial,
          serials: [],
          stock_qty: item.stock_qty,
        }
        return [...current, line]
      })

      // A serialised item is useless on a bill without its IMEI, so ask for it
      // as soon as the line exists. The effect below opens the picker once the
      // state has settled -- reaching for the line inside the updater would be
      // a side effect in what has to stay a pure function.
      if (item.product.track_serial) setSerialPromptFor(item.id)
    },
    [],
  )

  useEffect(() => {
    if (!serialPromptFor) return
    const line = lines.find((l) => l.variant_id === serialPromptFor)
    if (line) setSerialFor(line)
    setSerialPromptFor(null)
  }, [serialPromptFor, lines])

  const handleScan = useCallback(
    async (code: string) => {
      if (!shop) return
      const item = await findByBarcode(shop.id, code)
      if (!item) {
        toast.error(`No product with barcode ${code}`)
        // Leave the code in the box so the cashier can search by hand.
        setQuery(code)
        return
      }
      addToCart(item)
      toast.success(`${item.product.name} added`)
      setQuery('')
      if (!isDesktop) setMobileTab('cart')
    },
    [shop, addToCart, toast, isDesktop],
  )

  // Hardware scanner: active whenever no modal has the keyboard.
  useBarcodeWedge(
    (code) => void handleScan(code),
    !scannerOpen && !paymentOpen && !customerOpen && !serialFor,
  )

  const setQty = (key: string, nextQty: number) => {
    if (nextQty <= 0) {
      setLines((c) => c.filter((l) => l.key !== key))
      return
    }
    setLines((c) => c.map((l) => (l.key === key ? { ...l, qty: r3(nextQty) } : l)))
  }

  const setLineDiscount = (key: string, discount: number) =>
    setLines((c) => c.map((l) => (l.key === key ? { ...l, discount: r2(discount) } : l)))

  const removeLine = (key: string) => setLines((c) => c.filter((l) => l.key !== key))

  const clearBill = () => {
    setLines([])
    setCustomer(null)
    setBillDiscount(0)
    setClearOpen(false)
    searchRef.current?.focus()
  }

  /* ------------------------------------------------------------ hold/resume */

  const holdBill = async () => {
    if (!shop || lines.length === 0) return
    const bill: HeldBill = {
      id: newId(),
      shop_id: shop.id,
      label: customer?.name ?? `Bill ${held.length + 1}`,
      lines,
      customer_id: customer?.id ?? null,
      bill_discount: billDiscount,
      created_at: Date.now(),
    }
    await db.held.put(bill)
    setHeld((h) => [bill, ...h])
    setLines([])
    setCustomer(null)
    setBillDiscount(0)
    toast.success(`Held as “${bill.label}”`)
  }

  const resumeBill = async (bill: HeldBill) => {
    if (lines.length > 0) {
      toast.error('Finish or hold the current bill first.')
      return
    }
    setLines(bill.lines)
    setBillDiscount(bill.bill_discount)
    if (bill.customer_id) {
      const c = await db.customers.get(bill.customer_id)
      setCustomer(c ?? null)
    }
    await db.held.delete(bill.id)
    setHeld((h) => h.filter((b) => b.id !== bill.id))
    setHeldOpen(false)
    if (!isDesktop) setMobileTab('cart')
  }

  const dropHeld = async (id: string) => {
    await db.held.delete(id)
    setHeld((h) => h.filter((b) => b.id !== id))
  }

  /* -------------------------------------------------------------- checkout */

  const doCheckout = async (payment: PaymentResult) => {
    if (!shop || !member) return
    setBusy(true)
    try {
      const result = await checkout({
        shop,
        member,
        lines,
        customer,
        billDiscount,
        paymentMode: payment.mode,
        paidAmount: payment.paidAmount,
        paymentSplit: payment.split,
      })

      setPaymentOpen(false)
      setLastBill({ invoice: result.invoice, items: result.items })

      print(
        {
          shop,
          invoice: { ...result.invoice, customer_state_code: customer?.state_code ?? null },
          items: result.items,
        } satisfies ReceiptData,
        shop.print_format,
      )

      toast.success(
        result.synced
          ? `Bill ${result.invoice.invoice_number} saved`
          : 'Bill saved on this device — it will sync when you are back online',
      )

      clearBill()
      void refreshCatalog()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const reprint = (format: PrintFormat) => {
    if (!shop || !lastBill) return
    print(
      {
        shop,
        invoice: { ...lastBill.invoice, customer_state_code: customer?.state_code ?? null },
        items: lastBill.items,
      },
      format,
    )
  }

  const shareWhatsApp = () => {
    if (!shop || !lastBill) return
    const message = buildWhatsAppMessage(shop, lastBill.invoice, lastBill.items)
    window.open(whatsappLink(lastBill.invoice.customer_phone, message), '_blank', 'noopener')
  }

  /* -------------------------------------------------------------- hotkeys */

  useHotkeys(
    {
      F2: () => {
        setMobileTab('catalog')
        searchRef.current?.focus()
        searchRef.current?.select()
      },
      F4: () => can('pos.discount') && lines.length > 0 && setDiscountOpen(true),
      F8: () => lines.length > 0 && !isSuspended && setPaymentOpen(true),
      F9: () => void holdBill(),
      Escape: () => {
        setQuery('')
        searchRef.current?.blur()
      },
    },
    !busy,
  )

  if (!shop || !member) return null

  const checkoutDisabled = lines.length === 0 || busy || isSuspended

  /* ----------------------------------------------------------------- render */

  const catalogPanel = (
    <CatalogPanel
      ref={searchRef}
      items={visible}
      query={query}
      onQuery={setQuery}
      categories={categories}
      activeCategory={category}
      onCategory={setCategory}
      onPick={(item) => {
        addToCart(item)
        if (!isDesktop) setMobileTab('cart')
      }}
      onScan={() => setScannerOpen(true)}
      shopCategory={shop.category}
      loading={loading}
    />
  )

  const cartPanel = (
    <div className="flex h-full flex-col">
      <CartPanel
        lines={lines}
        totals={totals}
        shop={shop}
        customer={customer}
        billDiscount={billDiscount}
        onQty={setQty}
        onDiscount={setLineDiscount}
        onRemove={removeLine}
        onClear={() => setClearOpen(true)}
        onPickCustomer={() => setCustomerOpen(true)}
        onClearCustomer={() => setCustomer(null)}
        onEditSerials={setSerialFor}
        canDiscount={can('pos.discount')}
      />
      <CheckoutBar
        total={totals.grand_total}
        itemCount={totals.item_count}
        disabled={checkoutDisabled}
        busy={busy}
        onCheckout={() => setPaymentOpen(true)}
        onDiscount={() => setDiscountOpen(true)}
        canDiscount={can('pos.discount')}
      />
    </div>
  )

  return (
    <div className="flex h-[calc(100vh-3.5rem)] flex-col lg:h-[calc(100vh-3.5rem)]">
      {isSuspended && (
        <Alert tone="error" className="m-3 mb-0" title="Billing is paused">
          This shop's subscription is suspended. Existing records stay readable, but no new bills
          can be made.
        </Alert>
      )}

      {/* action strip */}
      <div className="flex items-center gap-2 border-b border-slate-200 bg-white px-3 py-2">
        <Button
          size="sm"
          variant="outline"
          icon={<Pause size={14} />}
          onClick={holdBill}
          disabled={lines.length === 0}
          title="F9"
        >
          Hold
        </Button>
        <Button
          size="sm"
          variant={held.length > 0 ? 'secondary' : 'ghost'}
          icon={<Play size={14} />}
          onClick={() => setHeldOpen(true)}
          disabled={held.length === 0}
        >
          Held
          {held.length > 0 && (
            <Badge tone="indigo" className="ml-1">
              {held.length}
            </Badge>
          )}
        </Button>

        {lastBill && (
          <div className="ml-auto flex items-center gap-1.5">
            <span className="hidden text-xs text-slate-500 sm:inline">
              Last: {lastBill.invoice.invoice_number}
            </span>
            <Button size="sm" variant="ghost" icon={<Printer size={14} />} onClick={() => reprint(shop.print_format)}>
              Reprint
            </Button>
            {lastBill.invoice.customer_phone && (
              <Button size="sm" variant="ghost" icon={<MessageCircle size={14} />} onClick={shareWhatsApp}>
                <span className="hidden sm:inline">WhatsApp</span>
              </Button>
            )}
          </div>
        )}
      </div>

      {/* body */}
      {isDesktop ? (
        <div className="grid min-h-0 flex-1 grid-cols-[1fr_400px] xl:grid-cols-[1fr_440px]">
          <div className="min-h-0 border-r border-slate-200">{catalogPanel}</div>
          <div className="min-h-0">{cartPanel}</div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="border-b border-slate-200 bg-white px-3 py-2">
            <Tabs
              value={mobileTab}
              onChange={setMobileTab}
              tabs={[
                { value: 'catalog', label: <><LayoutGrid size={15} /> Products</> },
                {
                  value: 'cart',
                  label: <><ShoppingCart size={15} /> Cart</>,
                  badge:
                    lines.length > 0 ? <Badge tone="indigo">{lines.length}</Badge> : undefined,
                },
              ]}
            />
          </div>
          <div className="min-h-0 flex-1">{mobileTab === 'catalog' ? catalogPanel : cartPanel}</div>
          {mobileTab === 'catalog' && lines.length > 0 && (
            <button
              onClick={() => setMobileTab('cart')}
              className="flex items-center justify-between gap-3 border-t border-slate-200 bg-brand-600 px-4 py-3 text-white"
            >
              <span className="flex items-center gap-2 text-sm font-semibold">
                <ShoppingCart size={16} />
                {lines.length} item{lines.length === 1 ? '' : 's'}
              </span>
              <span className="text-lg font-bold tnum">{money(totals.grand_total)}</span>
            </button>
          )}
        </div>
      )}

      {/* ------------------------------------------------------------ modals */}

      <BarcodeScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onScan={(code) => {
          setScannerOpen(false)
          void handleScan(code)
        }}
      />

      <CustomerPicker
        open={customerOpen}
        onClose={() => setCustomerOpen(false)}
        onSelect={(c) => {
          setCustomer(c)
          setCustomerOpen(false)
        }}
      />

      {serialFor && (
        <SerialPickerModal
          open
          variantId={serialFor.variant_id}
          productName={serialFor.name}
          required={Math.max(1, Math.round(serialFor.qty))}
          initial={serialFor.serials}
          onClose={() => setSerialFor(null)}
          onConfirm={(serials) => {
            setLines((c) =>
              c.map((l) => (l.key === serialFor.key ? { ...l, serials } : l)),
            )
            setSerialFor(null)
          }}
        />
      )}

      <PaymentModal
        open={paymentOpen}
        onClose={() => setPaymentOpen(false)}
        onConfirm={doCheckout}
        total={totals.grand_total}
        shop={shop}
        customer={customer}
        busy={busy}
      />

      <BillDiscountModal
        open={discountOpen}
        onClose={() => setDiscountOpen(false)}
        subtotal={totals.net_total + billDiscount}
        current={billDiscount}
        onApply={(v) => {
          setBillDiscount(v)
          setDiscountOpen(false)
        }}
      />

      <ConfirmDialog
        open={clearOpen}
        title="Clear this bill?"
        message={`${lines.length} item${lines.length === 1 ? '' : 's'} will be removed. This cannot be undone.`}
        confirmLabel="Clear"
        onConfirm={clearBill}
        onCancel={() => setClearOpen(false)}
      />

      <Modal open={heldOpen} onClose={() => setHeldOpen(false)} title="Held bills" size="md">
        {held.length === 0 ? (
          <p className="py-6 text-center text-sm text-slate-500">Nothing on hold.</p>
        ) : (
          <div className="space-y-1.5">
            {held.map((bill) => (
              <div
                key={bill.id}
                className="flex items-center gap-3 rounded-lg border border-slate-200 px-3 py-2.5"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-slate-900">{bill.label}</p>
                  <p className="text-xs text-slate-500">
                    {bill.lines.length} item{bill.lines.length === 1 ? '' : 's'} ·{' '}
                    {new Date(bill.created_at).toLocaleTimeString('en-IN', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </p>
                </div>
                <Button size="sm" onClick={() => void resumeBill(bill)}>
                  Resume
                </Button>
                <button
                  onClick={() => void dropHeld(bill.id)}
                  className="rounded-lg p-2 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                  aria-label="Discard"
                >
                  <Trash2 size={15} />
                </button>
              </div>
            ))}
          </div>
        )}
      </Modal>

      {portal}
    </div>
  )
}

/* -------------------------------------------------------- bill discount */

function BillDiscountModal({
  open,
  onClose,
  subtotal,
  current,
  onApply,
}: {
  open: boolean
  onClose: () => void
  subtotal: number
  current: number
  onApply: (value: number) => void
}) {
  const [mode, setMode] = useState<'amount' | 'percent'>('amount')
  const [value, setValue] = useState('')

  useEffect(() => {
    if (open) {
      setValue(current ? String(current) : '')
      setMode('amount')
    }
  }, [open, current])

  const numeric = Number(value.replace(/[^\d.]/g, '')) || 0
  const resolved =
    mode === 'percent' ? r2((subtotal * Math.min(numeric, 100)) / 100) : r2(Math.min(numeric, subtotal))

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Bill discount"
      subtitle="Spread across every line, so the GST stays correct"
      size="sm"
      footer={
        <div className="flex gap-2">
          <Button variant="secondary" block onClick={() => onApply(0)}>
            Remove
          </Button>
          <Button block onClick={() => onApply(resolved)}>
            Apply {money(resolved)}
          </Button>
        </div>
      }
    >
      <Tabs
        value={mode}
        onChange={setMode}
        tabs={[
          { value: 'amount', label: '₹ Amount' },
          { value: 'percent', label: '% Percent' },
        ]}
        className="mb-3"
      />
      <Input
        autoFocus
        value={value}
        onChange={(e) => setValue(e.target.value.replace(/[^\d.]/g, ''))}
        inputMode="decimal"
        prefix={mode === 'amount' ? '₹' : <Percent size={14} />}
        placeholder="0"
        onKeyDown={(e) => e.key === 'Enter' && onApply(resolved)}
      />
      <div className="mt-3 flex flex-wrap gap-1.5">
        {(mode === 'percent' ? [5, 10, 15, 20] : [10, 20, 50, 100]).map((v) => (
          <button
            key={v}
            onClick={() => setValue(String(v))}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-semibold text-slate-700 transition hover:border-brand-400 hover:bg-brand-50"
          >
            {mode === 'percent' ? `${v}%` : `₹${v}`}
          </button>
        ))}
      </div>
      <p className="mt-3 text-xs text-slate-500">
        Bill value {money(subtotal)} → new total {money(Math.max(0, subtotal - resolved))}
      </p>
      <button
        onClick={onClose}
        className="mt-3 flex w-full items-center justify-center gap-1 text-xs font-semibold text-slate-400 hover:text-slate-600"
      >
        <X size={12} /> Cancel
      </button>
    </Modal>
  )
}
