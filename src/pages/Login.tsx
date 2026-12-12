import { useEffect, useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { Store, Mail, Lock, User, ArrowRight, WifiOff } from 'lucide-react'
import { useAuth } from '@/context/AuthContext'
import { friendlyError } from '@/lib/supabase'
import { Button, Input, Alert, Tabs, FullPageLoader } from '@/components/ui'
import { useOnlineStatus } from '@/hooks/useOnlineStatus'

export default function Login() {
  const { session, loading, needsOnboarding } = useAuth()
  const navigate = useNavigate()
  const online = useOnlineStatus()

  const [mode, setMode] = useState<'signin' | 'signup'>('signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [fullName, setFullName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const { signIn, signUp } = useAuth()

  useEffect(() => {
    setError(null)
    setNotice(null)
  }, [mode])

  if (loading) return <FullPageLoader message="Checking your session…" />
  if (session) return <Navigate to={needsOnboarding ? '/onboarding' : '/pos'} replace />

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setNotice(null)

    if (!email.trim() || !password) {
      setError('Enter your email and password.')
      return
    }
    if (mode === 'signup' && password.length < 6) {
      setError('Choose a password of at least 6 characters.')
      return
    }
    if (mode === 'signup' && !fullName.trim()) {
      setError('Enter your name.')
      return
    }

    setBusy(true)
    try {
      if (mode === 'signin') {
        await signIn(email, password)
        navigate('/pos', { replace: true })
      } else {
        const { confirmNeeded } = await signUp(email, password, fullName)
        if (confirmNeeded) {
          setNotice(
            'Account created. Check your email for the confirmation link, then sign in here.',
          )
          setMode('signin')
        } else {
          navigate('/onboarding', { replace: true })
        }
      }
    } catch (err) {
      setError(friendlyError(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex min-h-screen flex-col bg-slate-900 lg:flex-row">
      {/* brand side */}
      <div className="relative hidden flex-1 flex-col justify-between overflow-hidden bg-gradient-to-br from-brand-700 via-brand-600 to-violet-700 p-12 text-white lg:flex">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-white/15 backdrop-blur">
            <Store size={22} />
          </div>
          <span className="text-xl font-bold tracking-tight">NERA POS</span>
        </div>

        <div className="max-w-md">
          <h1 className="text-4xl font-bold leading-tight">
            Billing that does not stop when the internet does.
          </h1>
          <p className="mt-4 text-base leading-relaxed text-white/80">
            GST invoicing, inventory, khata credit and reports — built for apparel, grocery, mobile
            and auto-parts shops across India.
          </p>
          <ul className="mt-8 space-y-2.5 text-sm text-white/85">
            {[
              'Works fully offline, syncs the moment you reconnect',
              'CGST / SGST / IGST handled correctly, every bill',
              '58 mm, 80 mm and A4 printing built in',
              'Separate cashier logins with restricted access',
            ].map((line) => (
              <li key={line} className="flex items-start gap-2.5">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-300" />
                {line}
              </li>
            ))}
          </ul>
        </div>

        <p className="text-xs text-white/50">Install it from your browser for a full-screen till.</p>
      </div>

      {/* form side */}
      <div className="flex flex-1 items-center justify-center bg-slate-50 p-6">
        <div className="w-full max-w-sm">
          <div className="mb-6 flex items-center gap-3 lg:hidden">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand-600 text-white">
              <Store size={22} />
            </div>
            <span className="text-xl font-bold text-slate-900">NERA POS</span>
          </div>

          <h2 className="text-2xl font-bold text-slate-900">
            {mode === 'signin' ? 'Sign in' : 'Create your account'}
          </h2>
          <p className="mt-1 text-sm text-slate-500">
            {mode === 'signin'
              ? 'Shop owners and cashiers sign in here.'
              : 'You will set up your shop in the next step.'}
          </p>

          <Tabs
            className="mt-5"
            value={mode}
            onChange={setMode}
            tabs={[
              { value: 'signin', label: 'Sign in' },
              { value: 'signup', label: 'Sign up' },
            ]}
          />

          {!online && (
            <Alert tone="warning" className="mt-4">
              <span className="flex items-center gap-1.5">
                <WifiOff size={14} /> You are offline. Signing in needs a connection the first
                time; after that the app opens offline.
              </span>
            </Alert>
          )}

          {error && (
            <Alert tone="error" className="mt-4">
              {error}
            </Alert>
          )}
          {notice && (
            <Alert tone="success" className="mt-4">
              {notice}
            </Alert>
          )}

          <form onSubmit={submit} className="mt-4 space-y-3">
            {mode === 'signup' && (
              <Input
                label="Your name"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Suresh Kumar"
                autoComplete="name"
                prefix={<User size={15} />}
              />
            )}
            <Input
              label="Email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@shop.com"
              autoComplete="email"
              inputMode="email"
              prefix={<Mail size={15} />}
            />
            <Input
              label="Password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
              prefix={<Lock size={15} />}
              hint={mode === 'signup' ? 'At least 6 characters' : undefined}
            />

            <Button type="submit" size="lg" block loading={busy} icon={<ArrowRight size={18} />}>
              {mode === 'signin' ? 'Sign in' : 'Create account'}
            </Button>
          </form>

          <p className="mt-6 text-center text-xs leading-relaxed text-slate-400">
            Cashiers: ask your shop owner to add your email under Staff, then sign up here with the
            same address.
          </p>
        </div>
      </div>
    </div>
  )
}
