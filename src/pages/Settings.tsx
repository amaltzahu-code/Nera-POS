import { useEffect, useRef, useState } from 'react'
import clsx from 'clsx'
import {
  Store, Printer, Upload, Save, Trash2, HardDrive, RefreshCw, Download,
} from 'lucide-react'
import { useAuth } from '@/context/AuthContext'
import { useToast } from '@/context/ToastContext'
import { supabase, friendlyError } from '@/lib/supabase'
import { db, getMeta } from '@/db/dexie'
import { resetMirror, pullShopData } from '@/services/dataSync'
import { syncEngine } from '@/services/syncEngine'
import {
  Button, Input, Select, Textarea, Badge, Alert, Tabs, ConfirmDialog, StatCard,
} from '@/components/ui'
import { ReceiptPreview } from '@/components/print/Receipt'
import { INDIAN_STATES, isValidGstin, stateCodeFromGstin } from '@/lib/indianStates'
import { dateTime, fyLabel } from '@/utils/format'
import type { GstMode, PrintFormat, Shop, ShopCategory } from '@/types'

type Tab = 'shop' | 'tax' | 'receipt' | 'device'

export default function Settings() {
  const { shop, refreshShop } = useAuth()
  const toast = useToast()
  const fileRef = useRef<HTMLInputElement>(null)

  const [tab, setTab] = useState<Tab>('shop')
  const [busy, setBusy] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [form, setForm] = useState<Partial<Shop>>({})
  const [logoFile, setLogoFile] = useState<File | null>(null)
  const [logoPreview, setLogoPreview] = useState<string | null>(null)

  useEffect(() => {
    if (shop) {
      setForm(shop)
      setLogoPreview(shop.logo_url)
    }
  }, [shop])

  if (!shop) return null

  const set = <K extends keyof Shop>(key: K, value: Shop[K]) =>
    setForm((f) => ({ ...f, [key]: value }))

  const pickLogo = (file: File | null) => {
    if (!file) return
    if (file.size > 2 * 1024 * 1024) {
      toast.error('Logo must be under 2 MB.')
      return
    }
    setLogoFile(file)
    setLogoPreview(URL.createObjectURL(file))
  }

  const save = async () => {
    const next: Record<string, string> = {}
    if (!(form.name ?? '').trim()) next.name = 'Shop name is required'
    if (form.gst_mode === 'regular_gst') {
      if (!(form.gstin ?? '').trim()) next.gstin = 'A regular GST shop needs a GSTIN'
      else if (!isValidGstin(form.gstin!)) next.gstin = 'That GSTIN does not look right'
    }
    setErrors(next)
    if (Object.keys(next).length) {
      setTab(next.gstin ? 'tax' : 'shop')
      return
    }

    setBusy(true)
    try {
      let logoUrl = form.logo_url ?? null
      if (logoFile) {
        const ext = logoFile.name.split('.').pop() ?? 'png'
        const path = `${shop.id}/${Date.now()}.${ext}`
        const { error: upErr } = await supabase.storage
          .from('shop-logos')
          .upload(path, logoFile, { upsert: true, cacheControl: '31536000' })
        if (upErr) throw upErr
        logoUrl = supabase.storage.from('shop-logos').getPublicUrl(path).data.publicUrl
      }

      const gstin =
        form.gst_mode === 'regular_gst' ? (form.gstin ?? '').trim().toUpperCase() : null

      const patch = {
        name: (form.name ?? '').trim(),
        category: form.category as ShopCategory,
        gst_mode: form.gst_mode as GstMode,
        gstin,
        // Keep the state in step with the GSTIN; they must agree.
        state_code: (gstin && stateCodeFromGstin(gstin)) || form.state_code || shop.state_code,
        address: (form.address ?? '').trim() || null,
        phone: (form.phone ?? '').trim() || null,
        email: (form.email ?? '').trim() || null,
        upi_id: (form.upi_id ?? '').trim() || null,
        logo_url: logoUrl,
        invoice_prefix: (form.invoice_prefix ?? 'INV').trim().toUpperCase(),
        print_format: form.print_format as PrintFormat,
        receipt_header: (form.receipt_header ?? '').trim() || null,
        receipt_footer: (form.receipt_footer ?? '').trim() || null,
      }

      const { error } = await supabase.from('shops').update(patch).eq('id', shop.id)
      if (error) throw error

      await db.shops.put({ ...shop, ...patch } as Shop)
      await refreshShop()
      setLogoFile(null)
      toast.success('Settings saved')
    } catch (e) {
      toast.error(friendlyError(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="p-3 sm:p-4 lg:p-6">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-bold text-slate-900">Settings</h1>
          <p className="text-sm text-slate-500">
            Shop details, tax status and how your bills print
          </p>
        </div>
        <Badge tone={shop.subscription_status === 'active' ? 'green' : shop.subscription_status === 'trial' ? 'amber' : 'red'}>
          {shop.subscription_status}
        </Badge>
        {tab !== 'device' && (
          <Button icon={<Save size={16} />} onClick={save} loading={busy}>
            Save changes
          </Button>
        )}
      </div>

      <Tabs
        className="mb-4"
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'shop', label: 'Shop' },
          { value: 'tax', label: 'Tax' },
          { value: 'receipt', label: 'Receipt' },
          { value: 'device', label: 'This device' },
        ]}
      />

      {tab === 'shop' && (
        <div className="card space-y-4 p-4 sm:p-5">
          <div className="flex items-center gap-4">
            {logoPreview ? (
              <img
                src={logoPreview}
                alt="Shop logo"
                className="h-20 w-20 rounded-xl object-cover ring-1 ring-slate-200"
              />
            ) : (
              <div className="flex h-20 w-20 items-center justify-center rounded-xl bg-slate-100 text-slate-400">
                <Store size={26} />
              </div>
            )}
            <div>
              <Button
                variant="outline"
                size="sm"
                icon={<Upload size={14} />}
                onClick={() => fileRef.current?.click()}
              >
                {logoPreview ? 'Change logo' : 'Upload logo'}
              </Button>
              <p className="mt-1 text-xs text-slate-500">
                Printed on A4 invoices. PNG or JPG, under 2 MB.
              </p>
              <input
                ref={fileRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => pickLogo(e.target.files?.[0] ?? null)}
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <Input
              label="Shop name"
              required
              value={form.name ?? ''}
              onChange={(e) => set('name', e.target.value)}
              error={errors.name}
            />
            <Select
              label="Shop type"
              value={form.category ?? 'general'}
              onChange={(e) => set('category', e.target.value as ShopCategory)}
              options={[
                { value: 'apparel', label: 'Apparel / Dress' },
                { value: 'supermarket', label: 'Supermarket / Grocery' },
                { value: 'mobile_electronics', label: 'Mobile & Electronics' },
                { value: 'auto_accessories', label: 'Vehicle Accessories' },
                { value: 'general', label: 'Other retail' },
              ]}
              hint="Tunes the billing screen for your trade"
            />
            <Input
              label="Phone"
              value={form.phone ?? ''}
              onChange={(e) => set('phone', e.target.value)}
              prefix="+91"
              inputMode="numeric"
            />
            <Input
              label="Email"
              type="email"
              value={form.email ?? ''}
              onChange={(e) => set('email', e.target.value)}
            />
          </div>

          <Textarea
            label="Address"
            value={form.address ?? ''}
            onChange={(e) => set('address', e.target.value)}
            rows={3}
          />

          <Input
            label="UPI ID"
            value={form.upi_id ?? ''}
            onChange={(e) => set('upi_id', e.target.value)}
            placeholder="shopname@okaxis"
            hint="Shows a scannable payment QR at checkout and on unpaid bills"
          />
        </div>
      )}

      {tab === 'tax' && (
        <div className="card space-y-4 p-4 sm:p-5">
          <Alert tone="warning" title="Change this carefully">
            Your tax status decides what every bill is called and whether GST is charged. Changing
            it does not alter invoices you have already issued.
          </Alert>

          <Select
            label="Tax status"
            value={form.gst_mode ?? 'regular_gst'}
            onChange={(e) => set('gst_mode', e.target.value as GstMode)}
            options={[
              { value: 'regular_gst', label: 'Regular GST — Tax Invoice' },
              { value: 'composition', label: 'Composition — Bill of Supply' },
              { value: 'non_gst', label: 'Not registered — Retail Invoice' },
            ]}
          />

          {form.gst_mode === 'regular_gst' && (
            <Input
              label="GSTIN"
              required
              value={form.gstin ?? ''}
              onChange={(e) => set('gstin', e.target.value.toUpperCase())}
              error={errors.gstin}
              maxLength={15}
              placeholder="33AAAAA0000A1Z5"
              hint="The first two digits set your state automatically"
            />
          )}

          <Select
            label="State (place of supply)"
            value={form.state_code ?? '33'}
            onChange={(e) => set('state_code', e.target.value)}
            options={INDIAN_STATES.map((s) => ({ value: s.code, label: `${s.name} (${s.code})` }))}
            disabled={Boolean(form.gst_mode === 'regular_gst' && stateCodeFromGstin(form.gstin ?? ''))}
            hint={
              form.gst_mode === 'regular_gst' && stateCodeFromGstin(form.gstin ?? '')
                ? 'Taken from your GSTIN'
                : 'Customers in another state are billed IGST'
            }
          />

          <div className="grid gap-3 sm:grid-cols-2">
            <Input
              label="Invoice prefix"
              value={form.invoice_prefix ?? 'INV'}
              onChange={(e) => set('invoice_prefix', e.target.value.toUpperCase())}
              maxLength={10}
              hint={`Next bill: ${form.invoice_prefix ?? 'INV'}/${fyLabel()}/${String(shop.next_invoice_seq).padStart(4, '0')}`}
            />
            <div className="rounded-lg bg-slate-50 p-3">
              <p className="label-base">Numbering</p>
              <p className="text-sm text-slate-600">
                Numbers are issued by the server, in order, and restart at 0001 each financial
                year. They cannot be edited — GST law requires an unbroken series.
              </p>
            </div>
          </div>
        </div>
      )}

      {tab === 'receipt' && (
        <div className="grid gap-4 lg:grid-cols-[360px_1fr]">
          <div className="card space-y-4 p-4 sm:p-5">
            <div>
              <p className="label-base">Default print size</p>
              <div className="grid grid-cols-3 gap-2">
                {(['58mm', '80mm', 'a4'] as PrintFormat[]).map((f) => (
                  <button
                    key={f}
                    onClick={() => set('print_format', f)}
                    className={clsx(
                      'flex flex-col items-center gap-1 rounded-xl border-2 py-3 transition',
                      form.print_format === f
                        ? 'border-brand-600 bg-brand-50 text-brand-700'
                        : 'border-slate-200 text-slate-600 hover:border-slate-300',
                    )}
                  >
                    <Printer size={18} />
                    <span className="text-xs font-bold">
                      {f === 'a4' ? 'A4' : f.replace('mm', ' mm')}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            <Textarea
              label="Header line"
              value={form.receipt_header ?? ''}
              onChange={(e) => set('receipt_header', e.target.value)}
              rows={2}
              placeholder="e.g. Cash memo · No exchange without bill"
            />
            <Textarea
              label="Footer note"
              value={form.receipt_footer ?? ''}
              onChange={(e) => set('receipt_footer', e.target.value)}
              rows={3}
              placeholder="Thank you! Visit again."
            />

            <Alert tone="info">
              Set your printer to 100% scale. "Fit to page" shrinks thermal output and leaves wide
              margins.
            </Alert>
          </div>

          <div className="card overflow-hidden">
            <p className="border-b border-slate-200 px-4 py-3 text-sm font-bold text-slate-900">
              Live preview
            </p>
            <ReceiptPreview
              format={form.print_format ?? '80mm'}
              className="max-h-[70vh]"
              data={{
                shop: { ...shop, ...form } as Shop,
                invoice: {
                  invoice_number: `${form.invoice_prefix ?? 'INV'}/${fyLabel()}/0001`,
                  billed_at: new Date().toISOString(),
                  customer_name: 'Ramesh Kumar',
                  customer_phone: '9876543210',
                  customer_gstin: null,
                  cashier_name: 'Sample cashier',
                  supply_type: form.gst_mode === 'regular_gst' ? 'intra_state' : 'non_gst',
                  subtotal: 476.19,
                  discount_amount: 20,
                  cgst_amount: form.gst_mode === 'regular_gst' ? 11.9 : 0,
                  sgst_amount: form.gst_mode === 'regular_gst' ? 11.91 : 0,
                  igst_amount: 0,
                  round_off: 0,
                  grand_total: 500,
                  paid_amount: 500,
                  credit_amount: 0,
                  payment_mode: 'cash',
                  status: 'completed',
                },
                items: [
                  {
                    shop_id: shop.id,
                    variant_id: null,
                    product_name: 'Cotton T-Shirt',
                    variant_label: 'Size: M | Color: Black',
                    sku: 'TSHIRT-M-BLK',
                    hsn_code: '6109',
                    qty: 1,
                    unit: 'pcs',
                    unit_price: 399,
                    tax_inclusive: true,
                    discount: 20,
                    gst_rate: 5,
                    taxable_value: 360.95,
                    tax_amount: 18.05,
                    cgst_amount: 9.03,
                    sgst_amount: 9.02,
                    igst_amount: 0,
                    total: 379,
                    cost_price: 180,
                    serial_numbers_sold: [],
                    line_no: 1,
                  },
                  {
                    shop_id: shop.id,
                    variant_id: null,
                    product_name: 'Cotton Socks',
                    variant_label: 'Default',
                    sku: 'SOCKS-01',
                    hsn_code: '6115',
                    qty: 2,
                    unit: 'pair',
                    unit_price: 60.5,
                    tax_inclusive: true,
                    discount: 0,
                    gst_rate: 5,
                    taxable_value: 115.24,
                    tax_amount: 5.76,
                    cgst_amount: 2.88,
                    sgst_amount: 2.88,
                    igst_amount: 0,
                    total: 121,
                    cost_price: 30,
                    serial_numbers_sold: [],
                    line_no: 2,
                  },
                ],
              }}
            />
          </div>
        </div>
      )}

      {tab === 'device' && <DeviceTab shopId={shop.id} />}
    </div>
  )
}

/* --------------------------------------------------------------- device */

function DeviceTab({ shopId }: { shopId: string }) {
  const toast = useToast()
  const [counts, setCounts] = useState({ products: 0, variants: 0, customers: 0, pending: 0, invoices: 0 })
  const [lastPull, setLastPull] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [resetOpen, setResetOpen] = useState(false)

  const refresh = async () => {
    setCounts({
      products: await db.products.where('shop_id').equals(shopId).count(),
      variants: await db.variants.where('shop_id').equals(shopId).count(),
      customers: await db.customers.where('shop_id').equals(shopId).count(),
      pending: await db.pending.count(),
      invoices: await db.invoices.where('shop_id').equals(shopId).count(),
    })
    setLastPull(await getMeta<number | null>(`lastPull:${shopId}`, null))
  }

  useEffect(() => {
    void refresh()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shopId])

  const redownload = async () => {
    setBusy(true)
    try {
      await resetMirror(shopId)
      await pullShopData(shopId)
      await refresh()
      toast.success('Catalogue re-downloaded')
    } catch (e) {
      toast.error(friendlyError(e))
    } finally {
      setBusy(false)
      setResetOpen(false)
    }
  }

  const syncNow = async () => {
    setBusy(true)
    try {
      const status = await syncEngine.flush(true)
      await refresh()
      toast.success(status.pending === 0 ? 'Everything is synced' : `${status.pending} bills still waiting`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-5">
        <StatCard label="Products" value={counts.products} />
        <StatCard label="SKUs" value={counts.variants} />
        <StatCard label="Customers" value={counts.customers} />
        <StatCard label="Cached bills" value={counts.invoices} />
        <StatCard
          label="Waiting to sync"
          value={counts.pending}
          tone={counts.pending > 0 ? 'amber' : 'green'}
        />
      </div>

      <div className="card p-4 sm:p-5">
        <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <HardDrive size={16} /> Offline storage on this device
        </h2>
        <p className="mt-1 text-sm text-slate-600">
          Your catalogue and customers are kept here so billing keeps working without internet.
          Last refreshed {lastPull ? dateTime(lastPull) : 'never'}.
        </p>

        <div className="mt-4 flex flex-wrap gap-2">
          <Button
            variant="outline"
            icon={<RefreshCw size={15} />}
            onClick={syncNow}
            loading={busy}
          >
            Sync pending bills
          </Button>
          <Button
            variant="outline"
            icon={<Download size={15} />}
            onClick={() => setResetOpen(true)}
            disabled={busy}
          >
            Re-download catalogue
          </Button>
        </div>

        {counts.pending > 0 && (
          <Alert tone="warning" className="mt-4" title={`${counts.pending} bills not yet uploaded`}>
            Keep this device signed in and online until the badge in the top bar turns green. These
            bills exist only here.
          </Alert>
        )}
      </div>

      <div className="card border-rose-200 p-4 sm:p-5">
        <h2 className="flex items-center gap-2 text-sm font-bold text-rose-700">
          <Trash2 size={16} /> Clear local data
        </h2>
        <p className="mt-1 text-sm text-slate-600">
          Removes the cached catalogue from this browser. Unsynced bills are never deleted. Sign
          out from the top bar to do this safely.
        </p>
      </div>

      <ConfirmDialog
        open={resetOpen}
        title="Re-download the catalogue?"
        message="The cached products and customers on this device are discarded and fetched fresh from the server. Unsynced bills are untouched."
        confirmLabel="Re-download"
        tone="primary"
        busy={busy}
        onConfirm={redownload}
        onCancel={() => setResetOpen(false)}
      />
    </div>
  )
}
