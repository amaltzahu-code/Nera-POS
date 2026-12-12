import { useCallback, useEffect, useState } from 'react'
import clsx from 'clsx'
import { UserPlus, Shield, ShieldCheck, UserRound, Power, Mail } from 'lucide-react'
import { useAuth } from '@/context/AuthContext'
import { useToast } from '@/context/ToastContext'
import { supabase, withTimeout, friendlyError } from '@/lib/supabase'
import {
  Button, Input, Select, Badge, EmptyState, Modal, Alert, ConfirmDialog, FullPageLoader,
} from '@/components/ui'
import { dateOnly } from '@/utils/format'
import type { Role, ShopMember } from '@/types'

const ROLE_INFO: Record<Role, { label: string; tone: 'indigo' | 'blue' | 'slate'; blurb: string }> = {
  owner: {
    label: 'Owner',
    tone: 'indigo',
    blurb: 'Everything, including staff and settings.',
  },
  admin: {
    label: 'Admin',
    tone: 'blue',
    blurb: 'Everything except transferring ownership.',
  },
  cashier: {
    label: 'Cashier',
    tone: 'slate',
    blurb: 'Billing, stock lookup and khata payments only. No settings, no history, no margins.',
  },
}

export default function Staff() {
  const { shop, member, user } = useAuth()
  const toast = useToast()

  const [members, setMembers] = useState<ShopMember[]>([])
  const [loading, setLoading] = useState(true)
  const [addOpen, setAddOpen] = useState(false)
  const [toggling, setToggling] = useState<ShopMember | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    if (!shop) return
    setLoading(true)
    try {
      const { data, error } = await withTimeout(
        supabase
          .from('shop_members')
          .select('*')
          .eq('shop_id', shop.id)
          .order('created_at'),
        12_000,
        'staff',
      )
      if (error) throw error
      setMembers((data ?? []) as ShopMember[])
    } catch (e) {
      toast.error(friendlyError(e))
    } finally {
      setLoading(false)
    }
  }, [shop, toast])

  useEffect(() => {
    void load()
  }, [load])

  const toggleActive = async () => {
    if (!toggling) return
    setBusy(true)
    try {
      const { error } = await supabase
        .from('shop_members')
        .update({ is_active: !toggling.is_active })
        .eq('id', toggling.id)
      if (error) throw error
      toast.success(
        toggling.is_active
          ? `${toggling.full_name} can no longer sign in to this shop`
          : `${toggling.full_name} reactivated`,
      )
      setToggling(null)
      await load()
    } catch (e) {
      toast.error(friendlyError(e))
    } finally {
      setBusy(false)
    }
  }

  const changeRole = async (target: ShopMember, role: Role) => {
    try {
      const { error } = await supabase.from('shop_members').update({ role }).eq('id', target.id)
      if (error) throw error
      toast.success(`${target.full_name} is now ${ROLE_INFO[role].label.toLowerCase()}`)
      await load()
    } catch (e) {
      toast.error(friendlyError(e))
    }
  }

  if (!shop) return null
  if (loading) return <FullPageLoader message="Loading staff…" />

  const isOwner = member?.role === 'owner'

  return (
    <div className="p-3 sm:p-4 lg:p-6">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-bold text-slate-900">Staff</h1>
          <p className="text-sm text-slate-500">Who can sign in to {shop.name}</p>
        </div>
        <Button size="sm" icon={<UserPlus size={15} />} onClick={() => setAddOpen(true)}>
          Add staff
        </Button>
      </div>

      <Alert tone="info" className="mb-4" title="How to add a cashier">
        Ask them to sign up at this app's address with their own email and password first. Then add
        that same email here. They will only ever see the billing screen.
      </Alert>

      <div className="card overflow-hidden">
        {members.length === 0 ? (
          <EmptyState title="No staff yet" description="It is just you." />
        ) : (
          <ul className="divide-y divide-slate-100">
            {members.map((m) => {
              const isMe = m.user_id === user?.id
              const info = ROLE_INFO[m.role]
              return (
                <li
                  key={m.id}
                  className={clsx('flex flex-wrap items-center gap-3 px-4 py-3', !m.is_active && 'opacity-60')}
                >
                  <span
                    className={clsx(
                      'flex h-10 w-10 shrink-0 items-center justify-center rounded-full',
                      m.role === 'owner'
                        ? 'bg-brand-100 text-brand-700'
                        : m.role === 'admin'
                          ? 'bg-sky-100 text-sky-700'
                          : 'bg-slate-100 text-slate-500',
                    )}
                  >
                    {m.role === 'owner' ? (
                      <ShieldCheck size={18} />
                    ) : m.role === 'admin' ? (
                      <Shield size={18} />
                    ) : (
                      <UserRound size={18} />
                    )}
                  </span>

                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-1.5 font-semibold text-slate-900">
                      {m.full_name || 'Unnamed'}
                      {isMe && <Badge tone="green">You</Badge>}
                      {!m.is_active && <Badge tone="red">Disabled</Badge>}
                    </p>
                    <p className="text-xs text-slate-500">
                      {info.blurb} · Added {dateOnly(m.created_at)}
                    </p>
                  </div>

                  <Badge tone={info.tone}>{info.label}</Badge>

                  {isOwner && !isMe && m.role !== 'owner' && (
                    <div className="flex items-center gap-1.5">
                      <Select
                        value={m.role}
                        onChange={(e) => void changeRole(m, e.target.value as Role)}
                        options={[
                          { value: 'cashier', label: 'Cashier' },
                          { value: 'admin', label: 'Admin' },
                        ]}
                        className="w-32"
                      />
                      <button
                        onClick={() => setToggling(m)}
                        title={m.is_active ? 'Disable' : 'Enable'}
                        className={clsx(
                          'rounded-lg p-2 transition',
                          m.is_active
                            ? 'text-slate-400 hover:bg-rose-50 hover:text-rose-600'
                            : 'text-emerald-600 hover:bg-emerald-50',
                        )}
                      >
                        <Power size={16} />
                      </button>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </div>

      <AddStaffModal
        open={addOpen}
        shopId={shop.id}
        onClose={() => setAddOpen(false)}
        onAdded={() => {
          setAddOpen(false)
          void load()
        }}
      />

      <ConfirmDialog
        open={Boolean(toggling)}
        title={toggling?.is_active ? `Disable ${toggling.full_name}?` : `Enable ${toggling?.full_name}?`}
        message={
          toggling?.is_active
            ? 'They will be signed out of this shop and cannot bill until you enable them again. Their past bills stay in your records.'
            : 'They will be able to sign in and bill again.'
        }
        confirmLabel={toggling?.is_active ? 'Disable' : 'Enable'}
        tone={toggling?.is_active ? 'danger' : 'primary'}
        busy={busy}
        onConfirm={toggleActive}
        onCancel={() => setToggling(null)}
      />
    </div>
  )
}

function AddStaffModal({
  open,
  onClose,
  onAdded,
  shopId,
}: {
  open: boolean
  onClose: () => void
  onAdded: () => void
  shopId: string
}) {
  const toast = useToast()
  const [email, setEmail] = useState('')
  const [fullName, setFullName] = useState('')
  const [role, setRole] = useState<Role>('cashier')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) {
      setEmail('')
      setFullName('')
      setRole('cashier')
      setError(null)
    }
  }, [open])

  const submit = async () => {
    if (!email.trim() || !fullName.trim()) {
      setError('Enter their name and email.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const { error: rpcError } = await supabase.rpc('add_staff_by_email', {
        p_shop_id: shopId,
        p_email: email.trim().toLowerCase(),
        p_full_name: fullName.trim(),
        p_role: role,
      })
      if (rpcError) throw rpcError
      toast.success(`${fullName.trim()} added as ${role}`)
      onAdded()
    } catch (e) {
      setError(friendlyError(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add staff"
      subtitle="They must have signed up with this email already"
      size="md"
      footer={
        <div className="flex gap-2">
          <Button variant="secondary" block onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button block onClick={submit} loading={busy}>
            Add to shop
          </Button>
        </div>
      }
    >
      {error && (
        <Alert tone="error" className="mb-3">
          {error}
        </Alert>
      )}
      <div className="space-y-3">
        <Input
          autoFocus
          label="Their name"
          required
          value={fullName}
          onChange={(e) => setFullName(e.target.value)}
          placeholder="Priya R"
          hint="Printed on the bills they make"
        />
        <Input
          label="Their email"
          required
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="priya@example.com"
          prefix={<Mail size={15} />}
          inputMode="email"
        />
        <Select
          label="Role"
          value={role}
          onChange={(e) => setRole(e.target.value as Role)}
          options={[
            { value: 'cashier', label: 'Cashier — billing only' },
            { value: 'admin', label: 'Admin — full access' },
          ]}
          hint={ROLE_INFO[role].blurb}
        />
      </div>
    </Modal>
  )
}
