import { useCallback, useEffect, useMemo, useState } from 'react'
import clsx from 'clsx'
import {
  Plus, Search, Package, AlertTriangle, Upload, Download, Tag, Pencil,
  RefreshCw, PackageX, Filter,
} from 'lucide-react'
import { useAuth } from '@/context/AuthContext'
import { useToast } from '@/context/ToastContext'
import { db } from '@/db/dexie'
import { supabase, friendlyError } from '@/lib/supabase'
import { loadCatalog, searchCatalog, categoriesOf } from '@/services/catalog'
import { pullShopData } from '@/services/dataSync'
import { toCsv, downloadCsv, parseCsv } from '@/utils/csv'
import {
  describeUnit, describeGstRate, unitImportNote, rateImportNote, UNITS, GST_RATES,
} from '@/utils/units'
import { money, qty as fmtQty, dateOnly } from '@/utils/format'
import { newId } from '@/lib/device'
import { ProductForm } from '@/components/inventory/ProductForm'
import { BarcodeLabelsModal } from '@/components/inventory/BarcodeLabels'
import {
  Button, Input, Badge, EmptyState, StatCard, Modal, Alert, Tabs, Select,
} from '@/components/ui'
import type { CatalogItem, Product, ProductVariant } from '@/types'

type View = 'all' | 'low' | 'out' | 'expiring'

