import { useEffect, useRef } from 'react'

/**
 * USB and Bluetooth barcode scanners present as keyboards: they "type" the
 * code very fast and finish with Enter. That burst is what distinguishes them
 * from a human — a person cannot hit 8 keys in 40 ms.
 *
 * Listening globally means the cashier never has to click into the search box
 * first, which is the whole point of a wedge scanner.
 */
export function useBarcodeWedge(onScan: (code: string) => void, enabled = true): void {
  const buffer = useRef('')
  const lastKeyAt = useRef(0)
  const handler = useRef(onScan)
  handler.current = onScan

  useEffect(() => {
    if (!enabled) return

    const MAX_GAP_MS = 40 // between characters of one scan
    const MIN_LENGTH = 4

    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      // A dedicated search box handles its own Enter; don't double-fire.
      if (target instanceof HTMLTextAreaElement) return

      const now = Date.now()
      if (now - lastKeyAt.current > MAX_GAP_MS) buffer.current = ''
      lastKeyAt.current = now

      if (event.key === 'Enter') {
        const code = buffer.current.trim()
        buffer.current = ''
        if (code.length >= MIN_LENGTH) {
          event.preventDefault()
          handler.current(code)
        }
        return
      }

      if (event.key.length === 1 && /[\w\-./]/.test(event.key)) {
        buffer.current += event.key
      }
    }

    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [enabled])
}
