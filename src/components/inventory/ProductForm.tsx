import { useEffect, useMemo, useState } from 'react'
import clsx from 'clsx'
import { Plus, Trash2, Wand2 } from 'lucide-react'
import { Modal, Button, Input, Select, Toggle, Alert, Badge, Tabs } from '@/components/ui'
import { supabase, friendlyError } from '@/lib/supabase'
import { db } from '@/db/dexie'
import { useAuth } from '@/context/AuthContext'
import { useToast } from '@/context/ToastContext'
import { newId } from '@/lib/device'
import { money } from '@/utils/format'
import { UNITS, UNIT_LABELS, GST_RATES } from '@/utils/units'
import type { CatalogItem, GstRate, Product, ProductVariant, Unit } from '@/types'

// UNITS and GST_RATES live in utils/units.ts, which is also what the CSV
// importer normalises against and what schema.sql's CHECK constraints allow.
// Keeping one list means a new unit cannot be offered here and then rejected
// by the database.

interface VariantDraft {
  id: string
  sku: string
  barcode: string
  variant_label: string
  purchase_price: string
  mrp: string
  selling_price: string
  stock_qty: string
  low_stock_threshold: string
  expiry_date: string
  persisted: boolean
}

const blankVariant = (label = 'Default'): VariantDraft => ({
  id: newId(),
  sku: '',
  barcode: '',
  variant_label: label,
  purchase_price: '',
  mrp: '',
  selling_price: '',
  stock_qty: '',
  low_stock_threshold: '',
  expiry_date: '',
  persisted: false,
})

/**
 * Add or edit a product and all of its SKUs in one dialog.
 *
 * The variant matrix is the part that earns its keep for apparel: typing
 * "S,M,L" and "Red,Blue" generates six priced SKUs with sensible codes rather
 * than six trips through a form.
 */
