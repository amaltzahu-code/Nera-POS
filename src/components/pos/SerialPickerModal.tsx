import { useEffect, useMemo, useState } from 'react'
import clsx from 'clsx'
import { ScanBarcode, Check, Plus } from 'lucide-react'
import { Modal, Button, Input, Alert, Badge, EmptyState } from '@/components/ui'
import { availableSerials } from '@/services/catalog'

/**
 * IMEI / serial capture for phones, batteries and anything else tracked per
 * unit. The list comes from stock, but a free-typed serial is allowed too —
 * shops frequently sell a unit that was never entered, and refusing the sale
 * is worse than recording an unknown serial.
 */
export function SerialPickerModal({
  open,
  onClose,
  onConfirm,
  variantId,
  productName,
  required,
  initial = [],
}: {
  open: boolean
  onClose: () => void
  onConfirm: (serials: string[]) => void
  variantId: string
  productName: string
  /** How many units are being sold — that many serials are wanted. */
  required: number
  initial?: string[]
}) {
  const [stock, setStock] = useState<string[]>([])
  const [chosen, setChosen] = useState<string[]>(initial)
  const [typed, setTyped] = useState('')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!open) return
    setChosen(initial)
    setTyped('')
    setLoading(true)
    void availableSerials(variantId).then((rows) => {
      setStock(rows)
      setLoading(false)
    })
    // `initial` is a fresh array each render; keying on the id is enough.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, variantId])

  const filtered = useMemo(() => {
    const q = typed.trim().toLowerCase()
    return q ? stock.filter((s) => s.toLowerCase().includes(q)) : stock
  }, [stock, typed])

  const toggle = (serial: string) => {
    setChosen((list) =>
      list.includes(serial)
        ? list.filter((s) => s !== serial)
        : list.length >= required
          ? // Replace the oldest pick rather than silently ignoring the tap.
            [...list.slice(1), serial]
          : [...list, serial],
    )
  }

  const addTyped = () => {
    const value = typed.trim()
    if (!value || chosen.includes(value)) return
    setChosen((list) => (list.length >= required ? [...list.slice(1), value] : [...list, value]))
    setTyped('')
  }

  const complete = chosen.length === required

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Select IMEI / Serial"
      subtitle={`${productName} — ${required} unit${required === 1 ? '' : 's'}`}
      size="md"
      footer={
        <div className="flex items-center gap-3">
          <p className="flex-1 text-sm text-slate-600">
            Selected <strong>{chosen.length}</strong> of {required}
          </p>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => onConfirm(chosen)} disabled={chosen.length === 0}>
            {complete ? 'Add to bill' : 'Add anyway'}
          </Button>
        </div>
      }
    >
      <Input
        autoFocus
        value={typed}
        onChange={(e) => setTyped(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            // A scanned serial that matches stock selects it; otherwise it is
            // added as a free entry.
            const exact = stock.find((s) => s.toLowerCase() === typed.trim().toLowerCase())
            if (exact) {
              toggle(exact)
              setTyped('')
            } else {
              addTyped()
            }
          }
        }}
        placeholder="Scan or type the IMEI / serial"
        prefix={<ScanBarcode size={15} />}
        hint="Scan with a USB scanner, or type and press Enter"
      />

      {chosen.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {chosen.map((s) => (
            <Badge key={s} tone="indigo">
              {s}
              <button
                onClick={() => setChosen((list) => list.filter((x) => x !== s))}
                className="ml-0.5 text-brand-500 hover:text-brand-800"
              >
                ×
              </button>
            </Badge>
          ))}
        </div>
      )}

      <div className="mt-4">
        <p className="label-base">In stock</p>
        {loading ? (
          <div className="space-y-1.5">
            {[0, 1, 2].map((i) => (
              <div key={i} className="skeleton h-10" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <EmptyState
            title={stock.length === 0 ? 'No serials recorded' : 'No match'}
            description={
              stock.length === 0
                ? 'Type the serial above to record it with this sale.'
                : 'Type it above to add it anyway.'
            }
            action={
              typed.trim() ? (
                <Button size="sm" icon={<Plus size={14} />} onClick={addTyped}>
                  Add “{typed.trim()}”
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div className="max-h-[36vh] space-y-1 overflow-y-auto">
            {filtered.map((serial) => {
              const picked = chosen.includes(serial)
              return (
                <button
                  key={serial}
                  onClick={() => toggle(serial)}
                  className={clsx(
                    'flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2.5 text-left font-mono text-sm transition',
                    picked
                      ? 'border-brand-500 bg-brand-50 text-brand-800'
                      : 'border-slate-200 text-slate-700 hover:border-slate-300',
                  )}
                >
                  {serial}
                  {picked && <Check size={16} className="text-brand-600" />}
                </button>
              )
            })}
          </div>
        )}
      </div>

      {!complete && chosen.length > 0 && (
        <Alert tone="warning" className="mt-3">
          You are selling {required} unit{required === 1 ? '' : 's'} but have picked{' '}
          {chosen.length}. The bill will record only what you select.
        </Alert>
      )}
    </Modal>
  )
}
