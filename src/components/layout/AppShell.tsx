import { useEffect, useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import clsx from 'clsx'
import {
  ShoppingCart, Package, Users, ReceiptIndianRupee, ChartNoAxesColumn, Settings,
  UserCog, Menu, X, LogOut, Store, ShieldCheck, LayoutDashboard, type LucideIcon,
} from 'lucide-react'
import { useAuth, type Ability } from '@/context/AuthContext'
import { SyncBadge } from './SyncBadge'
import { Badge, Button } from '@/components/ui'
import { initials } from '@/utils/format'

interface NavItem {
  to: string
  label: string
  Icon: LucideIcon
  ability?: Ability
  /** Shown in the phone tab bar as well as the sidebar. */
  primary?: boolean
}

const NAV: NavItem[] = [
  { to: '/pos', label: 'Billing', Icon: ShoppingCart, ability: 'pos.bill', primary: true },
  { to: '/dashboard', label: 'Dashboard', Icon: LayoutDashboard, ability: 'reports.view' },
  { to: '/inventory', label: 'Inventory', Icon: Package, ability: 'inventory.view', primary: true },
  { to: '/customers', label: 'Khata', Icon: Users, ability: 'customer.create', primary: true },
  { to: '/invoices', label: 'Invoices', Icon: ReceiptIndianRupee, ability: 'invoice.viewAll', primary: true },
  { to: '/reports', label: 'GST Reports', Icon: ChartNoAxesColumn, ability: 'reports.view' },
  { to: '/staff', label: 'Staff', Icon: UserCog, ability: 'staff.manage' },
  { to: '/settings', label: 'Settings', Icon: Settings, ability: 'settings.manage' },
]

export function AppShell() {
  const { shop, member, role, can, signOut, isPlatformAdmin, isSuspended } = useAuth()
  const [menuOpen, setMenuOpen] = useState(false)
  const location = useLocation()
  const navigate = useNavigate()

  useEffect(() => {
    setMenuOpen(false)
  }, [location.pathname])

  const items = NAV.filter((n) => !n.ability || can(n.ability))
  const phoneItems = items.filter((n) => n.primary).slice(0, 4)

  const handleSignOut = async () => {
    await signOut()
    navigate('/login', { replace: true })
  }

  return (
    <div className="flex h-full min-h-screen flex-col bg-slate-100">
      {/* ---------------------------------------------------------- top bar */}
      <header className="no-print sticky top-0 z-30 flex h-14 shrink-0 items-center gap-2 border-b border-slate-200 bg-white px-3 shadow-sm sm:px-4">
        <button
          onClick={() => setMenuOpen((v) => !v)}
          className="touch-target -ml-1 rounded-lg p-2 text-slate-600 hover:bg-slate-100 lg:hidden"
          aria-label="Menu"
        >
          {menuOpen ? <X size={22} /> : <Menu size={22} />}
        </button>

        <div className="flex min-w-0 items-center gap-2.5">
          {shop?.logo_url ? (
            <img
              src={shop.logo_url}
              alt=""
              className="h-8 w-8 shrink-0 rounded-lg object-cover ring-1 ring-slate-200"
            />
          ) : (
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-600 text-white">
              <Store size={16} />
            </div>
          )}
          <div className="min-w-0">
            <p className="truncate text-sm font-bold leading-tight text-slate-900">
              {shop?.name ?? 'NERA POS'}
            </p>
            <p className="truncate text-[11px] leading-tight text-slate-500">
              {member?.full_name || '—'} · <span className="capitalize">{role}</span>
            </p>
          </div>
        </div>

        <div className="ml-auto flex items-center gap-2">
          {isSuspended && (
            <Badge tone="red" className="hidden sm:inline-flex">
              Suspended
            </Badge>
          )}
          {shop?.subscription_status === 'trial' && (
            <Badge tone="amber" className="hidden md:inline-flex">
              Trial
            </Badge>
          )}
          <span className="hidden sm:block">
            <SyncBadge />
          </span>
          <span className="sm:hidden">
            <SyncBadge compact />
          </span>
          <button
            onClick={handleSignOut}
            title="Sign out"
            className="touch-target hidden rounded-lg p-2 text-slate-500 transition hover:bg-slate-100 hover:text-rose-600 lg:block"
          >
            <LogOut size={18} />
          </button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        {/* -------------------------------------------------------- sidebar */}
        <aside
          className={clsx(
            'no-print fixed inset-y-14 left-0 z-20 w-64 shrink-0 overflow-y-auto border-r border-slate-200 bg-white transition-transform lg:static lg:inset-auto lg:translate-x-0',
            menuOpen ? 'translate-x-0 shadow-xl' : '-translate-x-full',
          )}
        >
          <nav className="flex flex-col gap-0.5 p-3">
            {items.map(({ to, label, Icon }) => (
              <NavLink
                key={to}
                to={to}
                className={({ isActive }) =>
                  clsx(
                    'flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition',
                    isActive
                      ? 'bg-brand-50 text-brand-700'
                      : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900',
                  )
                }
              >
                <Icon size={18} className="shrink-0" />
                {label}
              </NavLink>
            ))}

            {isPlatformAdmin && (
              <>
                <div className="my-2 border-t border-slate-200" />
                <NavLink
                  to="/super-admin"
                  className={({ isActive }) =>
                    clsx(
                      'flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition',
                      isActive
                        ? 'bg-violet-50 text-violet-700'
                        : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900',
                    )
                  }
                >
                  <ShieldCheck size={18} className="shrink-0" />
                  Platform Admin
                </NavLink>
              </>
            )}

            <div className="my-2 border-t border-slate-200 lg:hidden" />
            <Button
              variant="ghost"
              className="justify-start lg:hidden"
              icon={<LogOut size={18} />}
              onClick={handleSignOut}
            >
              Sign out
            </Button>
          </nav>

          <div className="px-4 pb-6 pt-2">
            <div className="rounded-lg bg-slate-50 p-3">
              <p className="flex items-center gap-2 text-xs font-semibold text-slate-600">
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-brand-600 text-[10px] font-bold text-white">
                  {initials(member?.full_name)}
                </span>
                {shop?.gst_mode === 'regular_gst'
                  ? shop.gstin ?? 'GSTIN not set'
                  : shop?.gst_mode === 'composition'
                    ? 'Composition scheme'
                    : 'Non-GST'}
              </p>
            </div>
          </div>
        </aside>

        {menuOpen && (
          <div
            className="no-print fixed inset-0 top-14 z-10 bg-slate-900/40 lg:hidden"
            onClick={() => setMenuOpen(false)}
          />
        )}

        {/* ----------------------------------------------------------- main */}
        <main className="min-w-0 flex-1 pb-16 lg:pb-0">
          <Outlet />
        </main>
      </div>

      {/* ----------------------------------------------- phone bottom tabs */}
      <nav className="no-print fixed inset-x-0 bottom-0 z-20 flex h-16 items-stretch border-t border-slate-200 bg-white lg:hidden">
        {phoneItems.map(({ to, label, Icon }) => (
          <NavLink
            key={to}
            to={to}
            className={({ isActive }) =>
              clsx(
                'flex flex-1 flex-col items-center justify-center gap-1 text-[11px] font-semibold transition',
                isActive ? 'text-brand-600' : 'text-slate-500',
              )
            }
          >
            <Icon size={20} />
            {label}
          </NavLink>
        ))}
      </nav>
    </div>
  )
}
