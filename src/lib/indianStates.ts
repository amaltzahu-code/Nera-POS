/**
 * GST state codes — the first two digits of every GSTIN, and what decides
 * whether a supply is intra-state (CGST+SGST) or inter-state (IGST).
 */
export interface IndianState {
  code: string
  name: string
  abbr: string
}

export const INDIAN_STATES: IndianState[] = [
  { code: '01', name: 'Jammu and Kashmir', abbr: 'JK' },
  { code: '02', name: 'Himachal Pradesh', abbr: 'HP' },
  { code: '03', name: 'Punjab', abbr: 'PB' },
  { code: '04', name: 'Chandigarh', abbr: 'CH' },
  { code: '05', name: 'Uttarakhand', abbr: 'UK' },
  { code: '06', name: 'Haryana', abbr: 'HR' },
  { code: '07', name: 'Delhi', abbr: 'DL' },
  { code: '08', name: 'Rajasthan', abbr: 'RJ' },
  { code: '09', name: 'Uttar Pradesh', abbr: 'UP' },
  { code: '10', name: 'Bihar', abbr: 'BR' },
  { code: '11', name: 'Sikkim', abbr: 'SK' },
  { code: '12', name: 'Arunachal Pradesh', abbr: 'AR' },
  { code: '13', name: 'Nagaland', abbr: 'NL' },
  { code: '14', name: 'Manipur', abbr: 'MN' },
  { code: '15', name: 'Mizoram', abbr: 'MZ' },
  { code: '16', name: 'Tripura', abbr: 'TR' },
  { code: '17', name: 'Meghalaya', abbr: 'ML' },
  { code: '18', name: 'Assam', abbr: 'AS' },
  { code: '19', name: 'West Bengal', abbr: 'WB' },
  { code: '20', name: 'Jharkhand', abbr: 'JH' },
  { code: '21', name: 'Odisha', abbr: 'OD' },
  { code: '22', name: 'Chhattisgarh', abbr: 'CG' },
  { code: '23', name: 'Madhya Pradesh', abbr: 'MP' },
  { code: '24', name: 'Gujarat', abbr: 'GJ' },
  { code: '26', name: 'Dadra and Nagar Haveli and Daman and Diu', abbr: 'DH' },
  { code: '27', name: 'Maharashtra', abbr: 'MH' },
  { code: '29', name: 'Karnataka', abbr: 'KA' },
  { code: '30', name: 'Goa', abbr: 'GA' },
  { code: '31', name: 'Lakshadweep', abbr: 'LD' },
  { code: '32', name: 'Kerala', abbr: 'KL' },
  { code: '33', name: 'Tamil Nadu', abbr: 'TN' },
  { code: '34', name: 'Puducherry', abbr: 'PY' },
  { code: '35', name: 'Andaman and Nicobar Islands', abbr: 'AN' },
  { code: '36', name: 'Telangana', abbr: 'TS' },
  { code: '37', name: 'Andhra Pradesh', abbr: 'AP' },
  { code: '38', name: 'Ladakh', abbr: 'LA' },
  { code: '97', name: 'Other Territory', abbr: 'OT' },
]

const BY_CODE = new Map(INDIAN_STATES.map((s) => [s.code, s]))

export const stateName = (code: string | null | undefined): string =>
  (code && BY_CODE.get(code)?.name) || '—'

export const stateAbbr = (code: string | null | undefined): string =>
  (code && BY_CODE.get(code)?.abbr) || ''

/**
 * Structural GSTIN check: 2-digit state code, 10-char PAN, entity digit,
 * literal 'Z', then a checksum character. This is the format test only — it
 * does not verify the number exists on the GST portal.
 */
export function isValidGstin(gstin: string): boolean {
  const value = (gstin || '').trim().toUpperCase()
  if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/.test(value)) return false
  return BY_CODE.has(value.slice(0, 2))
}

/** The state code embedded in a GSTIN, or null if the number is malformed. */
export function stateCodeFromGstin(gstin: string | null | undefined): string | null {
  const value = (gstin || '').trim()
  if (value.length < 2) return null
  const code = value.slice(0, 2)
  return BY_CODE.has(code) ? code : null
}
