import qrcode from 'qrcode-generator'

/**
 * Builds a UPI deep link in the NPCI-specified format. Any UPI app
 * (GPay, PhonePe, Paytm, BHIM) will read a QR encoding this string.
 *
 *   upi://pay?pa=<vpa>&pn=<payee>&am=<amount>&cu=INR&tn=<note>
 */
export function buildUpiUri(opts: {
  vpa: string
  payeeName: string
  amount?: number
  note?: string
  transactionRef?: string
}): string {
  const params = new URLSearchParams()
  params.set('pa', opts.vpa.trim())
  params.set('pn', opts.payeeName.trim().slice(0, 50))
  if (opts.amount && opts.amount > 0) params.set('am', opts.amount.toFixed(2))
  params.set('cu', 'INR')
  if (opts.transactionRef) params.set('tr', opts.transactionRef.slice(0, 35))
  if (opts.note) params.set('tn', opts.note.slice(0, 50))
  return `upi://pay?${params.toString()}`
}

/**
 * Renders a QR as an SVG path string. Done locally and synchronously so the
 * payment code still appears when the shop has no internet — which is exactly
 * when a customer is most likely to be paying by UPI from their own data.
 */
export function qrSvgPath(text: string, errorCorrection: 'L' | 'M' | 'Q' | 'H' = 'M') {
  // Type 0 lets the library pick the smallest version that fits.
  const qr = qrcode(0, errorCorrection)
  qr.addData(text)
  qr.make()

  const count = qr.getModuleCount()
  let path = ''
  for (let row = 0; row < count; row++) {
    for (let col = 0; col < count; col++) {
      if (qr.isDark(row, col)) {
        path += `M${col},${row}h1v1h-1z`
      }
    }
  }
  return { path, count }
}

/** A self-contained <svg> element for a UPI QR, ready to print. */
export function UpiQr({
  value,
  size = 128,
  className,
}: {
  value: string
  size?: number
  className?: string
}) {
  const { path, count } = qrSvgPath(value)
  const quiet = 2
  const box = count + quiet * 2
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${box} ${box}`}
      className={className}
      shapeRendering="crispEdges"
      role="img"
      aria-label="UPI payment QR code"
    >
      <rect width={box} height={box} fill="#fff" />
      <g transform={`translate(${quiet},${quiet})`} fill="#000">
        <path d={path} />
      </g>
    </svg>
  )
}