export default function Inventory() {
  const { shop, can } = useAuth()
  const toast = useToast()

  const [items, setItems] = useState<CatalogItem[]>([])
  const [loading, setLoading] = useState(true)
  const [query, setQuery] = useState('')
  const [view, setView] = useState<View>('all')
  const [category, setCategory] = useState('')
  const [editing, setEditing] = useState<{ product: Product; variants: ProductVariant[] } | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [labelsFor, setLabelsFor] = useState<CatalogItem[] | null>(null)
  const [refreshing, setRefreshing] = useState(false)

  const refresh = useCallback(async () => {
    if (!shop) return
    setLoading(true)
    try {
      setItems(await loadCatalog(shop.id))
    } finally {
      setLoading(false)
    }
  }, [shop])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const pullFresh = async () => {
    if (!shop) return
    setRefreshing(true)
    try {
      await pullShopData(shop.id)
      await refresh()
      toast.success('Stock refreshed from the server')
    } catch (e) {
      toast.error(friendlyError(e))
    } finally {
      setRefreshing(false)
    }
  }

  const categories = useMemo(() => categoriesOf(items), [items])

  const filtered = useMemo(() => {
    let pool = items
    if (category) pool = pool.filter((i) => i.product.category_name === category)
    if (view === 'low') {
      pool = pool.filter(
        (i) => i.low_stock_threshold > 0 && i.stock_qty <= i.low_stock_threshold && i.stock_qty > 0,
      )
    } else if (view === 'out') {
      pool = pool.filter((i) => i.stock_qty <= 0)
    } else if (view === 'expiring') {
      const cutoff = Date.now() + 45 * 86400_000
      pool = pool.filter((i) => i.expiry_date && new Date(i.expiry_date).getTime() <= cutoff)
    }
    return searchCatalog(pool, query, 500)
  }, [items, query, view, category])

  const stats = useMemo(() => {
    const lowCount = items.filter(
      (i) => i.low_stock_threshold > 0 && i.stock_qty <= i.low_stock_threshold && i.stock_qty > 0,
    ).length
    const outCount = items.filter((i) => i.stock_qty <= 0).length
    const stockValue = items.reduce((a, i) => a + i.stock_qty * i.purchase_price, 0)
    const retailValue = items.reduce((a, i) => a + i.stock_qty * i.selling_price, 0)
    return { lowCount, outCount, stockValue, retailValue, skus: items.length }
  }, [items])

  const openEdit = async (item: CatalogItem) => {
    const variants = await db.variants.where('product_id').equals(item.product_id).toArray()
    setEditing({ product: item.product, variants: variants.filter((v) => v.is_active) })
    setFormOpen(true)
  }

  const exportCsv = () => {
    const rows = items.map((i) => ({
      product_name: i.product.name,
      brand: i.product.brand ?? '',
      category: i.product.category_name ?? '',
      hsn_code: i.product.hsn_code ?? '',
      gst_rate: i.product.gst_rate,
      tax_inclusive: i.product.tax_inclusive ? 'yes' : 'no',
      unit: i.product.unit,
      track_serial: i.product.track_serial ? 'yes' : 'no',
      compatible_models: i.product.compatible_models ?? '',
      variant_label: i.variant_label,
      sku: i.sku,
      barcode: i.barcode ?? '',
      purchase_price: i.purchase_price,
      mrp: i.mrp,
      selling_price: i.selling_price,
      stock_qty: i.stock_qty,
      low_stock_threshold: i.low_stock_threshold,
      expiry_date: i.expiry_date ?? '',
    }))
    downloadCsv(`${shop?.name ?? 'shop'}-inventory-${new Date().toISOString().slice(0, 10)}`, toCsv(rows))
    toast.success(`${rows.length} rows exported`)
  }

  if (!shop) return null
  const manage = can('inventory.manage')

  return (
    <div className="p-3 sm:p-4 lg:p-6">
      {/* header */}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-bold text-slate-900">Inventory</h1>
          <p className="text-sm text-slate-500">
            {stats.skus} SKU{stats.skus === 1 ? '' : 's'} across your catalogue
          </p>
        </div>
        <Button
          variant="ghost"
          size="sm"
          icon={<RefreshCw size={15} className={clsx(refreshing && 'animate-spin')} />}
          onClick={pullFresh}
          disabled={refreshing}
        >
          <span className="hidden sm:inline">Refresh</span>
        </Button>
        <Button variant="outline" size="sm" icon={<Download size={15} />} onClick={exportCsv}>
          <span className="hidden sm:inline">Export</span>
        </Button>
        {manage && (
          <>
            <Button
              variant="outline"
              size="sm"
              icon={<Upload size={15} />}
              onClick={() => setImportOpen(true)}
            >
              <span className="hidden sm:inline">Import</span>
            </Button>
            <Button
              size="sm"
              icon={<Plus size={15} />}
              onClick={() => {
                setEditing(null)
                setFormOpen(true)
              }}
            >
              Add product
            </Button>
          </>
        )}
      </div>

      {/* stats */}
      <div className="mb-4 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <StatCard label="SKUs" value={stats.skus} icon={<Package size={16} />} />
        <StatCard
          label="Low stock"
          value={stats.lowCount}
          tone={stats.lowCount > 0 ? 'amber' : 'slate'}
          icon={<AlertTriangle size={16} />}
          sub={stats.lowCount > 0 ? 'Reorder soon' : 'All healthy'}
        />
        <StatCard
          label="Out of stock"
          value={stats.outCount}
          tone={stats.outCount > 0 ? 'red' : 'slate'}
          icon={<PackageX size={16} />}
        />
        {can('margins.view') && (
          <StatCard
            label="Stock value (cost)"
            value={money(stats.stockValue)}
            sub={`Retail ${money(stats.retailValue)}`}
            tone="indigo"
          />
        )}
      </div>

      {/* filters */}
      <div className="card mb-3 p-3">
        <div className="flex flex-col gap-2.5 sm:flex-row">
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search name, SKU, barcode or model…"
            prefix={<Search size={15} />}
            className="flex-1"
          />
          {categories.length > 0 && (
            <Select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              options={categories.map((c) => ({ value: c, label: c }))}
              placeholder="All categories"
              className="sm:w-52"
            />
          )}
        </div>
        <Tabs
          className="mt-2.5"
          value={view}
          onChange={setView}
          tabs={[
            { value: 'all', label: 'All' },
            {
              value: 'low',
              label: 'Low',
              badge: stats.lowCount > 0 ? <Badge tone="amber">{stats.lowCount}</Badge> : undefined,
            },
            {
              value: 'out',
              label: 'Out',
              badge: stats.outCount > 0 ? <Badge tone="red">{stats.outCount}</Badge> : undefined,
            },
            ...(shop.category === 'supermarket'
              ? [{ value: 'expiring' as View, label: 'Expiring' }]
              : []),
          ]}
        />
      </div>

      {/* table */}
      <div className="card overflow-hidden">
        {loading ? (
          <div className="space-y-px p-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="skeleton h-14" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={<Filter size={24} />}
            title={items.length === 0 ? 'No products yet' : 'Nothing matches'}
            description={
              items.length === 0
                ? 'Add your first product, or import your whole catalogue from a CSV.'
                : 'Try a different search or filter.'
            }
            action={
              manage && items.length === 0 ? (
                <Button icon={<Plus size={16} />} onClick={() => setFormOpen(true)}>
                  Add product
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead>
                <tr className="table-head border-b border-slate-200">
                  <th className="px-3 py-2.5">Product</th>
                  <th className="px-3 py-2.5">SKU / Barcode</th>
                  {shop.gst_mode === 'regular_gst' && <th className="px-3 py-2.5">HSN / GST</th>}
                  <th className="px-3 py-2.5 text-right">Price</th>
                  {can('margins.view') && <th className="px-3 py-2.5 text-right">Margin</th>}
                  <th className="px-3 py-2.5 text-right">Stock</th>
                  <th className="w-20 px-3 py-2.5" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((item) => {
                  const out = item.stock_qty <= 0
                  const low =
                    !out && item.low_stock_threshold > 0 && item.stock_qty <= item.low_stock_threshold
                  const margin = item.selling_price - item.purchase_price
                  const marginPct =
                    item.purchase_price > 0 ? (margin / item.purchase_price) * 100 : 0

                  return (
                    <tr key={item.id} className="transition hover:bg-slate-50">
                      <td className="px-3 py-2.5">
                        <p className="font-semibold text-slate-900">{item.product.name}</p>
                        <p className="text-xs text-slate-500">
                          {[
                            item.product.brand,
                            item.variant_label !== 'Default' ? item.variant_label : null,
                            item.product.category_name,
                          ]
                            .filter(Boolean)
                            .join(' · ') || '—'}
                        </p>
                        {item.expiry_date && (
                          <p className="text-xs text-amber-600">Expires {dateOnly(item.expiry_date)}</p>
                        )}
                      </td>
                      <td className="px-3 py-2.5">
                        <p className="font-mono text-xs text-slate-700">{item.sku}</p>
                        <p className="font-mono text-xs text-slate-400">{item.barcode || 'no barcode'}</p>
                      </td>
                      {shop.gst_mode === 'regular_gst' && (
                        <td className="px-3 py-2.5">
                          <p className="text-xs text-slate-700">{item.product.hsn_code || '—'}</p>
                          <Badge tone="slate">{item.product.gst_rate}%</Badge>
                        </td>
                      )}
                      <td className="px-3 py-2.5 text-right">
                        <p className="font-bold tnum text-slate-900">{money(item.selling_price)}</p>
                        {item.mrp > item.selling_price && (
                          <p className="text-xs tnum text-slate-400 line-through">{money(item.mrp)}</p>
                        )}
                      </td>
                      {can('margins.view') && (
                        <td className="px-3 py-2.5 text-right">
                          <p
                            className={clsx(
                              'font-semibold tnum',
                              margin > 0 ? 'text-emerald-600' : 'text-slate-400',
                            )}
                          >
                            {money(margin)}
                          </p>
                          {item.purchase_price > 0 && (
                            <p className="text-xs text-slate-400">{marginPct.toFixed(0)}%</p>
                          )}
                        </td>
                      )}
                      <td className="px-3 py-2.5 text-right">
                        <p
                          className={clsx(
                            'font-bold tnum',
                            out ? 'text-rose-600' : low ? 'text-amber-600' : 'text-slate-900',
                          )}
                        >
                          {fmtQty(item.stock_qty)} {item.product.unit}
                        </p>
                        {out ? (
                          <Badge tone="red">Out</Badge>
                        ) : low ? (
                          <Badge tone="amber">Low</Badge>
                        ) : null}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex justify-end gap-1">
                          <button
                            onClick={() => setLabelsFor([item])}
                            title="Print label"
                            className="rounded-lg p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                          >
                            <Tag size={15} />
                          </button>
                          {manage && (
                            <button
                              onClick={() => void openEdit(item)}
                              title="Edit"
                              className="rounded-lg p-2 text-slate-400 transition hover:bg-brand-50 hover:text-brand-600"
                            >
                              <Pencil size={15} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {filtered.length > 0 && (
        <div className="mt-3 flex items-center justify-between">
          <p className="text-xs text-slate-500">
            Showing {filtered.length} of {items.length}
          </p>
          <Button
            variant="outline"
            size="sm"
            icon={<Tag size={14} />}
            onClick={() => setLabelsFor(filtered.slice(0, 100))}
          >
            Print labels for these
          </Button>
        </div>
      )}

      <ProductForm
        open={formOpen}
        editing={editing}
        onClose={() => {
          setFormOpen(false)
          setEditing(null)
        }}
        onSaved={refresh}
      />

      {labelsFor && (
        <BarcodeLabelsModal
          open
          items={labelsFor}
          shop={shop}
          onClose={() => setLabelsFor(null)}
        />
      )}

      <ImportModal open={importOpen} onClose={() => setImportOpen(false)} onDone={refresh} />
    </div>
  )
}

/* ------------------------------------------------------------- CSV import */

const TEMPLATE_HEADERS = [
  'product_name', 'brand', 'category', 'hsn_code', 'gst_rate', 'tax_inclusive', 'unit',
  'track_serial', 'compatible_models', 'variant_label', 'sku', 'barcode',
  'purchase_price', 'mrp', 'selling_price', 'stock_qty', 'low_stock_threshold', 'expiry_date',
]

function ImportModal({
  open,
  onClose,
  onDone,
}: {
  open: boolean
  onClose: () => void
  onDone: () => void
}) {
  const { shop } = useAuth()
  const toast = useToast()
  const [rows, setRows] = useState<Array<Record<string, string>>>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [fileName, setFileName] = useState('')

  useEffect(() => {
    if (!open) {
      setRows([])
      setError(null)
      setFileName('')
    }
  }, [open])

  const readFile = async (file: File) => {
    setError(null)
    setFileName(file.name)
    try {
      const parsed = parseCsv(await file.text())
      if (parsed.length === 0) {
        setError('That file has no data rows.')
        return
      }
      if (!('product_name' in parsed[0]!)) {
        setError('Missing a product_name column. Download the template below.')
        return
      }
      setRows(parsed)
    } catch (e) {
      setError(friendlyError(e))
    }
  }

  const downloadTemplate = () => {
    // Three rows that between them show a variant, a loose-weight item and a
    // length-measured one -- the shapes that cause the most trouble.
    downloadCsv(
      'nera-pos-import-template',
      toCsv(
        [
          {
            product_name: 'Cotton T-Shirt',
            brand: 'Local',
            category: 'T-Shirts',
            hsn_code: '6109',
            gst_rate: '5',
            tax_inclusive: 'yes',
            unit: 'pcs',
            track_serial: 'no',
            compatible_models: '',
            variant_label: 'Size: M | Color: Black',
            sku: 'TSHIRT-M-BLK',
            barcode: '8901234567890',
            purchase_price: '180',
            mrp: '499',
            selling_price: '399',
            stock_qty: '25',
            low_stock_threshold: '5',
            expiry_date: '',
          },
          {
            product_name: 'Sugar',
            brand: '',
            category: 'Grocery',
            hsn_code: '1701',
            gst_rate: '5',
            tax_inclusive: 'yes',
            unit: 'kg',
            track_serial: 'no',
            compatible_models: '',
            variant_label: 'Default',
            sku: 'SUGAR-LOOSE',
            barcode: '',
            purchase_price: '38',
            mrp: '46',
            selling_price: '44',
            stock_qty: '120.5',
            low_stock_threshold: '10',
            expiry_date: '2027-06-30',
          },
          {
            product_name: 'Curtain Cloth',
            brand: '',
            category: 'Furnishing',
            hsn_code: '6303',
            gst_rate: '12',
            tax_inclusive: 'yes',
            unit: 'mtr',
            track_serial: 'no',
            compatible_models: '',
            variant_label: 'Beige',
            sku: 'CURTAIN-BEIGE',
            barcode: '',
            purchase_price: '120',
            mrp: '220',
            selling_price: '199',
            stock_qty: '64.25',
            low_stock_threshold: '8',
            expiry_date: '',
          },
        ],
        TEMPLATE_HEADERS,
      ),
    )
  }

  const runImport = async () => {
    if (!shop || rows.length === 0) return
    setBusy(true)
    setError(null)

    try {
      // Group rows into products; several variant rows may share a name.
      const existingProducts = await db.products.where('shop_id').equals(shop.id).toArray()
      const existingVariants = await db.variants.where('shop_id').equals(shop.id).toArray()
      const productByName = new Map(existingProducts.map((p) => [p.name.toLowerCase(), p]))
      const variantBySku = new Map(existingVariants.map((v) => [v.sku.toUpperCase(), v]))

      const products: Product[] = []
      const variants: ProductVariant[] = []
      const now = new Date().toISOString()
      const seen = new Map<string, string>()

      const yes = (v: string) => /^(y|yes|true|1)$/i.test((v ?? '').trim())

      rows.forEach((row, index) => {
        const name = (row.product_name ?? '').trim()
        if (!name) return

        const key = name.toLowerCase()
        let productId = seen.get(key) ?? productByName.get(key)?.id
        if (!productId) {
          productId = newId()
          seen.set(key, productId)
        } else {
          seen.set(key, productId)
        }

        if (!products.some((p) => p.id === productId)) {
          products.push({
            id: productId,
            shop_id: shop.id,
            name,
            brand: (row.brand ?? '').trim() || null,
            category_name: (row.category ?? '').trim() || null,
            hsn_code: (row.hsn_code ?? '').trim() || null,
            // Both columns are behind CHECK constraints in Postgres, so a
            // stray "Meter" or "7" would abort the whole import. Normalise
            // first; the preview has already shown the person what changes.
            gst_rate: describeGstRate(row.gst_rate).rate,
            tax_inclusive: row.tax_inclusive === undefined ? true : yes(row.tax_inclusive),
            unit: describeUnit(row.unit).unit,
            track_serial: yes(row.track_serial ?? ''),
            has_variants: false,
            compatible_models: (row.compatible_models ?? '').trim() || null,
            image_url: null,
            is_active: true,
            updated_at: now,
          })
        }

        const sku = (row.sku ?? '').trim().toUpperCase() ||
          `${name.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8)}-${index + 1}`

        variants.push({
          id: variantBySku.get(sku)?.id ?? newId(),
          shop_id: shop.id,
          product_id: productId,
          sku,
          barcode: (row.barcode ?? '').trim() || null,
          variant_label: (row.variant_label ?? '').trim() || 'Default',
          purchase_price: Number(row.purchase_price) || 0,
          mrp: Number(row.mrp) || Number(row.selling_price) || 0,
          selling_price: Number(row.selling_price) || 0,
          stock_qty: Number(row.stock_qty) || 0,
          low_stock_threshold: Number(row.low_stock_threshold) || 0,
          expiry_date: (row.expiry_date ?? '').trim() || null,
          is_active: true,
          updated_at: now,
        })
      })

      // Mark products that ended up with more than one SKU.
      const counts = new Map<string, number>()
      for (const v of variants) counts.set(v.product_id, (counts.get(v.product_id) ?? 0) + 1)
      for (const p of products) p.has_variants = (counts.get(p.id) ?? 0) > 1

      const CHUNK = 200
      for (let i = 0; i < products.length; i += CHUNK) {
        const { error: pErr } = await supabase.from('products').upsert(
          products.slice(i, i + CHUNK).map(({ created_at: _c, ...rest }) => rest),
        )
        if (pErr) throw pErr
      }
      for (let i = 0; i < variants.length; i += CHUNK) {
        const { error: vErr } = await supabase.from('product_variants').upsert(
          variants.slice(i, i + CHUNK).map(({ created_at: _c, ...rest }) => rest),
        )
        if (vErr) throw vErr
      }

      await db.products.bulkPut(products)
      await db.variants.bulkPut(variants)

      toast.success(`Imported ${products.length} products and ${variants.length} SKUs`)
      onDone()
      onClose()
    } catch (e) {
      setError(friendlyError(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Import products"
      subtitle="CSV — matched on SKU, so re-importing updates instead of duplicating"
      size="lg"
      footer={
        <div className="flex gap-2">
          <Button variant="ghost" onClick={downloadTemplate}>
            Download template
          </Button>
          <div className="flex-1" />
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={runImport} loading={busy} disabled={rows.length === 0}>
            Import {rows.length > 0 ? `${rows.length} rows` : ''}
          </Button>
        </div>
      }
    >
      {error && (
        <Alert tone="error" className="mb-3">
          {error}
        </Alert>
      )}

      <label className="flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 px-6 py-8 text-center transition hover:border-brand-400 hover:bg-brand-50/40">
        <Upload size={26} className="text-slate-400" />
        <span className="text-sm font-semibold text-slate-700">
          {fileName || 'Choose a CSV file'}
        </span>
        <span className="text-xs text-slate-500">
          Columns: {TEMPLATE_HEADERS.slice(0, 6).join(', ')}…
        </span>
        <span className="max-w-sm text-[11px] leading-relaxed text-slate-400">
          <strong>unit</strong> accepts {UNITS.join(', ')} — common spellings such as
          “Meter”, “Nos”, “Kgs” or “Packet” are converted for you, and anything else
          becomes pcs. <strong>gst_rate</strong> must be a real slab
          ({GST_RATES.join('/')}%).
        </span>
        <input
          type="file"
          accept=".csv,text/csv"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) void readFile(f)
          }}
        />
      </label>

      {rows.length > 0 && (
        <div className="mt-4">
          <p className="label-base">Preview — first 5 rows</p>
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full text-xs">
              <thead>
                <tr className="table-head">
                  <th className="px-2 py-1.5">Product</th>
                  <th className="px-2 py-1.5">Variant</th>
                  <th className="px-2 py-1.5">SKU</th>
                  <th className="px-2 py-1.5">Unit</th>
                  <th className="px-2 py-1.5 text-right">GST</th>
                  <th className="px-2 py-1.5 text-right">Sell</th>
                  <th className="px-2 py-1.5 text-right">Stock</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.slice(0, 5).map((r, i) => {
                  const u = describeUnit(r.unit)
                  const g = describeGstRate(r.gst_rate)
                  return (
                    <tr key={i}>
                      <td className="px-2 py-1.5 font-medium">{r.product_name}</td>
                      <td className="px-2 py-1.5 text-slate-500">{r.variant_label || 'Default'}</td>
                      <td className="px-2 py-1.5 font-mono">{r.sku}</td>
                      <td
                        className={clsx(
                          'px-2 py-1.5',
                          !u.recognised
                            ? 'text-amber-700'
                            : u.changed
                              ? 'text-sky-700'
                              : 'text-slate-600',
                        )}
                        title={unitImportNote(u) ?? undefined}
                      >
                        {u.unit}
                        {u.changed && (
                          <span className="ml-1 text-slate-400 line-through">{u.input}</span>
                        )}
                      </td>
                      <td
                        className={clsx(
                          'px-2 py-1.5 text-right tnum',
                          g.recognised ? 'text-slate-600' : 'text-amber-700',
                        )}
                        title={rateImportNote(g) ?? undefined}
                      >
                        {g.rate}%
                        {g.changed && (
                          <span className="ml-1 text-slate-400 line-through">{g.input}</span>
                        )}
                      </td>
                      <td className="px-2 py-1.5 text-right tnum">{r.selling_price}</td>
                      <td className="px-2 py-1.5 text-right tnum">{r.stock_qty}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          {/* Anything the importer had to rewrite is called out before, not
              after, the person commits to the import. */}
          {(() => {
            const notes = new Map<string, number>()
            for (const r of rows) {
              for (const note of [
                unitImportNote(describeUnit(r.unit)),
                rateImportNote(describeGstRate(r.gst_rate)),
              ]) {
                if (note) notes.set(note, (notes.get(note) ?? 0) + 1)
              }
            }
            if (notes.size === 0) return null
            return (
              <Alert tone="warning" className="mt-3" title="These values will be adjusted">
                <ul className="mt-1 space-y-0.5">
                  {[...notes.entries()]
                    .sort((a, b) => b[1] - a[1])
                    .slice(0, 6)
                    .map(([note, count]) => (
                      <li key={note}>
                        {note} <span className="text-amber-700/70">({count} row{count === 1 ? '' : 's'})</span>
                      </li>
                    ))}
                </ul>
              </Alert>
            )
          })()}

          <p className="mt-2 text-xs text-slate-500">
            {rows.length} rows ready. Rows whose SKU already exists will be updated in place.
          </p>
        </div>
      )}
    </Modal>
  )
}
