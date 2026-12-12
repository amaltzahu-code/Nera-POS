import type { GstRate, Unit } from '@/types'

/**
 * Unit and tax-slab normalisation for imported data.
 *
 * Both `products.unit` and `products.gst_rate` are guarded by CHECK
 * constraints in Postgres. Anything the database has not been told about is
 * rejected outright, and a CSV written by a real shop is full of such values:
 * `Meter`, `Nos.`, `PCS`, `Pieces`, `kgs`. Letting those through means the
 * import dies mid-way with a constraint violation that names a column but not
 * the row, which is useless to the person holding the spreadsheet.
 *
 * So values are mapped here, once, before anything reaches Dexie or Supabase.
 */

/** The canonical set. Must stay identical to the CHECK constraint in schema.sql. */
export const UNITS: readonly Unit[] = [
  'pcs', 'kg', 'gm', 'ltr', 'ml', 'mtr', 'box', 'pair', 'set',
] as const

export const UNIT_LABELS: Record<Unit, string> = {
  pcs: 'Pieces',
  kg: 'Kilograms',
  gm: 'Grams',
  ltr: 'Litres',
  ml: 'Millilitres',
  mtr: 'Metres',
  box: 'Box / Packet',
  pair: 'Pairs',
  set: 'Sets',
}

/**
 * Everything a shopkeeper might reasonably type, mapped to what the database
 * accepts. Keys are already lower-cased and stripped of punctuation.
 */
const UNIT_ALIASES: Record<string, Unit> = {
  // pieces — by far the most common, and the safest default
  pcs: 'pcs', pc: 'pcs', piece: 'pcs', pieces: 'pcs',
  nos: 'pcs', no: 'pcs', num: 'pcs', qty: 'pcs',
  unit: 'pcs', units: 'pcs', each: 'pcs', ea: 'pcs', item: 'pcs', items: 'pcs',

  // length
  mtr: 'mtr', mtrs: 'mtr', m: 'mtr',
  meter: 'mtr', meters: 'mtr', metre: 'mtr', metres: 'mtr',

  // weight
  kg: 'kg', kgs: 'kg', kilo: 'kg', kilos: 'kg', kilogram: 'kg', kilograms: 'kg',
  gm: 'gm', gms: 'gm', g: 'gm', gr: 'gm', gram: 'gm', grams: 'gm', gramme: 'gm',

  // volume
  ltr: 'ltr', ltrs: 'ltr', lt: 'ltr', l: 'ltr',
  liter: 'ltr', litre: 'ltr', liters: 'ltr', litres: 'ltr',
  ml: 'ml', mls: 'ml', milliliter: 'ml', millilitre: 'ml',
  milliliters: 'ml', millilitres: 'ml',

  // packaging
  box: 'box', boxes: 'box', bx: 'box',
  pkt: 'box', pkts: 'box', packet: 'box', packets: 'box',
  pack: 'box', packs: 'box', carton: 'box', ctn: 'box', case: 'box',

  // multiples
  pair: 'pair', pairs: 'pair', pr: 'pair', prs: 'pair',
  set: 'set', sets: 'set',
}

export interface NormalisedUnit {
  unit: Unit
  /** The cleaned-up input, for showing the person what they wrote. */
  input: string
  /** True when the stored value differs from what was typed. */
  changed: boolean
  /** False when the input was not understood and `pcs` was assumed. */
  recognised: boolean
}

/** Lower-case, trim, drop trailing dots and collapse inner whitespace. */
function clean(raw: string | null | undefined): string {
  return (raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[.\s]+$/g, '')
    .replace(/\s+/g, ' ')
}

/**
 * Map one unit value onto the canonical set.
 *
 * An unrecognised value falls back to `pcs` rather than failing the row: a
 * wrong unit is a label the owner can correct in seconds, whereas a refused
 * import leaves them with no catalogue at all. The caller is told via
 * `recognised` so it can show what happened before anything is written.
 */
export function describeUnit(raw: string | null | undefined): NormalisedUnit {
  const input = clean(raw)

  if (input === '') {
    return { unit: 'pcs', input: '', changed: false, recognised: true }
  }

  const direct = UNIT_ALIASES[input]
  if (direct) {
    return { unit: direct, input, changed: direct !== input, recognised: true }
  }

  // "12 pcs", "pcs." and "kg/kgs" all carry a usable token.
  const token = input.split(/[^a-z]+/).filter(Boolean).pop()
  if (token && UNIT_ALIASES[token]) {
    return { unit: UNIT_ALIASES[token], input, changed: true, recognised: true }
  }

  return { unit: 'pcs', input, changed: true, recognised: false }
}

/** The common case: give me a unit the database will accept. */
export const normalizeUnit = (raw: string | null | undefined): Unit => describeUnit(raw).unit

/** Spelling alias, for callers that prefer British English. */
export const normaliseUnit = normalizeUnit

// ---------------------------------------------------------------------------
// GST slabs — the same problem, the same CHECK constraint, the same crash.
// ---------------------------------------------------------------------------

/** Must stay identical to the CHECK constraint in schema.sql. */
export const GST_RATES: readonly GstRate[] = [0, 0.25, 3, 5, 12, 18, 28] as const

export interface NormalisedRate {
  rate: GstRate
  input: string
  changed: boolean
  recognised: boolean
}

/**
 * Snap a tax rate onto a real GST slab.
 *
 * There is no such thing as a 7% or 10% slab, so a CSV carrying one is a typo
 * or a figure from another country. Snapping to the nearest legal slab and
 * saying so in the preview is better than defaulting to 0, which would quietly
 * undercharge tax on every sale of that product.
 */
export function describeGstRate(raw: string | number | null | undefined): NormalisedRate {
  const input = String(raw ?? '').trim()

  if (input === '') return { rate: 0, input: '', changed: false, recognised: true }

  const value = Number(input.replace(/[%\s]/g, ''))
  if (!Number.isFinite(value)) {
    return { rate: 0, input, changed: true, recognised: false }
  }

  if ((GST_RATES as readonly number[]).includes(value)) {
    return { rate: value as GstRate, input, changed: false, recognised: true }
  }

  const nearest = GST_RATES.reduce((best, slab) =>
    Math.abs(slab - value) < Math.abs(best - value) ? slab : best,
  )
  return { rate: nearest, input, changed: true, recognised: false }
}

export const normalizeGstRate = (raw: string | number | null | undefined): GstRate =>
  describeGstRate(raw).rate

/** Shopkeeper-facing note about what an import will do to a row. */
export function unitImportNote(u: NormalisedUnit): string | null {
  if (!u.recognised) return `“${u.input}” not recognised — importing as pcs`
  if (u.changed) return `${u.input} → ${u.unit}`
  return null
}

export function rateImportNote(r: NormalisedRate): string | null {
  if (!r.recognised && r.input) return `${r.input}% is not a GST slab — using ${r.rate}%`
  if (r.changed) return `${r.input} → ${r.rate}%`
  return null
}
