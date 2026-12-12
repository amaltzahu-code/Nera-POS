import { forwardRef } from 'react'
import clsx from 'clsx'
import { Search, Camera, PackageSearch, LayoutGrid } from 'lucide-react'
import { Badge, EmptyState } from '@/components/ui'
import { money, qty as fmtQty } from '@/utils/format'
import type { CatalogItem, ShopCategory } from '@/types'

/**
 * Product catalogue. The grid adapts to the trade: an apparel shop needs to
 * see size and colour at a glance, a grocery needs the unit, a mobile shop
 * needs to know a serial will be asked for, and an accessories shop needs the
 * models a part fits.
 */
export const CatalogPanel = forwardRef<
  HTMLInputElement,
  {
    items: CatalogItem[]
    query: string
    onQuery: (q: string) => void
    categories: string[]
    activeCategory: string | null
    onCategory: (c: string | null) => void
    onPick: (item: CatalogItem) => void
    onScan: () => void
    shopCategory: ShopCategory
    loading?: boolean
  }
>(function CatalogPanel(
  { items, query, onQuery, categories, activeCategory, onCategory, onPick, onScan, shopCategory, loading },
  ref,
) {
  return (
    <div className="flex h-full flex-col bg-slate-50">
      {/* search */}
      <div className="sticky top-0 z-10 border-b border-slate-200 bg-white px-3 py-2.5">
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Search
              size={16}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
            />
            <input
              ref={ref}
              value={query}
              onChange={(e) => onQuery(e.target.value)}
              placeholder={
                shopCategory === 'auto_accessories' || shopCategory === 'mobile_electronics'
                  ? 'Search name, SKU, barcode or model…'
                  : 'Search name, SKU or barcode…'
              }
              className="h-11 w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 text-sm placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/25"
              autoComplete="off"
              spellCheck={false}
            />
            <kbd className="pointer-events-none absolute right-2.5 top-1/2 hidden -translate-y-1/2 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-semibold text-slate-400 lg:block">
              F2
            </kbd>
          </div>
          <button
            onClick={onScan}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-slate-900 text-white transition hover:bg-slate-700"
            aria-label="Scan with camera"
            title="Scan with camera"
          >
            <Camera size={18} />
          </button>
        </div>

        {categories.length > 0 && (
          <div className="-mx-1 mt-2 flex gap-1.5 overflow-x-auto px-1 pb-0.5">
            <Pill active={activeCategory === null} onClick={() => onCategory(null)}>
              <LayoutGrid size={12} /> All
            </Pill>
            {categories.map((c) => (
              <Pill key={c} active={activeCategory === c} onClick={() => onCategory(c)}>
                {c}
              </Pill>
            ))}
          </div>
        )}
      </div>

      {/* grid */}
      <div className="min-h-0 flex-1 overflow-y-auto p-2.5">
        {loading ? (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="skeleton h-28" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <EmptyState
            icon={<PackageSearch size={24} />}
            title={query ? `Nothing matches “${query}”` : 'No products yet'}
            description={
              query
                ? 'Check the spelling, or scan the barcode instead.'
                : 'Add products from the Inventory screen, or import a CSV.'
            }
          />
        ) : (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
            {items.map((item) => (
              <ProductCard
                key={item.id}
                item={item}
                shopCategory={shopCategory}
                onPick={() => onPick(item)}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  )
})

function Pill({
  active,
  onClick,
  children,
}: {
  active: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      onClick={onClick}
      className={clsx(
        'flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-semibold transition',
        active
          ? 'bg-brand-600 text-white'
          : 'bg-slate-100 text-slate-600 hover:bg-slate-200',
      )}
    >
      {children}
    </button>
  )
}

function ProductCard({
  item,
  shopCategory,
  onPick,
}: {
  item: CatalogItem
  shopCategory: ShopCategory
  onPick: () => void
}) {
  const out = item.stock_qty <= 0
  const low = !out && item.low_stock_threshold > 0 && item.stock_qty <= item.low_stock_threshold
  const expiringSoon =
    item.expiry_date && new Date(item.expiry_date).getTime() - Date.now() < 30 * 86400_000

  return (
    <button
      onClick={onPick}
      className={clsx(
        'group flex min-h-[112px] flex-col rounded-xl border bg-white p-2.5 text-left shadow-sm transition',
        'hover:border-brand-400 hover:shadow-md active:scale-[0.98]',
        out ? 'border-slate-200 opacity-70' : 'border-slate-200',
      )}
    >
      <div className="flex items-start justify-between gap-1">
        <p className="line-clamp-2 text-sm font-semibold leading-tight text-slate-900">
          {item.product.name}
        </p>
        {out ? (
          <Badge tone="red">Out</Badge>
        ) : low ? (
          <Badge tone="amber">Low</Badge>
        ) : null}
      </div>

      {/* trade-specific second line */}
      <p className="mt-0.5 line-clamp-1 text-[11px] text-slate-500">
        {shopCategory === 'apparel' && item.variant_label !== 'Default'
          ? item.variant_label
          : shopCategory === 'auto_accessories' && item.product.compatible_models
            ? `Fits: ${item.product.compatible_models}`
            : shopCategory === 'mobile_electronics' && item.product.brand
              ? item.product.brand
              : (item.product.brand ?? item.sku)}
      </p>

      <div className="mt-auto flex items-end justify-between pt-2">
        <div>
          <p className="text-base font-bold tnum leading-none text-slate-900">
            {money(item.selling_price)}
          </p>
          {item.mrp > item.selling_price && (
            <p className="text-[10px] tnum text-slate-400 line-through">{money(item.mrp)}</p>
          )}
        </div>
        <div className="text-right">
          <p
            className={clsx(
              'text-[11px] font-semibold tnum',
              out ? 'text-rose-600' : low ? 'text-amber-600' : 'text-slate-400',
            )}
          >
            {fmtQty(item.stock_qty)} {item.product.unit}
          </p>
          {item.product.track_serial && (
            <p className="text-[10px] font-semibold text-brand-600">IMEI</p>
          )}
          {expiringSoon && <p className="text-[10px] font-semibold text-amber-600">Expiring</p>}
        </div>
      </div>
    </button>
  )
}
