import { useEffect, useRef, useState } from 'react'
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode'
import { Modal, Alert, Button } from '@/components/ui'
import { Camera, SwitchCamera } from 'lucide-react'

/**
 * Camera scanning for phones and tablets that have no hardware scanner.
 *
 * The camera stream is torn down carefully on every exit path — leaving it
 * running keeps the phone's torch/indicator on and drains the battery of a
 * device that may need to last a full trading day.
 */
export function BarcodeScannerModal({
  open,
  onClose,
  onScan,
}: {
  open: boolean
  onClose: () => void
  onScan: (code: string) => void
}) {
  const elementId = useRef(`scanner-${Math.random().toString(36).slice(2)}`)
  const scannerRef = useRef<Html5Qrcode | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [cameras, setCameras] = useState<Array<{ id: string; label: string }>>([])
  const [cameraIndex, setCameraIndex] = useState(0)
  const [starting, setStarting] = useState(false)

  useEffect(() => {
    if (!open) return

    let cancelled = false
    setError(null)
    setStarting(true)

    const start = async () => {
      try {
        const devices = await Html5Qrcode.getCameras()
        if (cancelled) return
        if (devices.length === 0) {
          setError('No camera found on this device.')
          setStarting(false)
          return
        }
        setCameras(devices.map((d) => ({ id: d.id, label: d.label })))

        // Prefer the rear camera — scanning with the selfie camera is useless.
        const rear = devices.findIndex((d) => /back|rear|environment/i.test(d.label))
        const index = cameraIndex || (rear >= 0 ? rear : 0)

        const scanner = new Html5Qrcode(elementId.current, {
          formatsToSupport: [
            Html5QrcodeSupportedFormats.EAN_13,
            Html5QrcodeSupportedFormats.EAN_8,
            Html5QrcodeSupportedFormats.UPC_A,
            Html5QrcodeSupportedFormats.UPC_E,
            Html5QrcodeSupportedFormats.CODE_128,
            Html5QrcodeSupportedFormats.CODE_39,
            Html5QrcodeSupportedFormats.ITF,
            Html5QrcodeSupportedFormats.QR_CODE,
          ],
          verbose: false,
        })
        scannerRef.current = scanner

        await scanner.start(
          devices[index]?.id ?? devices[0]!.id,
          {
            fps: 12,
            // A wide, short box suits 1-D retail barcodes far better than a square.
            qrbox: (vw, vh) => ({
              width: Math.floor(Math.min(vw * 0.86, 420)),
              height: Math.floor(Math.min(vh * 0.45, 220)),
            }),
            aspectRatio: 1.4,
          },
          (decoded) => {
            // Stop first, then report: prevents a double-add from two frames.
            void scanner
              .stop()
              .catch(() => undefined)
              .finally(() => onScan(decoded.trim()))
          },
          () => {
            /* per-frame misses are normal; stay quiet */
          },
        )
        if (!cancelled) setStarting(false)
      } catch (e) {
        if (cancelled) return
        const message = (e as Error)?.message ?? String(e)
        setError(
          /permission|NotAllowed/i.test(message)
            ? 'Camera permission denied. Allow camera access in your browser settings, or use a USB scanner.'
            : /secure|https/i.test(message)
              ? 'The camera needs a secure (https) connection.'
              : message,
        )
        setStarting(false)
      }
    }

    void start()

    return () => {
      cancelled = true
      const scanner = scannerRef.current
      scannerRef.current = null
      if (scanner) {
        scanner
          .stop()
          .catch(() => undefined)
          .finally(() => {
            try {
              scanner.clear()
            } catch {
              /* already gone */
            }
          })
      }
    }
  }, [open, cameraIndex, onScan])

  const flip = () => setCameraIndex((i) => (i + 1) % Math.max(cameras.length, 1))

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Scan barcode"
      subtitle="Hold the barcode inside the frame"
      size="md"
    >
      {error ? (
        <Alert tone="error" title="Cannot start the camera">
          {error}
        </Alert>
      ) : (
        <div className="relative overflow-hidden rounded-xl bg-slate-900">
          <div id={elementId.current} className="min-h-[260px] w-full [&_video]:w-full" />
          {starting && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-sm text-white/80">
              <Camera size={28} className="animate-pulse" />
              Starting camera…
            </div>
          )}
        </div>
      )}

      <div className="mt-4 flex gap-2">
        {cameras.length > 1 && (
          <Button variant="secondary" icon={<SwitchCamera size={16} />} onClick={flip}>
            Flip camera
          </Button>
        )}
        <Button variant="secondary" block onClick={onClose}>
          Close
        </Button>
      </div>

      <p className="mt-3 text-center text-xs text-slate-500">
        A USB or Bluetooth scanner works anywhere in the app without opening this.
      </p>
    </Modal>
  )
}
