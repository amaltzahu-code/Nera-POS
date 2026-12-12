import { supabase, withTimeout, friendlyError, isSupabaseConfigured } from '@/lib/supabase'
import { db } from '@/db/dexie'
import type { Invoice, InvoiceWithItems, PendingInvoice, SyncState } from '@/types'

/**
 * Push side of the sync: the outbox.
 *
 * A completed bill is written to Dexie *first* and printed immediately. Only
 * then does it try to reach Postgres. That ordering is the whole point — the
 * customer never waits for the network, and a bill can never be lost because
 * the upload failed.
 *
 * Every queued bill carries an `offline_temp_id`. The server's
 * sync_offline_invoice RPC is idempotent on it, so a retry after an
 * ambiguous failure (request sent, response lost) returns the number that was
 * already issued instead of billing the customer twice.
 */

export interface SyncStatus {
  state: SyncState
  pending: number
  lastSyncAt: number | null
  lastError: string | null
  /** True while a flush is in flight. */
  busy: boolean
}

type Listener = (status: SyncStatus) => void

const RETRY_BASE_MS = 5_000
const MAX_ATTEMPTS = 50

class SyncEngine {
  private listeners = new Set<Listener>()
  private status: SyncStatus = {
    state: navigator.onLine ? 'online' : 'offline',
    pending: 0,
    lastSyncAt: null,
    lastError: null,
    busy: false,
  }

  private timer: ReturnType<typeof setInterval> | null = null
  private flushing = false
  private started = false

  // -- lifecycle ------------------------------------------------------------

  start(): void {
    if (this.started) return
    this.started = true

    window.addEventListener('online', this.handleOnline)
    window.addEventListener('offline', this.handleOffline)
    document.addEventListener('visibilitychange', this.handleVisibility)

    // A slow periodic nudge catches the case where the browser believes it is
    // online but the connection is in fact a captive portal.
    this.timer = setInterval(() => void this.flush(), 30_000)

    void this.refreshCount()
    void this.flush()
  }

