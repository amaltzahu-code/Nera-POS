import { useEffect, useRef, useState } from 'react'
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import clsx from 'clsx'
import {
  Store, Shirt, ShoppingBasket, Smartphone, Car, Package, ArrowRight, ArrowLeft,
  Upload, Check, Receipt, LogOut, Users, type LucideIcon,
} from 'lucide-react'
import { useAuth } from '@/context/AuthContext'
import { useToast } from '@/context/ToastContext'
import { supabase, friendlyError } from '@/lib/supabase'
import {
  Button, Input, Select, Textarea, Alert, FullPageLoader, Badge, ConfirmDialog,
} from '@/components/ui'
import { INDIAN_STATES, isValidGstin, stateCodeFromGstin } from '@/lib/indianStates'
import { normalisePhone } from '@/utils/format'
import type { GstMode, PrintFormat, ShopCategory } from '@/types'

const CATEGORIES: Array<{
  value: ShopCategory
  label: string
  Icon: LucideIcon
  blurb: string
}> = [
  { value: 'apparel', label: 'Apparel / Dress', Icon: Shirt, blurb: 'Sizes, colours, size-colour matrix' },
  { value: 'supermarket', label: 'Supermarket / Grocery', Icon: ShoppingBasket, blurb: 'Loose weight, expiry dates' },
  { value: 'mobile_electronics', label: 'Mobile & Electronics', Icon: Smartphone, blurb: 'IMEI and serial tracking' },
  { value: 'auto_accessories', label: 'Vehicle Accessories', Icon: Car, blurb: 'Search parts by vehicle model' },
  { value: 'general', label: 'Other retail', Icon: Package, blurb: 'A clean general-purpose setup' },
]

const GST_MODES: Array<{ value: GstMode; label: string; blurb: string }> = [
  { value: 'regular_gst', label: 'Regular GST', blurb: 'You charge GST and file returns. Prints a Tax Invoice.' },
  { value: 'composition', label: 'Composition scheme', blurb: 'You pay a flat rate and cannot collect GST. Prints a Bill of Supply.' },
  { value: 'non_gst', label: 'Not registered', blurb: 'Below the GST threshold. Prints a plain Retail Invoice.' },
]

