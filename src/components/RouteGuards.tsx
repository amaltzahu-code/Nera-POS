import { Navigate, useLocation } from 'react-router-dom'
import type { ReactNode } from 'react'
import { useAuth, type Ability } from '@/context/AuthContext'
import { FullPageLoader, EmptyState, Button } from '@/components/ui'
import { Lock } from 'lucide-react'

/** Signed in, attached to a shop, and allowed through. */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { session, loading, needsOnboarding, member, isPlatformAdmin } = useAuth()
  const location = useLocation()

  if (loading) return <FullPageLoader message="Opening your shop…" />
  if (!session) return <Navigate to="/login" state={{ from: location.pathname }} replace />
  if (needsOnboarding) return <Navigate to="/onboarding" replace />
  // Platform staff with no shop of their own land on the admin console.
  if (!member && isPlatformAdmin) return <Navigate to="/super-admin" replace />
  if (!member) return <Navigate to="/onboarding" replace />

  return <>{children}</>
}

/** Gate a route on a single ability, with an honest explanation if denied. */
export function RequireAbility({
  ability,
  children,
}: {
  ability: Ability
  children: ReactNode
}) {
  const { can, role } = useAuth()
  if (can(ability)) return <>{children}</>

  return (
    <div className="p-6">
      <div className="card mx-auto max-w-md">
        <EmptyState
          icon={<Lock size={24} />}
          title="Not available for your role"
          description={
            role === 'cashier'
              ? 'Cashier accounts can bill, look up stock and take khata payments. Ask the shop owner if you need more.'
              : 'You do not have permission to open this page.'
          }
          action={
            <Button variant="secondary" onClick={() => window.history.back()}>
              Go back
            </Button>
          }
        />
      </div>
    </div>
  )
}

export function RequirePlatformAdmin({ children }: { children: ReactNode }) {
  const { session, loading, isPlatformAdmin } = useAuth()
  if (loading) return <FullPageLoader />
  if (!session) return <Navigate to="/login" replace />
  if (!isPlatformAdmin) return <Navigate to="/pos" replace />
  return <>{children}</>
}
