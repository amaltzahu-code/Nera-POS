import { useEffect, useState } from 'react'
import { syncEngine, type SyncStatus } from '@/services/syncEngine'

/** Live view of the outbox, for the status badge in the top bar. */
export function useSyncStatus(): SyncStatus {
  const [status, setStatus] = useState<SyncStatus>(syncEngine.getStatus())
  useEffect(() => syncEngine.subscribe(setStatus), [])
  return status
}
