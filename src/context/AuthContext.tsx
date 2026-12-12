import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import type { Session, User } from '@supabase/supabase-js'
import { supabase, withTimeout, isSupabaseConfigured } from '@/lib/supabase'
import { db, clearShopData, getMeta, setMeta } from '@/db/dexie'
import { pullShopData } from '@/services/dataSync'
import { syncEngine } from '@/services/syncEngine'
import type { Role, Shop, ShopMember } from '@/types'

interface AuthValue {
  session: Session | null
  user: User | null
  member: ShopMember | null
  shop: Shop | null
  role: Role | null
  isPlatformAdmin: boolean
  /** Still working out who this is. Show a splash, not a redirect. */
  loading: boolean
  /** Signed in, but not attached to any shop yet -> onboarding. */
  needsOnboarding: boolean
  /** Shop frozen by the platform owner. */
  isSuspended: boolean
  can: (ability: Ability) => boolean
  refresh: () => Promise<void>
  refreshShop: () => Promise<void>
  signIn: (email: string, password: string) => Promise<void>
  signUp: (email: string, password: string, fullName: string) => Promise<{ confirmNeeded: boolean }>
  signOut: () => Promise<void>
}

/**
 * Abilities, not roles, at the call site. A cashier may ring up a sale and add
 * a customer; everything that touches money after the fact, stock levels,
 * margins or settings is owner/admin only.
 */
export type Ability =
  | 'pos.bill'
  | 'pos.discount'
  | 'customer.create'
  | 'customer.payment'
  | 'customer.manage'
  | 'inventory.view'
  | 'inventory.manage'
  | 'invoice.viewAll'
  | 'invoice.cancel'
  | 'reports.view'
  | 'margins.view'
  | 'settings.manage'
  | 'staff.manage'

const ABILITIES: Record<Role, Ability[]> = {
  owner: [
    'pos.bill', 'pos.discount', 'customer.create', 'customer.payment', 'customer.manage',
    'inventory.view', 'inventory.manage', 'invoice.viewAll', 'invoice.cancel',
    'reports.view', 'margins.view', 'settings.manage', 'staff.manage',
  ],
  admin: [
    'pos.bill', 'pos.discount', 'customer.create', 'customer.payment', 'customer.manage',
    'inventory.view', 'inventory.manage', 'invoice.viewAll', 'invoice.cancel',
    'reports.view', 'margins.view', 'settings.manage', 'staff.manage',
  ],
  // Deliberately short. A cashier bills, looks up stock and takes a khata
  // payment — nothing that would let them quietly rewrite the day's takings.
  cashier: ['pos.bill', 'pos.discount', 'customer.create', 'customer.payment', 'inventory.view'],
}

