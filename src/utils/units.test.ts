import { describe, it, expect } from 'vitest'
import {
  UNITS, GST_RATES, normalizeUnit, describeUnit, normalizeGstRate, describeGstRate,
  unitImportNote, rateImportNote,
} from './units'

describe('normalizeUnit — the aliases a real CSV contains', () => {
  it('maps length', () => {
    for (const raw of ['meter', 'meters', 'metre', 'metres', 'm', 'mtrs', 'mtr']) {
      expect(normalizeUnit(raw)).toBe('mtr')
    }
  })

  it('maps pieces, including the Indian "nos"', () => {
    for (const raw of ['piece', 'pieces', 'pc', 'pcs', 'nos', 'no', 'unit', 'units', 'each']) {
      expect(normalizeUnit(raw)).toBe('pcs')
    }
  })

  it('maps weight', () => {
    for (const raw of ['kilogram', 'kilograms', 'kgs', 'kg', 'kilo']) {
      expect(normalizeUnit(raw)).toBe('kg')
    }
    for (const raw of ['gram', 'grams', 'g', 'gms', 'gm']) {
      expect(normalizeUnit(raw)).toBe('gm')
    }
  })

  it('maps volume', () => {
    for (const raw of ['liter', 'litre', 'liters', 'litres', 'l', 'ltr', 'lt']) {
      expect(normalizeUnit(raw)).toBe('ltr')
    }
    for (const raw of ['ml', 'mls', 'millilitre', 'milliliters']) {
      expect(normalizeUnit(raw)).toBe('ml')
    }
  })

  it('maps packaging', () => {
    for (const raw of ['boxes', 'pkt', 'packet', 'pack', 'carton', 'box']) {
      expect(normalizeUnit(raw)).toBe('box')
    }
  })

  it('maps multiples', () => {
    expect(normalizeUnit('sets')).toBe('set')
    expect(normalizeUnit('set')).toBe('set')
    expect(normalizeUnit('pairs')).toBe('pair')
    expect(normalizeUnit('pair')).toBe('pair')
  })

  it('ignores case, padding and trailing punctuation', () => {
    expect(normalizeUnit('  KG  ')).toBe('kg')
    expect(normalizeUnit('Nos.')).toBe('pcs')
    expect(normalizeUnit('PIECES')).toBe('pcs')
    expect(normalizeUnit('Mtr.')).toBe('mtr')
  })

  it('recovers a usable token from a messy cell', () => {
    expect(normalizeUnit('12 pcs')).toBe('pcs')
    expect(normalizeUnit('per kg')).toBe('kg')
  })

  it('falls back to pcs for blank or unknown input, without throwing', () => {
    expect(normalizeUnit('')).toBe('pcs')
    expect(normalizeUnit('   ')).toBe('pcs')
    expect(normalizeUnit(null)).toBe('pcs')
    expect(normalizeUnit(undefined)).toBe('pcs')
    expect(normalizeUnit('widgets')).toBe('pcs')
    expect(normalizeUnit('🙂')).toBe('pcs')
  })

  it('only ever returns a value the database will accept', () => {
    const inputs = ['meter', 'nos', 'KGS', '', 'rubbish', 'pairs', 'pkt', '12 pcs', null]
    for (const raw of inputs) {
      expect(UNITS).toContain(normalizeUnit(raw))
    }
  })
})

describe('describeUnit — what the preview shows', () => {
  it('reports an untouched value as unchanged', () => {
    expect(describeUnit('kg')).toMatchObject({ unit: 'kg', changed: false, recognised: true })
  })

  it('reports a rewritten value', () => {
    expect(describeUnit('Meters')).toMatchObject({ unit: 'mtr', changed: true, recognised: true })
    expect(unitImportNote(describeUnit('Meters'))).toBe('meters → mtr')
  })

  it('flags a value it did not understand', () => {
    const d = describeUnit('widgets')
    expect(d).toMatchObject({ unit: 'pcs', recognised: false })
    expect(unitImportNote(d)).toBe('“widgets” not recognised — importing as pcs')
  })

  it('says nothing about a blank cell', () => {
    expect(unitImportNote(describeUnit(''))).toBeNull()
  })
})

describe('normalizeGstRate', () => {
  it('passes every real slab through untouched', () => {
    for (const slab of GST_RATES) {
      expect(normalizeGstRate(String(slab))).toBe(slab)
      expect(describeGstRate(String(slab)).changed).toBe(false)
    }
  })

  it('tolerates a percent sign and padding', () => {
    expect(normalizeGstRate(' 18% ')).toBe(18)
    expect(normalizeGstRate('5 %')).toBe(5)
  })

  it('snaps an impossible rate to the nearest slab and flags it', () => {
    expect(normalizeGstRate('7')).toBe(5)
    expect(normalizeGstRate('10')).toBe(12)
    expect(normalizeGstRate('20')).toBe(18)
    expect(describeGstRate('7').recognised).toBe(false)
    expect(rateImportNote(describeGstRate('7'))).toBe('7% is not a GST slab — using 5%')
  })

  it('treats a blank cell as zero-rated, quietly', () => {
    expect(normalizeGstRate('')).toBe(0)
    expect(describeGstRate('').changed).toBe(false)
    expect(rateImportNote(describeGstRate(''))).toBeNull()
  })

  it('does not crash on nonsense', () => {
    expect(normalizeGstRate('abc')).toBe(0)
    expect(normalizeGstRate(null)).toBe(0)
    expect(GST_RATES).toContain(normalizeGstRate('nonsense'))
  })
})
