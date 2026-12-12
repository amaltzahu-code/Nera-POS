/**
 * A stable per-browser identifier. It is the device half of every
 * offline_temp_id, which is what keeps two tills from minting the same
 * idempotency key while they are both offline.
 */
const KEY = 'nera-pos-device-id'

function randomId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID().replace(/-/g, '').slice(0, 12)
  }
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4)
}

export function getDeviceId(): string {
  try {
    let id = localStorage.getItem(KEY)
    if (!id) {
      id = randomId()
      localStorage.setItem(KEY, id)
    }
    return id
  } catch {
    // Private browsing with storage blocked — fall back to a per-session id.
    return randomId()
  }
}

/** `OFF-<device>-<timestamp>-<rand>` — unique across devices and reloads. */
export function newOfflineTempId(): string {
  return `OFF-${getDeviceId()}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
}

export function newId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID()
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}
