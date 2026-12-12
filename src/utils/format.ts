/** Formatting helpers. Rupees, dates and quantities, Indian-style throughout. */

const inr = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

const inrPlain = new Intl.NumberFormat('en-IN', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

/** 123456.5 -> "₹1,23,456.50" */
export const money = (value: number | null | undefined): string => inr.format(Number(value) || 0)

/** Same grouping, no symbol — for print layouts where ₹ is in the column head. */
export const amount = (value: number | null | undefined): string =>
  inrPlain.format(Number(value) || 0)

/** Trims trailing zeros so 1.000 reads "1" but 0.250 stays "0.25". */
export function qty(value: number | null | undefined): string {
  const n = Number(value) || 0
  if (Number.isInteger(n)) return String(n)
  return String(parseFloat(n.toFixed(3)))
}

export const dateTime = (iso: string | number | Date | null | undefined): string => {
  if (!iso) return '—'
  return new Date(iso).toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  })
}

export const dateOnly = (iso: string | number | Date | null | undefined): string => {
  if (!iso) return '—'
  return new Date(iso).toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  })
}

export const timeOnly = (iso: string | number | Date | null | undefined): string => {
  if (!iso) return '—'
  return new Date(iso).toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  })
}

/** yyyy-mm-dd for <input type="date"> and range filters. */
export const toInputDate = (d: Date = new Date()): string => {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function startOfToday(): Date {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  return d
}

export function daysAgo(n: number): Date {
  const d = startOfToday()
  d.setDate(d.getDate() - n)
  return d
}

/** Normalise an Indian mobile number to its 10 digits, or null. */
export function normalisePhone(raw: string | null | undefined): string | null {
  const digits = (raw ?? '').replace(/\D/g, '')
  if (digits.length === 10) return digits
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2)
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1)
  return digits.length ? digits : null
}

/** E.164-ish form that wa.me expects: 91XXXXXXXXXX. */
export function waNumber(raw: string | null | undefined): string | null {
  const ten = normalisePhone(raw)
  return ten && ten.length === 10 ? `91${ten}` : null
}

export const initials = (name: string | null | undefined): string =>
  (name ?? '?')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('') || '?'

/** Fiscal-year label used in invoice numbers: 12 Dec 2026 -> "26-27". */
export function fyLabel(d: Date = new Date()): string {
  const y = d.getFullYear()
  const startYear = d.getMonth() + 1 >= 4 ? y : y - 1
  const two = (n: number) => String(n % 100).padStart(2, '0')
  return `${two(startYear)}-${two(startYear + 1)}`
}