const AuthContext = createContext<AuthValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [member, setMember] = useState<ShopMember | null>(null)
  const [shop, setShop] = useState<Shop | null>(null)
  const [isPlatformAdmin, setIsPlatformAdmin] = useState(false)
  const [loading, setLoading] = useState(true)
  const [resolved, setResolved] = useState(false)
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  /**
   * Work out which shop this user belongs to. Tries the network first, then
   * falls back to whatever the device already knows — a cashier opening the
   * till in a basement with no signal still gets straight to the POS screen.
   */
  const loadProfile = useCallback(async (uid: string) => {
    let memberRow: ShopMember | null = null
    let shopRow: Shop | null = null
    let platformAdmin = false

    try {
      const { data, error } = await withTimeout(
        supabase
          .from('shop_members')
          .select('*')
          .eq('user_id', uid)
          .eq('is_active', true)
          .order('created_at', { ascending: true })
          .limit(1),
        10_000,
        'load membership',
      )
      if (error) throw error
      memberRow = (data?.[0] as ShopMember | undefined) ?? null

      if (memberRow) {
        const { data: shopData, error: shopErr } = await withTimeout(
          supabase.from('shops').select('*').eq('id', memberRow.shop_id).single(),
          10_000,
          'load shop',
        )
        if (shopErr) throw shopErr
        shopRow = shopData as Shop

        await db.members.put(memberRow)
        await db.shops.put(shopRow)
        await setMeta('activeMemberId', memberRow.id)
        await setMeta('activeShopId', shopRow.id)
      } else {
        // Confirmed by the server: this account has no shop.
        await setMeta('activeMemberId', null)
        await setMeta('activeShopId', null)
      }

      const { data: adminRow } = await withTimeout(
        supabase.from('platform_admins').select('user_id').eq('user_id', uid).maybeSingle(),
        8000,
        'platform admin check',
      )
      platformAdmin = Boolean(adminRow)
      await setMeta('isPlatformAdmin', platformAdmin)
    } catch {
      // Offline (or the server is slow): fall back to the cached identity.
      const memberId = await getMeta<string | null>('activeMemberId', null)
      const shopId = await getMeta<string | null>('activeShopId', null)
      if (memberId) memberRow = (await db.members.get(memberId)) ?? null
      if (shopId) shopRow = (await db.shops.get(shopId)) ?? null
      platformAdmin = await getMeta<boolean>('isPlatformAdmin', false)
    }

    if (!mounted.current) return
    setMember(memberRow)
    setShop(shopRow)
    setIsPlatformAdmin(platformAdmin)

    // Warm the mirror in the background — never block the first paint on it.
    if (shopRow && navigator.onLine) {
      void pullShopData(shopRow.id).catch(() => {
        /* cached data stays good enough */
      })
    }
  }, [])

  const refresh = useCallback(async () => {
    const { data } = await supabase.auth.getSession()
    const next = data.session ?? null
    setSession(next)
    if (next?.user) {
      await loadProfile(next.user.id)
    } else {
      setMember(null)
      setShop(null)
      setIsPlatformAdmin(false)
    }
  }, [loadProfile])

  const refreshShop = useCallback(async () => {
    if (!shop) return
    try {
      const { data } = await withTimeout(
        supabase.from('shops').select('*').eq('id', shop.id).single(),
        10_000,
        'refresh shop',
      )
      if (data) {
        setShop(data as Shop)
        await db.shops.put(data as Shop)
      }
    } catch {
      /* keep the cached shop */
    }
  }, [shop])

  // -- bootstrap -------------------------------------------------------------
  useEffect(() => {
    if (!isSupabaseConfigured) {
      setLoading(false)
      setResolved(true)
      return
    }

    let active = true

    void (async () => {
      const { data } = await supabase.auth.getSession()
      if (!active) return
      const next = data.session ?? null
      setSession(next)
      if (next?.user) await loadProfile(next.user.id)
      if (!active) return
      setLoading(false)
      setResolved(true)
    })()

    const { data: listener } = supabase.auth.onAuthStateChange((event, next) => {
      if (!active) return
      setSession(next ?? null)

      if (event === 'SIGNED_OUT') {
        setMember(null)
        setShop(null)
        setIsPlatformAdmin(false)
        return
      }
      // TOKEN_REFRESHED fires often; re-reading the profile each time would
      // hammer the database for no reason.
      if (event === 'SIGNED_IN' && next?.user) {
        void loadProfile(next.user.id)
      }
    })

    return () => {
      active = false
      listener.subscription.unsubscribe()
    }
  }, [loadProfile])

  // The outbox runs for as long as somebody is signed in.
  useEffect(() => {
    if (session) syncEngine.start()
    return () => syncEngine.stop()
  }, [session])

  // -- auth actions ----------------------------------------------------------
  const signIn = useCallback(async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({
      email: email.trim().toLowerCase(),
      password,
    })
    if (error) throw error
  }, [])

  const signUp = useCallback(async (email: string, password: string, fullName: string) => {
    const { data, error } = await supabase.auth.signUp({
      email: email.trim().toLowerCase(),
      password,
      options: { data: { full_name: fullName.trim() } },
    })
    if (error) throw error
    // No session back means the project has email confirmation switched on.
    return { confirmNeeded: !data.session }
  }, [])

  const signOut = useCallback(async () => {
    // Unsynced bills survive this; see clearShopData.
    await supabase.auth.signOut()
    await clearShopData()
    setMember(null)
    setShop(null)
    setIsPlatformAdmin(false)
  }, [])

  const role = member?.role ?? null

  const can = useCallback(
    (ability: Ability) => {
      if (!role) return false
      if (shop?.subscription_status === 'suspended') {
        // A frozen shop is read-only: history and settings stay reachable so
        // the owner can sort the subscription out, but nothing new is sold.
        const readOnly: Ability[] = ['inventory.view', 'invoice.viewAll', 'reports.view', 'settings.manage', 'margins.view']
        return readOnly.includes(ability) && ABILITIES[role].includes(ability)
      }
      return ABILITIES[role].includes(ability)
    },
    [role, shop?.subscription_status],
  )

  const value = useMemo<AuthValue>(
    () => ({
      session,
      user: session?.user ?? null,
      member,
      shop,
      role,
      isPlatformAdmin,
      loading: loading || !resolved,
      needsOnboarding: Boolean(session) && resolved && !member && !isPlatformAdmin,
      isSuspended: shop?.subscription_status === 'suspended',
      can,
      refresh,
      refreshShop,
      signIn,
      signUp,
      signOut,
    }),
    [session, member, shop, role, isPlatformAdmin, loading, resolved, can, refresh, refreshShop, signIn, signUp, signOut],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>')
  return ctx
}
