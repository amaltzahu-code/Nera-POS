import { useState } from 'react'
import clsx from 'clsx'
import { Cloud, CloudOff, RefreshCw, TriangleAlert, Check } from 'lucide-react'
import { useSyncStatus } from '@/hooks/useSyncStatus'
import { syncEngine } from '@/services/syncEngine'
import { timeOnly } from '@/utils/format'

/**
 * The single most important piece of chrome in the app. A shopkeeper needs to
 * know, at a glance and without thinking about it, whether the money they just
 * took has reached the server.
 */
export function SyncBadge({ compact = false }: { compact?: boolean }) {
  const status = useSyncStatus()
  const [spinning, setSpinning] = useState(false)

  const syncNow = async () => {
    setSpinning(true)
    try {
      await syncEngine.flush(true)
    } finally {
      setTimeout(() => setSpinning(false), 500)
    }
  }

  const config =
    status.state === 'offline'
      ? {
          tone: 'bg-rose-50 text-rose-700 ring-rose-200',
          dot: 'bg-rose-500',
          Icon: CloudOff,
          label: 'Offline Mode',
          detail: status.pending > 0 ? `${status.pending} bill${status.pending === 1 ? '' : 's'} waiting` : 'Billing works as normal',
        }
      : status.state === 'syncing' || status.pending > 0
        ? {
            tone: 'bg-amber-50 text-amber-800 ring-amber-200',
            dot: 'bg-amber-500',
            Icon: RefreshCw,
            label: `Syncing (${status.pending})`,
            detail: status.lastError ?? 'Uploading pending bills…',
          }
        : status.state === 'error'
          ? {
              tone: 'bg-rose-50 text-rose-700 ring-rose-200',
              dot: 'bg-rose-500',
              Icon: TriangleAlert,
              label: 'Sync problem',
              detail: status.lastError ?? 'Could not reach the server',
            }
          : {
              tone: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
              dot: 'bg-emerald-500',
              Icon: Cloud,
              label: 'Online (Synced)',
              detail: status.lastSyncAt ? `Last sync ${timeOnly(status.lastSyncAt)}` : 'All bills uploaded',
            }

  if (compact) {
    return (
      <button
        onClick={syncNow}
        title={`${config.label} — ${config.detail}`}
        className={clsx('flex h-9 items-center gap-1.5 rounded-full px-2.5 ring-1 ring-inset', config.tone)}
      >
        <span className={clsx('h-2 w-2 rounded-full', config.dot, status.busy && 'animate-pulse')} />
        {status.pending > 0 && <span className="text-xs font-bold tnum">{status.pending}</span>}
      </button>
    )
  }

  return (
    <div className={clsx('flex items-center gap-2 rounded-full py-1 pl-2.5 pr-1.5 ring-1 ring-inset', config.tone)}>
      <config.Icon size={14} className={clsx(status.busy && 'animate-spin')} />
      <div className="leading-none">
        <p className="text-xs font-bold">{config.label}</p>
      </div>
      <button
        onClick={syncNow}
        disabled={status.busy}
        title="Sync now"
        className="rounded-full bg-white/70 p-1.5 transition hover:bg-white disabled:opacity-50"
      >
        {spinning && !status.busy && status.pending === 0 ? (
          <Check size={12} />
        ) : (
          <RefreshCw size={12} className={clsx((spinning || status.busy) && 'animate-spin')} />
        )}
      </button>
    </div>
  )
}
