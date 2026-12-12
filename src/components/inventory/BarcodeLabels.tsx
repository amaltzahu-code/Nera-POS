import { useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { Modal, Button, Input, Alert } from '@/components/ui'
import { money } from '@/utils/format'
import type { CatalogItem, Shop } from '@/types'

/**
 * Printable price/barcode labels.
 *
 * The barcode is drawn as Code 128-B, which encodes the full ASCII range and
 * is what nearly every retail scanner reads by default. Rendering it as SVG
 * keeps it crisp at any label size and needs no font install.
 */

// Code 128 pattern table: each entry is the bar/space widths for one symbol.
const CODE128_PATTERNS = [
  '11011001100','11001101100','11001100110','10010011000','10010001100','10001001100',
  '10011001000','10011000100','10001100100','11001001000','11001000100','11000100100',
  '10110011100','10011011100','10011001110','10111001100','10011101100','10011100110',
  '11001110010','11001011100','11001001110','11011100100','11001110100','11101101110',
  '11101001100','11100101100','11100100110','11101100100','11100110100','11100110010',
  '11011011000','11011000110','11000110110','10100011000','10001011000','10001000110',
  '10110001000','10001101000','10001100010','11010001000','11000101000','11000100010',
  '10110111000','10110001110','10001101110','10111011000','10111000110','10001110110',
  '11101110110','11010001110','11000101110','11011101000','11011100010','11011101110',
  '11101011000','11101000110','11100010110','11101101000','11101100010','11100011010',
  '11101111010','11001000010','11110001010','10100110000','10100001100','10010110000',
  '10010000110','10000101100','10000100110','10110010000','10110000100','10011010000',
  '10011000010','10000110100','10000110010','11000010010','11001010000','11110111010',
  '11000010100','10001111010','10100111100','10010111100','10010011110','10111100100',
  '10011110100','10011110010','11110100100','11110010100','11110010010','11011011110',
  '11011110110','11110110110','10101111000','10100011110','10001011110','10111101000',
  '10111100010','11110101000','11110100010','10111011110','10111101110','11101011110',
  '11110101110','11010000100','11010010000','11010011100','11000111010',
]

const START_B = 104
const STOP = '1100011101011'

/** Encode a string as Code 128-B module runs. */
function code128B(value: string): string {
  const chars = value.replace(/[^\x20-\x7E]/g, '')
  let checksum = START_B
  let bits = CODE128_PATTERNS[START_B]!

  chars.split('').forEach((ch, i) => {
    const code = ch.charCodeAt(0) - 32
    if (code < 0 || code > 94) return
    bits += CODE128_PATTERNS[code]!
    checksum += code * (i + 1)
  })

  bits += CODE128_PATTERNS[checksum % 103]!
  return bits + STOP
}

function BarcodeSvg({ value, height = 34 }: { value: string; height?: number }) {
  const bits = useMemo(() => code128B(value), [value])
  const bars: Array<{ x: number; w: number }> = []
  let x = 0
  let run = 0
  for (let i = 0; i < bits.length; i++) {
    const on = bits[i] === '1'
    if (on) {
      run++
    } else if (run > 0) {
      bars.push({ x: x - run, w: run })
      run = 0
    }
    x++
  }
  if (run > 0) bars.push({ x: x - run, w: run })

  return (
    <svg
      viewBox={`0 0 ${bits.length} ${height}`}
      width="100%"
      height={height}
      preserveAspectRatio="none"
      shapeRendering="crispEdges"
    >
      <rect width={bits.length} height={height} fill="#fff" />
      {bars.map((b, i) => (
        <rect key={i} x={b.x} y={0} width={b.w} height={height} fill="#000" />
      ))}
    </svg>
  )
}

export function BarcodeLabelsModal({
  open,
  onClose,
  items,
  shop,
}: {
  open: boolean
  onClose: () => void
  items: CatalogItem[]
  shop: Shop
}) {
  const [copies, setCopies] = useState('1')
  const perItem = Math.min(Math.max(1, Number(copies) || 1), 50)

  const labels = useMemo(
    () => items.flatMap((item) => Array.from({ length: perItem }, () => item)),
    [items, perItem],
  )

  const doPrint = () => {
    document.body.classList.add('printing-a4')
    requestAnimationFrame(() => {
      window.print()
      document.body.classList.remove('printing-a4')
    })
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Print barcode labels"
      subtitle={`${items.length} product${items.length === 1 ? '' : 's'} selected`}
      size="xl"
      footer={
        <div className="flex items-center gap-3">
          <Input
            value={copies}
            onChange={(e) => setCopies(e.target.value.replace(/\D/g, ''))}
            inputMode="numeric"
            className="w-28"
            label="Copies each"
          />
          <div className="flex-1" />
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          <Button onClick={doPrint}>Print {labels.length} labels</Button>
        </div>
      }
    >
      <Alert tone="info" className="mb-3">
        Prints on A4 sticker sheets, 4 labels across. Set your printer to 100% scale — "fit to
        page" distorts the bars and scanners will not read them.
      </Alert>

      <LabelSheet labels={labels} shop={shop} />
    </Modal>
  )
}

/**
 * The sheet is portalled straight onto <body>: the print stylesheet hides
 * every top-level node except .print-portal, and a modal is itself a
 * top-level node, so a sheet nested inside it would be hidden too.
 */
function LabelSheet({ labels, shop }: { labels: CatalogItem[]; shop: Shop }) {
  return createPortal(
    <div className="print-portal">
      <div className="print-root receipt-a4">
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(4, 1fr)',
              gap: '3mm',
            }}
          >
            {labels.map((item, i) => (
              <div
                key={`${item.id}-${i}`}
                className="avoid-break"
                style={{
                  border: '0.4px dashed #94a3b8',
                  padding: '2mm',
                  textAlign: 'center',
                  breakInside: 'avoid',
                }}
              >
                <div style={{ fontSize: 8, fontWeight: 700 }}>{shop.name}</div>
                <div
                  style={{
                    fontSize: 9,
                    lineHeight: 1.1,
                    height: '2.4em',
                    overflow: 'hidden',
                    marginTop: 1,
                  }}
                >
                  {item.product.name}
                </div>
                {item.variant_label !== 'Default' && (
                  <div style={{ fontSize: 7 }}>{item.variant_label}</div>
                )}
                <div style={{ margin: '1mm 0' }}>
                  <BarcodeSvg value={item.barcode || item.sku} height={30} />
                </div>
                <div style={{ fontSize: 7, fontFamily: 'monospace', letterSpacing: '0.04em' }}>
                  {item.barcode || item.sku}
                </div>
                <div style={{ fontSize: 11, fontWeight: 800, marginTop: '0.5mm' }}>
                  {money(item.selling_price)}
                </div>
                {item.mrp > item.selling_price && (
                  <div style={{ fontSize: 7, textDecoration: 'line-through' }}>
                    MRP {money(item.mrp)}
                  </div>
                )}
              </div>
            ))}
        </div>
      </div>
    </div>,
    document.body,
  )
}