  stop(): void {
    if (!this.started) return
    this.started = false
    window.removeEventListener('online', this.handleOnline)
    window.removeEventListener('offline', this.handleOffline)
    document.removeEventListener('visibilitychange', this.handleVisibility)
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  private handleOnline = () => {
    this.patch({ state: 'online', lastError: null })
    void this.flush()
  }

  private handleOffline = () => {
    this.patch({ state: 'offline' })
  }

  private handleVisibility = () => {
    if (document.visibilityState === 'visible') void this.flush()
  }

  // -- subscription ---------------------------------------------------------

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn)
    fn(this.status)
    return () => this.listeners.delete(fn)
  }

  getStatus(): SyncStatus {
    return this.status
  }

  private patch(next: Partial<SyncStatus>): void {
    this.status = { ...this.status, ...next }
    for (const fn of this.listeners) fn(this.status)
  }

  private async refreshCount(): Promise<number> {
    const pending = await db.pending.count()
    this.patch({ pending })
    return pending
  }

  // -- queueing -------------------------------------------------------------

  /**
   * Put a finished bill in the outbox. Returns immediately so the receipt can
   * print; the upload happens behind it.
   */
  async enqueue(payload: InvoiceWithItems): Promise<PendingInvoice> {
    const row: PendingInvoice = {
      offline_temp_id: payload.invoice.offline_temp_id,
      shop_id: payload.invoice.shop_id,
      payload,
      attempts: 0,
      last_error: null,
      created_at: Date.now(),
    }
    await db.pending.put(row)
    await this.refreshCount()

    // Fire and forget: never block the till on this.
    void this.flush()
    return row
  }

  // -- flushing -------------------------------------------------------------

  /**
   * Try to upload every queued bill, oldest first. Ordering matters: invoice
   * numbers should follow the sequence in which the sales actually happened.
   */
  async flush(force = false): Promise<SyncStatus> {
    if (this.flushing) return this.status
    if (!isSupabaseConfigured) return this.status

    const pending = await this.refreshCount()
    if (pending === 0) {
      this.patch({
        state: navigator.onLine ? 'online' : 'offline',
        busy: false,
        lastError: null,
      })
      return this.status
    }

    if (!navigator.onLine && !force) {
      this.patch({ state: 'offline', busy: false })
      return this.status
    }

    const { data: session } = await supabase.auth.getSession()
    if (!session?.session) {
      // Signed out with work still queued — hold it until someone signs in.
      this.patch({ state: 'offline', busy: false })
      return this.status
    }

    this.flushing = true
    this.patch({ state: 'syncing', busy: true })

    const queue = await db.pending.orderBy('created_at').toArray()
    let failures = 0
    let lastError: string | null = null

    for (const row of queue) {
      // Exponential backoff on a row that keeps failing, so one poisoned bill
      // cannot burn the battery retrying every 30 seconds.
      const backoff = Math.min(RETRY_BASE_MS * 2 ** Math.min(row.attempts, 6), 10 * 60_000)
      if (row.attempts > 0 && Date.now() - row.created_at < backoff && !force) continue
      if (row.attempts >= MAX_ATTEMPTS) continue

      try {
        const result = await this.push(row)
        await db.pending.delete(row.offline_temp_id)
        if (result) await db.invoices.put(result)
      } catch (error) {
        failures++
        lastError = friendlyError(error)
        await db.pending.update(row.offline_temp_id, {
          attempts: row.attempts + 1,
          last_error: lastError,
        })
        // A network-level failure means the rest will fail too — stop early.
        if (/offline|no internet|not responding/i.test(lastError)) break
      }
    }

    this.flushing = false
    const remaining = await this.refreshCount()

    this.patch({
      state: remaining > 0 ? (navigator.onLine ? 'error' : 'offline') : 'online',
      busy: false,
      lastError: failures > 0 ? lastError : null,
      lastSyncAt: remaining < queue.length ? Date.now() : this.status.lastSyncAt,
    })

    return this.status
  }

  /** One bill, one RPC call. */
  private async push(row: PendingInvoice): Promise<Invoice | null> {
    const { invoice, items } = row.payload

    const { data, error } = await withTimeout(
      supabase.rpc('sync_offline_invoice', {
        p_invoice: {
          shop_id: invoice.shop_id,
          offline_temp_id: invoice.offline_temp_id,
          customer_id: invoice.customer_id,
          customer_name: invoice.customer_name,
          customer_phone: invoice.customer_phone,
          customer_gstin: invoice.customer_gstin,
          supply_type: invoice.supply_type,
          subtotal: invoice.subtotal,
          discount_amount: invoice.discount_amount,
          cgst_amount: invoice.cgst_amount,
          sgst_amount: invoice.sgst_amount,
          igst_amount: invoice.igst_amount,
          round_off: invoice.round_off,
          grand_total: invoice.grand_total,
          paid_amount: invoice.paid_amount,
          credit_amount: invoice.credit_amount,
          payment_mode: invoice.payment_mode,
          payment_split: invoice.payment_split ?? {},
          notes: invoice.notes,
          billed_at: invoice.billed_at,
        },
        p_items: items.map((i) => ({
          variant_id: i.variant_id,
          product_name: i.product_name,
          variant_label: i.variant_label,
          sku: i.sku,
          hsn_code: i.hsn_code,
          qty: i.qty,
          unit: i.unit,
          unit_price: i.unit_price,
          tax_inclusive: i.tax_inclusive,
          discount: i.discount,
          gst_rate: i.gst_rate,
          taxable_value: i.taxable_value,
          tax_amount: i.tax_amount,
          cgst_amount: i.cgst_amount,
          sgst_amount: i.sgst_amount,
          igst_amount: i.igst_amount,
          total: i.total,
          cost_price: i.cost_price,
          serial_numbers_sold: i.serial_numbers_sold ?? [],
        })),
      }),
      20_000,
      'sync invoice',
    )

    if (error) throw error

    const payload = data as { invoice_id: string; invoice_number: string } | null
    if (!payload) return null

    // Replace the provisional local copy with the server's authoritative one.
    const local = await db.invoices.get(invoice.offline_temp_id)
    const merged: Invoice = {
      ...(local ?? ({} as Invoice)),
      ...(invoice as unknown as Invoice),
      id: payload.invoice_id,
      invoice_number: payload.invoice_number,
      created_at: new Date().toISOString(),
    }
    if (local) await db.invoices.delete(invoice.offline_temp_id)

    return merged
  }

  /** Discard a bill that will never sync (owner action, after inspection). */
  async discard(offlineTempId: string): Promise<void> {
    await db.pending.delete(offlineTempId)
    await this.refreshCount()
  }

  async listPending(): Promise<PendingInvoice[]> {
    return db.pending.orderBy('created_at').toArray()
  }
}

export const syncEngine = new SyncEngine()