export default function Onboarding() {
  const { session, loading, member, shop, refresh, signOut } = useAuth()
  const navigate = useNavigate()
  const toast = useToast()
  const fileRef = useRef<HTMLInputElement>(null)

  const [params] = useSearchParams()
  // ?new=true keeps a user who already has a shop on this page instead of
  // bouncing them, so the wizard can be opened deliberately and cancelled.
  const wantsNewShop = params.get('new') === 'true'

  const [step, setStep] = useState(0)
  const [leaving, setLeaving] = useState<'dashboard' | 'signout' | null>(null)
  const [signingOut, setSigningOut] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})

  const [name, setName] = useState('')
  const [category, setCategory] = useState<ShopCategory>('general')
  const [phone, setPhone] = useState('')
  const [address, setAddress] = useState('')
  const [stateCode, setStateCode] = useState('33')
  const [gstMode, setGstMode] = useState<GstMode>('regular_gst')
  const [gstin, setGstin] = useState('')
  const [invoicePrefix, setInvoicePrefix] = useState('INV')
  const [printFormat, setPrintFormat] = useState<PrintFormat>('80mm')
  const [upiId, setUpiId] = useState('')
  const [logoFile, setLogoFile] = useState<File | null>(null)
  const [logoPreview, setLogoPreview] = useState<string | null>(null)
  const [fullName, setFullName] = useState('')

  useEffect(() => {
    const metaName = session?.user?.user_metadata?.full_name
    if (typeof metaName === 'string' && metaName) setFullName(metaName)
  }, [session])

  // Keep the place of supply honest: a GSTIN carries its own state code.
  useEffect(() => {
    const derived = stateCodeFromGstin(gstin)
    if (derived) setStateCode(derived)
  }, [gstin])

  if (loading) return <FullPageLoader />
  if (!session) return <Navigate to="/login" replace />
  // Someone who already runs a shop only sees this page if they asked for it.
  if (member && !wantsNewShop) return <Navigate to="/pos" replace />

  const pickLogo = (file: File | null) => {
    if (!file) return
    if (file.size > 2 * 1024 * 1024) {
      toast.error('Logo must be under 2 MB.')
      return
    }
    setLogoFile(file)
    setLogoPreview(URL.createObjectURL(file))
  }

  const validateStep = (which: number): boolean => {
    const next: Record<string, string> = {}
    if (which === 0) {
      if (name.trim().length < 2) next.name = 'Enter your shop name'
      if (!fullName.trim()) next.fullName = 'Enter your name'
    }
    if (which === 1) {
      const p = normalisePhone(phone)
      if (phone.trim() && (!p || p.length !== 10)) next.phone = 'Enter a 10-digit mobile number'
      if (!stateCode) next.stateCode = 'Select your state'
    }
    if (which === 2) {
      if (gstMode === 'regular_gst') {
        if (!gstin.trim()) next.gstin = 'A regular GST shop needs a GSTIN'
        else if (!isValidGstin(gstin)) next.gstin = 'That GSTIN does not look right'
      }
      if (!/^[A-Z0-9/-]{1,10}$/i.test(invoicePrefix.trim())) {
        next.invoicePrefix = 'Letters, digits, - and / only'
      }
    }
    setErrors(next)
    return Object.keys(next).length === 0
  }

  const next = () => {
    if (!validateStep(step)) return
    setStep((s) => Math.min(s + 1, 3))
  }

  const submit = async () => {
    if (!validateStep(2)) return
    setBusy(true)
    setError(null)

    try {
      let logoUrl: string | null = null

      if (logoFile) {
        // A failed logo upload must not block the shop being created.
        try {
          const ext = logoFile.name.split('.').pop() ?? 'png'
          const path = `${session.user.id}/${Date.now()}.${ext}`
          const { error: upErr } = await supabase.storage
            .from('shop-logos')
            .upload(path, logoFile, { upsert: true, cacheControl: '31536000' })
          if (upErr) throw upErr
          logoUrl = supabase.storage.from('shop-logos').getPublicUrl(path).data.publicUrl
        } catch {
          toast.error('Could not upload the logo — you can add it later in Settings.')
        }
      }

      const { error: rpcError } = await supabase.rpc('create_shop', {
        p_shop: {
          name: name.trim(),
          category,
          gst_mode: gstMode,
          gstin: gstMode === 'regular_gst' ? gstin.trim().toUpperCase() : null,
          state_code: stateCode,
          address: address.trim() || null,
          phone: normalisePhone(phone),
          email: session.user.email ?? null,
          logo_url: logoUrl,
          upi_id: upiId.trim() || null,
          invoice_prefix: invoicePrefix.trim().toUpperCase(),
          print_format: printFormat,
          full_name: fullName.trim(),
        },
      })
      if (rpcError) throw rpcError

      await refresh()
      toast.success(`${name.trim()} is ready`)
      navigate('/pos', { replace: true })
    } catch (e) {
      setError(friendlyError(e))
    } finally {
      setBusy(false)
    }
  }

  // Anything typed is worth one confirmation before it is thrown away.
  const dirty = Boolean(
    name.trim() || address.trim() || gstin.trim() || phone.trim() || logoFile,
  )

  const goDashboard = () => navigate('/pos', { replace: true })

  const doSignOut = async () => {
    setSigningOut(true)
    try {
      await signOut()
      navigate('/login', { replace: true })
    } catch (e) {
      setError(friendlyError(e))
      setLeaving(null)
    } finally {
      setSigningOut(false)
    }
  }

  const requestLeave = (to: 'dashboard' | 'signout') => {
    if (!dirty) {
      if (to === 'dashboard') goDashboard()
      else void doSignOut()
      return
    }
    setLeaving(to)
  }

  const escapeHatches = (
    // Nobody is ever stranded here: a user who already runs a shop can go back
    // to it, and a fresh signup who landed on the wrong account can sign out.
    // Without the second one this page is a dead end -- the router sends
    // shop-less users here, and /login sends them straight back.
    <div className="mb-5 flex items-center justify-between gap-3">
      {member ? (
        <Button
          variant="ghost"
          size="sm"
          icon={<ArrowLeft size={15} />}
          onClick={() => requestLeave('dashboard')}
          disabled={busy}
        >
          Back to {shop?.name ?? 'dashboard'}
        </Button>
      ) : (
        <span className="truncate text-xs text-slate-400">
          Signed in as {session.user.email}
        </span>
      )}

      <Button
        variant="ghost"
        size="sm"
        icon={<LogOut size={15} />}
        onClick={() => requestLeave('signout')}
        disabled={busy}
        loading={signingOut}
        className="shrink-0 text-slate-500 hover:text-rose-600"
      >
        Sign out
      </Button>
    </div>
  )

  const leaveDialog = (
    <ConfirmDialog
      open={leaving !== null}
      title={leaving === 'signout' ? 'Sign out?' : 'Leave setup?'}
      message={
        leaving === 'signout'
          ? 'You have started filling in this form. Signing out will discard it.'
          : 'You have started filling in this form. Going back will discard it.'
      }
      confirmLabel={leaving === 'signout' ? 'Sign out' : 'Discard and go back'}
      busy={signingOut}
      onConfirm={() => {
        if (leaving === 'signout') void doSignOut()
        else goDashboard()
      }}
      onCancel={() => setLeaving(null)}
    />
  )

  // A second shop is not something this account can create yet -- create_shop()
  // refuses it outright. Saying so here is kinder than letting someone fill in
  // four steps and meet a server error on the last one.
  if (member) {
    return (
      <div className="min-h-screen bg-slate-100 py-6 sm:py-10">
        <div className="mx-auto w-full max-w-2xl px-4">
          {escapeHatches}
          <div className="card p-5 sm:p-6">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand-600 text-white">
              <Store size={22} />
            </div>
            <h1 className="mt-4 text-xl font-bold text-slate-900">
              You already run {shop?.name ?? 'a shop'}
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              One account is tied to one shop at the moment, so this wizard has
              nothing to set up for you. Nothing has been changed.
            </p>

            <div className="mt-5 space-y-2">
              <div className="flex gap-3 rounded-lg border border-slate-200 p-3">
                <Users size={18} className="mt-0.5 shrink-0 text-slate-400" />
                <div>
                  <p className="text-sm font-semibold text-slate-900">
                    Want someone else billing in this shop?
                  </p>
                  <p className="text-xs text-slate-500">
                    Add them under Staff — they sign up with their own email and you
                    give them a cashier login.
                  </p>
                </div>
              </div>
              <div className="flex gap-3 rounded-lg border border-slate-200 p-3">
                <Store size={18} className="mt-0.5 shrink-0 text-slate-400" />
                <div>
                  <p className="text-sm font-semibold text-slate-900">
                    Running a genuinely separate second shop?
                  </p>
                  <p className="text-xs text-slate-500">
                    Sign out and sign up again with a different email address. Each
                    shop then keeps its own stock, bills and numbering.
                  </p>
                </div>
              </div>
            </div>

            <div className="mt-5 flex gap-2">
              <Button block icon={<ArrowLeft size={16} />} onClick={() => requestLeave('dashboard')}>
                Back to {shop?.name ?? 'my shop'}
              </Button>
              <Button
                variant="secondary"
                icon={<LogOut size={16} />}
                onClick={() => requestLeave('signout')}
                loading={signingOut}
              >
                Sign out
              </Button>
            </div>
          </div>
        </div>
        {leaveDialog}
      </div>
    )
  }

  const steps = ['Your shop', 'Contact', 'Tax & billing', 'Finish']

  return (
    <div className="min-h-screen bg-slate-100 py-6 sm:py-10">
      <div className="mx-auto w-full max-w-2xl px-4">
        {escapeHatches}

        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand-600 text-white">
            <Store size={22} />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900">Set up your shop</h1>
            <p className="text-sm text-slate-500">This takes under a minute.</p>
          </div>
        </div>

        {/* stepper */}
        <ol className="mb-5 flex items-center gap-1.5">
          {steps.map((label, i) => (
            <li key={label} className="flex flex-1 items-center gap-1.5">
              <div
                className={clsx(
                  'flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold transition',
                  i < step
                    ? 'bg-emerald-500 text-white'
                    : i === step
                      ? 'bg-brand-600 text-white'
                      : 'bg-slate-200 text-slate-500',
                )}
              >
                {i < step ? <Check size={14} /> : i + 1}
              </div>
              <span
                className={clsx(
                  'hidden text-xs font-semibold sm:block',
                  i === step ? 'text-slate-900' : 'text-slate-400',
                )}
              >
                {label}
              </span>
              {i < steps.length - 1 && <div className="h-px flex-1 bg-slate-300" />}
            </li>
          ))}
        </ol>

        <div className="card p-5 sm:p-6">
          {error && (
            <Alert tone="error" className="mb-4">
              {error}
            </Alert>
          )}

          {/* ----------------------------------------------- step 0 */}
          {step === 0 && (
            <div className="space-y-4">
              <Input
                autoFocus
                label="Shop name"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                error={errors.name}
                placeholder="Sri Lakshmi Textiles"
              />
              <Input
                label="Your name"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                error={errors.fullName}
                placeholder="Suresh Kumar"
                hint="Printed on bills you make"
              />

              <div>
                <p className="label-base">What do you sell?</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {CATEGORIES.map(({ value, label, Icon, blurb }) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => setCategory(value)}
                      className={clsx(
                        'flex items-start gap-3 rounded-xl border-2 p-3 text-left transition',
                        category === value
                          ? 'border-brand-600 bg-brand-50'
                          : 'border-slate-200 hover:border-slate-300',
                      )}
                    >
                      <Icon
                        size={20}
                        className={clsx('mt-0.5 shrink-0', category === value ? 'text-brand-600' : 'text-slate-400')}
                      />
                      <span className="min-w-0">
                        <span className="block text-sm font-semibold text-slate-900">{label}</span>
                        <span className="block text-xs leading-snug text-slate-500">{blurb}</span>
                      </span>
                    </button>
                  ))}
                </div>
                <p className="mt-2 text-xs text-slate-500">
                  This only tunes the layout — every feature stays available.
                </p>
              </div>
            </div>
          )}

          {/* ----------------------------------------------- step 1 */}
          {step === 1 && (
            <div className="space-y-4">
              <Input
                autoFocus
                label="Shop phone"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                error={errors.phone}
                prefix="+91"
                inputMode="numeric"
                placeholder="9876543210"
                hint="Printed on every receipt"
              />
              <Textarea
                label="Address"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                rows={3}
                placeholder="12, Gandhi Road, Coimbatore — 641001"
              />
              <Select
                label="State"
                required
                value={stateCode}
                onChange={(e) => setStateCode(e.target.value)}
                error={errors.stateCode}
                options={INDIAN_STATES.map((s) => ({ value: s.code, label: `${s.name} (${s.code})` }))}
                hint="Decides CGST+SGST versus IGST on every bill"
              />

              <div>
                <p className="label-base">Shop logo</p>
                <div className="flex items-center gap-3">
                  {logoPreview ? (
                    <img
                      src={logoPreview}
                      alt="Logo preview"
                      className="h-16 w-16 rounded-xl object-cover ring-1 ring-slate-200"
                    />
                  ) : (
                    <div className="flex h-16 w-16 items-center justify-center rounded-xl bg-slate-100 text-slate-400">
                      <Store size={22} />
                    </div>
                  )}
                  <div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      icon={<Upload size={14} />}
                      onClick={() => fileRef.current?.click()}
                    >
                      {logoFile ? 'Change' : 'Upload'}
                    </Button>
                    <p className="mt-1 text-xs text-slate-500">PNG or JPG, under 2 MB</p>
                  </div>
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={(e) => pickLogo(e.target.files?.[0] ?? null)}
                  />
                </div>
              </div>
            </div>
          )}

          {/* ----------------------------------------------- step 2 */}
          {step === 2 && (
            <div className="space-y-4">
              <div>
                <p className="label-base">Tax status</p>
                <div className="space-y-2">
                  {GST_MODES.map(({ value, label, blurb }) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => setGstMode(value)}
                      className={clsx(
                        'flex w-full items-start gap-3 rounded-xl border-2 p-3 text-left transition',
                        gstMode === value
                          ? 'border-brand-600 bg-brand-50'
                          : 'border-slate-200 hover:border-slate-300',
                      )}
                    >
                      <span
                        className={clsx(
                          'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2',
                          gstMode === value ? 'border-brand-600' : 'border-slate-300',
                        )}
                      >
                        {gstMode === value && <span className="h-2 w-2 rounded-full bg-brand-600" />}
                      </span>
                      <span>
                        <span className="block text-sm font-semibold text-slate-900">{label}</span>
                        <span className="block text-xs leading-snug text-slate-500">{blurb}</span>
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              {gstMode === 'regular_gst' && (
                <Input
                  label="GSTIN"
                  required
                  value={gstin}
                  onChange={(e) => setGstin(e.target.value.toUpperCase())}
                  error={errors.gstin}
                  placeholder="33AAAAA0000A1Z5"
                  maxLength={15}
                  hint="15 characters. The first two set your state automatically."
                />
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                <Input
                  label="Invoice prefix"
                  value={invoicePrefix}
                  onChange={(e) => setInvoicePrefix(e.target.value.toUpperCase())}
                  error={errors.invoicePrefix}
                  placeholder="INV"
                  maxLength={10}
                  hint={`Bills will read ${invoicePrefix || 'INV'}/26-27/0001`}
                />
                <Input
                  label="UPI ID (optional)"
                  value={upiId}
                  onChange={(e) => setUpiId(e.target.value)}
                  placeholder="shopname@okaxis"
                  hint="Shows a payment QR at checkout"
                />
              </div>

              <div>
                <p className="label-base">Default receipt size</p>
                <div className="grid grid-cols-3 gap-2">
                  {(['58mm', '80mm', 'a4'] as PrintFormat[]).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setPrintFormat(f)}
                      className={clsx(
                        'flex flex-col items-center gap-1 rounded-xl border-2 py-3 transition',
                        printFormat === f
                          ? 'border-brand-600 bg-brand-50 text-brand-700'
                          : 'border-slate-200 text-slate-600 hover:border-slate-300',
                      )}
                    >
                      <Receipt size={18} />
                      <span className="text-sm font-semibold">
                        {f === 'a4' ? 'A4 Sheet' : f.replace('mm', ' mm')}
                      </span>
                      <span className="text-[10px] text-slate-500">
                        {f === '58mm' ? 'Small thermal' : f === '80mm' ? 'Standard thermal' : 'Full invoice'}
                      </span>
                    </button>
                  ))}
                </div>
                <p className="mt-2 text-xs text-slate-500">You can print any size on any bill later.</p>
              </div>
            </div>
          )}

          {/* ----------------------------------------------- step 3 */}
          {step === 3 && (
            <div className="space-y-4">
              <Alert tone="success" title="Ready to go">
                Check the details below, then create your shop.
              </Alert>
              <dl className="divide-y divide-slate-100 text-sm">
                <Row label="Shop" value={name} />
                <Row label="Type" value={CATEGORIES.find((c) => c.value === category)?.label ?? ''} />
                <Row label="Owner" value={fullName} />
                <Row label="Phone" value={normalisePhone(phone) ?? '—'} />
                <Row
                  label="State"
                  value={INDIAN_STATES.find((s) => s.code === stateCode)?.name ?? '—'}
                />
                <Row
                  label="Tax"
                  value={
                    <span className="flex items-center gap-2">
                      {GST_MODES.find((g) => g.value === gstMode)?.label}
                      {gstMode === 'regular_gst' && gstin && <Badge tone="indigo">{gstin}</Badge>}
                    </span>
                  }
                />
                <Row label="Invoice numbers" value={`${invoicePrefix}/26-27/0001`} />
                <Row
                  label="Receipt"
                  value={printFormat === 'a4' ? 'A4 sheet' : printFormat.replace('mm', ' mm thermal')}
                />
              </dl>
            </div>
          )}

          {/* nav */}
          <div className="mt-6 flex gap-2">
            {step > 0 && (
              <Button
                variant="secondary"
                icon={<ArrowLeft size={16} />}
                onClick={() => setStep((s) => s - 1)}
                disabled={busy}
              >
                Back
              </Button>
            )}
            {step < 3 ? (
              <Button block icon={<ArrowRight size={16} />} onClick={next}>
                Continue
              </Button>
            ) : (
              <Button block size="lg" onClick={submit} loading={busy} icon={<Check size={18} />}>
                Create my shop
              </Button>
            )}
          </div>
        </div>
      </div>

      {leaveDialog}
    </div>
  )
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2.5">
      <dt className="text-slate-500">{label}</dt>
      <dd className="text-right font-semibold text-slate-900">{value}</dd>
    </div>
  )
}
