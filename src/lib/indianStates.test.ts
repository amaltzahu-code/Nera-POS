import { describe, it, expect } from 'vitest'
import { isValidGstin, stateCodeFromGstin, stateName, INDIAN_STATES } from './indianStates'

describe('isValidGstin', () => {
  it('accepts a well-formed GSTIN', () => {
    expect(isValidGstin('33AAAAA0000A1Z5')).toBe(true)
    expect(isValidGstin('  27aabcu9603r1zm  ')).toBe(true) // trimmed and upper-cased
  })

  it('rejects wrong length, bad layout or an unknown state code', () => {
    expect(isValidGstin('33AAAAA0000A1Z')).toBe(false)   // 14 chars
    expect(isValidGstin('33AAAAA0000A1X5')).toBe(false)  // 14th char must be Z
    expect(isValidGstin('99AAAAA0000A1Z5')).toBe(false)  // no state 99
    expect(isValidGstin('')).toBe(false)
  })
})

describe('stateCodeFromGstin', () => {
  it('reads the state from the first two digits', () => {
    expect(stateCodeFromGstin('33AAAAA0000A1Z5')).toBe('33')
    expect(stateCodeFromGstin('29AAAAA0000A1Z5')).toBe('29')
  })
  it('returns null when the prefix is not a real state', () => {
    expect(stateCodeFromGstin('99AAAAA0000A1Z5')).toBeNull()
    expect(stateCodeFromGstin(null)).toBeNull()
  })
})

describe('state table', () => {
  it('names every code exactly once', () => {
    const codes = INDIAN_STATES.map((s) => s.code)
    expect(new Set(codes).size).toBe(codes.length)
  })
  it('resolves names and degrades gracefully', () => {
    expect(stateName('33')).toBe('Tamil Nadu')
    expect(stateName('07')).toBe('Delhi')
    expect(stateName(null)).toBe('—')
  })
})