export function ProductForm({
  open,
  onClose,
  onSaved,
  editing,
}: {
  open: boolean
  onClose: () => void
  onSaved: () => void
  /** All variants of the product being edited, or null to create. */
  editing: { product: Product; variants: ProductVariant[] } | null
}) {
  const { shop } = useAuth()
  const toast = useToast()

  const [tab, setTab] = useState<'details' | 'variants'>('details')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})

  const [name, setName] = useState('')
  const [brand, setBrand] = useState('')
  const [categoryName, setCategoryName] = useState('')
  const [hsn, setHsn] = useState('')
  const [gstRate, setGstRate] = useState<GstRate>(5)
  const [taxInclusive, setTaxInclusive] = useState(true)
  const [unit, setUnit] = useState<Unit>('pcs')
  const [trackSerial, setTrackSerial] = useState(false)
  const [compatibleModels, setCompatibleModels] = useState('')
  const [isActive, setIsActive] = useState(true)
  const [variants, setVariants] = useState<VariantDraft[]>([blankVariant()])

  const [sizeInput, setSizeInput] = useState('')
  const [colorInput, setColorInput] = useState('')

  useEffect(() => {
    if (!open) return
    setTab('details')
    setError(null)
    setErrors({})

    if (editing) {
      const { product, variants: rows } = editing
      setName(product.name)
      setBrand(product.brand ?? '')
      setCategoryName(product.category_name ?? '')
      setHsn(product.hsn_code ?? '')
      setGstRate(product.gst_rate)
      setTaxInclusive(product.tax_inclusive)
      setUnit(product.unit)
      setTrackSerial(product.track_serial)
      setCompatibleModels(product.compatible_models ?? '')
      setIsActive(product.is_active)
      setVariants(
        rows.map((v) => ({
          id: v.id,
          sku: v.sku,
          barcode: v.barcode ?? '',
          variant_label: v.variant_label,
          purchase_price: String(v.purchase_price || ''),
          mrp: String(v.mrp || ''),
          selling_price: String(v.selling_price || ''),
          stock_qty: String(v.stock_qty ?? ''),
          low_stock_threshold: String(v.low_stock_threshold || ''),
          expiry_date: v.expiry_date ?? '',
          persisted: true,
        })),
      )
    } else {
      setName('')
      setBrand('')
      setCategoryName('')
      setHsn('')
      setGstRate(shop?.gst_mode === 'regular_gst' ? 5 : 0)
      setTaxInclusive(true)
      setUnit(shop?.category === 'supermarket' ? 'pcs' : 'pcs')
      setTrackSerial(shop?.category === 'mobile_electronics')
      setCompatibleModels('')
      setIsActive(true)
      setVariants([blankVariant()])
      setSizeInput('')
      setColorInput('')
    }
  }, [open, editing, shop])

  /** Build a readable SKU: NAME-SIZE-COLOUR, uppercased and de-spaced. */
  const skuFor = (label: string, index: number) => {
    const base = name
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '')
      .slice(0, 8)
    const tail = label
      .replace(/^(Size|Color|Colour):\s*/gi, '')
      .toUpperCase()
      .replace(/[^A-Z0-9|]+/g, '')
      .replace(/\|/g, '-')
      .slice(0, 10)
    return `${base || 'ITEM'}-${tail || String(index + 1).padStart(3, '0')}`
  }

  const generateMatrix = () => {
    const sizes = sizeInput.split(',').map((s) => s.trim()).filter(Boolean)
    const colors = colorInput.split(',').map((s) => s.trim()).filter(Boolean)
    if (sizes.length === 0 && colors.length === 0) {
      toast.error('Enter sizes, colours, or both.')
      return
    }

    const labels: string[] = []
    if (sizes.length && colors.length) {
      for (const s of sizes) for (const c of colors) labels.push(`Size: ${s} | Color: ${c}`)
    } else if (sizes.length) {
      for (const s of sizes) labels.push(`Size: ${s}`)
    } else {
      for (const c of colors) labels.push(`Color: ${c}`)
    }

    // Keep rows that already exist (and their stock); add only what is new.
    const existing = new Map(variants.map((v) => [v.variant_label, v]))
    const template = variants[0]

    setVariants(
      labels.map((label, i) => {
        const found = existing.get(label)
        if (found) return found
        return {
          ...blankVariant(label),
          sku: skuFor(label, i),
          purchase_price: template?.purchase_price ?? '',
          mrp: template?.mrp ?? '',
          selling_price: template?.selling_price ?? '',
          low_stock_threshold: template?.low_stock_threshold ?? '',
        }
      }),
    )
    setTab('variants')
    toast.success(`${labels.length} variants ready`)
  }

  const updateVariant = (id: string, patch: Partial<VariantDraft>) =>
    setVariants((list) => list.map((v) => (v.id === id ? { ...v, ...patch } : v)))

  const totalStock = useMemo(
    () => variants.reduce((a, v) => a + (Number(v.stock_qty) || 0), 0),
    [variants],
  )

  const validate = (): boolean => {
    const next: Record<string, string> = {}
    if (name.trim().length < 2) next.name = 'Enter a product name'
    if (shop?.gst_mode === 'regular_gst' && hsn.trim() && !/^\d{4,8}$/.test(hsn.trim())) {
      next.hsn = 'HSN is 4 to 8 digits'
    }
    if (variants.length === 0) next.variants = 'Add at least one variant'
    if (variants.some((v) => !Number(v.selling_price))) {
      next.variants = 'Every variant needs a selling price'
    }
    const labels = variants.map((v) => v.variant_label.trim())
    if (new Set(labels).size !== labels.length) next.variants = 'Variant labels must be unique'
    setErrors(next)
    if (next.variants) setTab('variants')
    return Object.keys(next).length === 0
  }

  const save = async () => {
    if (!shop || !validate()) return
    setBusy(true)
    setError(null)

    const productId = editing?.product.id ?? newId()
    const now = new Date().toISOString()

    const productRow: Product = {
      id: productId,
      shop_id: shop.id,
      name: name.trim(),
      brand: brand.trim() || null,
      category_name: categoryName.trim() || null,
      hsn_code: hsn.trim() || null,
      gst_rate: gstRate,
      tax_inclusive: taxInclusive,
      unit,
      track_serial: trackSerial,
      has_variants: variants.length > 1,
      compatible_models: compatibleModels.trim() || null,
      image_url: null,
      is_active: isActive,
      updated_at: now,
    }

    const variantRows: ProductVariant[] = variants.map((v, i) => ({
      id: v.id,
      shop_id: shop.id,
      product_id: productId,
      sku: v.sku.trim() || skuFor(v.variant_label, i),
      barcode: v.barcode.trim() || null,
      variant_label: v.variant_label.trim() || 'Default',
      purchase_price: Number(v.purchase_price) || 0,
      mrp: Number(v.mrp) || Number(v.selling_price) || 0,
      selling_price: Number(v.selling_price) || 0,
      stock_qty: Number(v.stock_qty) || 0,
      low_stock_threshold: Number(v.low_stock_threshold) || 0,
      expiry_date: v.expiry_date || null,
      is_active: true,
      updated_at: now,
    }))

    try {
      const { error: pErr } = await supabase.from('products').upsert({
        id: productRow.id,
        shop_id: productRow.shop_id,
        name: productRow.name,
        brand: productRow.brand,
        category_name: productRow.category_name,
        hsn_code: productRow.hsn_code,
        gst_rate: productRow.gst_rate,
        tax_inclusive: productRow.tax_inclusive,
        unit: productRow.unit,
        track_serial: productRow.track_serial,
        has_variants: productRow.has_variants,
        compatible_models: productRow.compatible_models,
        is_active: productRow.is_active,
      })
      if (pErr) throw pErr

      const { error: vErr } = await supabase.from('product_variants').upsert(
        variantRows.map((v) => ({
          id: v.id,
          shop_id: v.shop_id,
          product_id: v.product_id,
          sku: v.sku,
          barcode: v.barcode,
          variant_label: v.variant_label,
          purchase_price: v.purchase_price,
          mrp: v.mrp,
          selling_price: v.selling_price,
          stock_qty: v.stock_qty,
          low_stock_threshold: v.low_stock_threshold,
          expiry_date: v.expiry_date,
          is_active: v.is_active,
        })),
      )
      if (vErr) throw vErr

      // Variants removed in this edit are deactivated, never deleted — their
      // ids are referenced by historical invoice lines.
      if (editing) {
        const keep = new Set(variantRows.map((v) => v.id))
        const removed = editing.variants.filter((v) => !keep.has(v.id))
        if (removed.length) {
          await supabase
            .from('product_variants')
            .update({ is_active: false })
            .in('id', removed.map((v) => v.id))
          await db.variants.bulkPut(removed.map((v) => ({ ...v, is_active: false })))
        }
      }

      await db.products.put(productRow)
      await db.variants.bulkPut(variantRows)

      toast.success(editing ? 'Product updated' : `${productRow.name} added`)
      onSaved()
      onClose()
    } catch (e) {
      setError(friendlyError(e))
    } finally {
      setBusy(false)
    }
  }

  const showMatrix = shop?.category === 'apparel' || variants.length > 1

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? 'Edit product' : 'New product'}
      subtitle={editing ? editing.product.name : 'Details first, then prices and stock'}
      size="xl"
      footer={
        <div className="flex items-center gap-3">
          <p className="flex-1 text-xs text-slate-500">
            {variants.length} variant{variants.length === 1 ? '' : 's'} · {totalStock} in stock
          </p>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={save} loading={busy}>
            {editing ? 'Save changes' : 'Add product'}
          </Button>
        </div>
      }
    >
      {error && (
        <Alert tone="error" className="mb-3">
          {error}
        </Alert>
      )}

      <Tabs
        value={tab}
        onChange={setTab}
        className="mb-4"
        tabs={[
          { value: 'details', label: 'Details' },
          {
            value: 'variants',
            label: 'Prices & stock',
            badge: <Badge tone="indigo">{variants.length}</Badge>,
          },
        ]}
      />

      {tab === 'details' ? (
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Input
              autoFocus
              label="Product name"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              error={errors.name}
              placeholder="Cotton Round-Neck T-Shirt"
            />
            <Input
              label="Brand"
              value={brand}
              onChange={(e) => setBrand(e.target.value)}
              placeholder="Peter England"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <Input
              label="Category"
              value={categoryName}
              onChange={(e) => setCategoryName(e.target.value)}
              placeholder="T-Shirts"
              hint="Becomes a filter pill on the billing screen"
            />
            <Select
              label="Unit of measure"
              value={unit}
              onChange={(e) => setUnit(e.target.value as Unit)}
              options={UNITS.map((u) => ({ value: u, label: `${u} — ${UNIT_LABELS[u]}` }))}
              hint="kg and ltr allow decimal quantities"
            />
          </div>

          {shop?.gst_mode === 'regular_gst' && (
            <div className="grid gap-3 sm:grid-cols-2">
              <Input
                label="HSN / SAC code"
                value={hsn}
                onChange={(e) => setHsn(e.target.value.replace(/\D/g, ''))}
                error={errors.hsn}
                placeholder="6109"
                maxLength={8}
                hint="Required on GST invoices above the turnover threshold"
              />
              <Select
                label="GST rate"
                value={String(gstRate)}
                onChange={(e) => setGstRate(Number(e.target.value) as GstRate)}
                options={GST_RATES.map((r) => ({ value: String(r), label: `${r}%` }))}
              />
            </div>
          )}

          {(shop?.category === 'auto_accessories' || shop?.category === 'mobile_electronics') && (
            <Input
              label="Fits these models"
              value={compatibleModels}
              onChange={(e) => setCompatibleModels(e.target.value)}
              placeholder="Pulsar 150, Apache RTR 160, Splendor Plus"
              hint="Cashiers can search by model name at the till"
            />
          )}

          <div className="grid gap-2 sm:grid-cols-2">
            {shop?.gst_mode === 'regular_gst' && (
              <Toggle
                checked={taxInclusive}
                onChange={setTaxInclusive}
                label="Price includes GST"
                hint="Standard for MRP retail. Turn off for B2B net pricing."
              />
            )}
            <Toggle
              checked={trackSerial}
              onChange={setTrackSerial}
              label="Track IMEI / serial numbers"
              hint="Prompts for a serial on every sale"
            />
            {editing && (
              <Toggle
                checked={isActive}
                onChange={setIsActive}
                label="Active"
                hint="Inactive products are hidden from billing"
              />
            )}
          </div>

          {showMatrix && (
            <div className="rounded-xl border border-dashed border-brand-300 bg-brand-50/50 p-3">
              <p className="flex items-center gap-1.5 text-sm font-semibold text-brand-800">
                <Wand2 size={15} /> Variant matrix generator
              </p>
              <p className="mt-0.5 text-xs text-brand-700/80">
                Comma-separated. Sizes × colours become one SKU each.
              </p>
              <div className="mt-2.5 grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
                <Input
                  value={sizeInput}
                  onChange={(e) => setSizeInput(e.target.value)}
                  placeholder="S, M, L, XL"
                  label="Sizes"
                />
                <Input
                  value={colorInput}
                  onChange={(e) => setColorInput(e.target.value)}
                  placeholder="Red, Blue, Black"
                  label="Colours"
                />
                <div className="flex items-end">
                  <Button type="button" onClick={generateMatrix} icon={<Wand2 size={15} />}>
                    Generate
                  </Button>
                </div>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {errors.variants && <Alert tone="error">{errors.variants}</Alert>}

          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="table-head">
                  <th className="px-2 py-2">Variant</th>
                  <th className="px-2 py-2">SKU</th>
                  <th className="px-2 py-2">Barcode</th>
                  <th className="px-2 py-2 text-right">Cost</th>
                  <th className="px-2 py-2 text-right">MRP</th>
                  <th className="px-2 py-2 text-right">Sell ₹</th>
                  <th className="px-2 py-2 text-right">Stock</th>
                  <th className="px-2 py-2 text-right">Low at</th>
                  {shop?.category === 'supermarket' && <th className="px-2 py-2">Expiry</th>}
                  <th className="w-8" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {variants.map((v) => {
                  const margin =
                    Number(v.selling_price) && Number(v.purchase_price)
                      ? Number(v.selling_price) - Number(v.purchase_price)
                      : 0
                  return (
                    <tr key={v.id}>
                      <td className="px-2 py-1.5">
                        <input
                          value={v.variant_label}
                          onChange={(e) => updateVariant(v.id, { variant_label: e.target.value })}
                          className="w-full min-w-[130px] rounded border border-slate-200 px-2 py-1.5 text-sm focus:border-brand-500 focus:outline-none"
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <input
                          value={v.sku}
                          onChange={(e) => updateVariant(v.id, { sku: e.target.value.toUpperCase() })}
                          placeholder="auto"
                          className="w-28 rounded border border-slate-200 px-2 py-1.5 font-mono text-xs focus:border-brand-500 focus:outline-none"
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <input
                          value={v.barcode}
                          onChange={(e) => updateVariant(v.id, { barcode: e.target.value })}
                          placeholder="scan"
                          className="w-32 rounded border border-slate-200 px-2 py-1.5 font-mono text-xs focus:border-brand-500 focus:outline-none"
                        />
                      </td>
                      <NumCell value={v.purchase_price} onChange={(x) => updateVariant(v.id, { purchase_price: x })} />
                      <NumCell value={v.mrp} onChange={(x) => updateVariant(v.id, { mrp: x })} />
                      <NumCell
                        value={v.selling_price}
                        onChange={(x) => updateVariant(v.id, { selling_price: x })}
                        strong
                        hint={margin > 0 ? `+${money(margin)}` : undefined}
                      />
                      <NumCell value={v.stock_qty} onChange={(x) => updateVariant(v.id, { stock_qty: x })} />
                      <NumCell
                        value={v.low_stock_threshold}
                        onChange={(x) => updateVariant(v.id, { low_stock_threshold: x })}
                      />
                      {shop?.category === 'supermarket' && (
                        <td className="px-2 py-1.5">
                          <input
                            type="date"
                            value={v.expiry_date}
                            onChange={(e) => updateVariant(v.id, { expiry_date: e.target.value })}
                            className="w-32 rounded border border-slate-200 px-2 py-1.5 text-xs focus:border-brand-500 focus:outline-none"
                          />
                        </td>
                      )}
                      <td className="px-1">
                        {variants.length > 1 && (
                          <button
                            onClick={() => setVariants((l) => l.filter((x) => x.id !== v.id))}
                            className="rounded p-1.5 text-slate-300 hover:bg-rose-50 hover:text-rose-600"
                            aria-label="Remove variant"
                          >
                            <Trash2 size={14} />
                          </button>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          <Button
            variant="outline"
            size="sm"
            icon={<Plus size={14} />}
            onClick={() => setVariants((l) => [...l, blankVariant(`Variant ${l.length + 1}`)])}
          >
            Add variant
          </Button>

          <Alert tone="info">
            Leave the barcode blank to look items up by name or SKU. To fill it, click the field and
            scan — a USB scanner types straight into it.
          </Alert>
        </div>
      )}
    </Modal>
  )
}

function NumCell({
  value,
  onChange,
  strong,
  hint,
}: {
  value: string
  onChange: (v: string) => void
  strong?: boolean
  hint?: string
}) {
  return (
    <td className="px-2 py-1.5 text-right">
      <input
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/[^\d.]/g, ''))}
        onFocus={(e) => e.target.select()}
        inputMode="decimal"
        placeholder="0"
        className={clsx(
          'w-20 rounded border border-slate-200 px-2 py-1.5 text-right text-sm tnum focus:border-brand-500 focus:outline-none',
          strong && 'font-bold',
        )}
      />
      {hint && <div className="text-[10px] font-semibold text-emerald-600">{hint}</div>}
    </td>
  )
}

export type { CatalogItem }
