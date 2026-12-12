import { useEffect, useRef } from 'react'

export type HotkeyMap = Record<string, (event: KeyboardEvent) => void>

/**
 * Keyboard-first billing. Desktop tills are driven almost entirely from the
 * keyboard, so F-keys must work even while focus is inside the search box —
 * but plain letters must not, or typing a product name would fire shortcuts.
 */
export function useHotkeys(map: HotkeyMap, enabled = true): void {
  const ref = useRef(map)
  ref.current = map

  useEffect(() => {
    if (!enabled) return

    const handler = (event: KeyboardEvent) => {
      const parts: string[] = []
      if (event.ctrlKey || event.metaKey) parts.push('ctrl')
      if (event.altKey) parts.push('alt')
      if (event.shiftKey && event.key.length > 1) parts.push('shift')
      parts.push(event.key.length === 1 ? event.key.toLowerCase() : event.key)
      const combo = parts.join('+')

      const fn = ref.current[combo]
      if (!fn) return

      const target = event.target as HTMLElement | null
      const typing =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        target?.isContentEditable

      // Function keys and Escape are global; everything else yields to typing.
      const isGlobalKey = /^F\d{1,2}$/.test(event.key) || event.key === 'Escape' || event.ctrlKey || event.metaKey
      if (typing && !isGlobalKey) return

      event.preventDefault()
      fn(event)
    }

    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [enabled])
}
