import { describe, it, expect } from 'vitest'
import { toCsv, parseCsv } from './csv'

describe('toCsv', () => {
  it('quotes commas, quotes and newlines', () => {
    const csv = toCsv([{ name: 'Shirt, Red', note: 'He said "hi"', addr: 'line1\nline2' }])
    expect(csv).toBe('name,note,addr\r\n"Shirt, Red","He said ""hi""","line1\nline2"')
  })

  it('renders empty values as blanks, not "null"', () => {
    expect(toCsv([{ a: null, b: undefined, c: 0 }])).toBe('a,b,c\r\n,,0')
  })

  it('honours an explicit header order', () => {
    expect(toCsv([{ b: 2, a: 1 }], ['a', 'b'])).toBe('a,b\r\n1,2')
  })
})

describe('parseCsv', () => {
  it('round-trips a quoted export', () => {
    const rows = [{ name: 'Shirt, Red', price: '499' }]
    expect(parseCsv(toCsv(rows))).toEqual(rows)
  })

  it('reads fields containing embedded newlines', () => {
    const parsed = parseCsv('a,b\r\n"one\ntwo",three')
    expect(parsed).toEqual([{ a: 'one\ntwo', b: 'three' }])
  })

  it('strips a UTF-8 BOM written for Excel', () => {
    expect(parseCsv('\uFEFFsku,qty\r\nABC,3')).toEqual([{ sku: 'ABC', qty: '3' }])
  })

  it('skips blank lines and pads short rows', () => {
    expect(parseCsv('a,b,c\n1,2\n\n4,5,6')).toEqual([
      { a: '1', b: '2', c: '' },
      { a: '4', b: '5', c: '6' },
    ])
  })

  it('returns nothing for an empty file', () => {
    expect(parseCsv('')).toEqual([])
  })
})
