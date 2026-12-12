import { describe, it, expect, vi, beforeEach, beforeAll, afterAll } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import type { Role, Shop, ShopMember } from '@/types'

/**
 * The wizard is the one screen a user can be routed *into* without having asked
 * for it: RequireAuth sends every shop-less account here, and /login sends them
 * straight back. If this page has no way out, the account is unusable and the
 * only fix is clearing browser storage. These tests exist to keep an exit on
 * the page.
 */

vi.mock('@/lib/supabase', () => ({
  supabase: { rpc: vi.fn(), storage: { from: () => ({ upload: vi.fn() }) } },
  friendlyError: (e: unknown) => String(e),
  isSupabaseConfigured: true,
}))

vi.mock('@/context/ToastContext', () => ({
  useToast: () => ({ show: vi.fn(), success: vi.fn(), error: vi.fn() }),
}))

const authState = {
  session: { user: { id: 'u1', email: 'owner@shop.com', user_metadata: {} } },
  loading: false,
  member: null as ShopMember | null,
  shop: null as Shop | null,
  refresh: vi.fn(),
  signOut: vi.fn(),
}

vi.mock('@/context/AuthContext', () => ({
  useAuth: () => authState,
}))

const { default: Onboarding } = await import('./Onboarding')

// react-router calls useLayoutEffect, which React warns about under
// renderToStaticMarkup. The warning is about hydration, which these tests do
// not do, so it is noise that would hide a real failure.
const realError = console.error
beforeAll(() => {
  console.error = (...args: unknown[]) => {
    if (typeof args[0] === 'string' && args[0].includes('useLayoutEffect does nothing')) return
    realError(...(args as []))
  }
})
afterAll(() => {
  console.error = realError
})

const render = (path = '/onboarding') =>
  renderToStaticMarkup(
    <MemoryRouter initialEntries={[path]}>
      <Onboarding />
    </MemoryRouter>,
  )

const asMember = (role: Role = 'owner') => {
  authState.member = { id: 'm1', shop_id: 's1', user_id: 'u1', full_name: 'Suresh',
    phone: null, role, is_active: true, created_at: '' }
  authState.shop = { id: 's1', name: 'Sri Lakshmi Textiles' } as Shop
}

beforeEach(() => {
  authState.member = null
  authState.shop = null
})

describe('a new signup with no shop', () => {
  it('is offered a way out of the wizard', () => {
    const html = render()
    expect(html).toContain('Sign out')
  })

  it('is told which account it is signed in as, so a wrong login is obvious', () => {
    expect(render()).toContain('owner@shop.com')
  })

  it('still gets the wizard itself', () => {
    const html = render()
    expect(html).toContain('Set up your shop')
    expect(html).toContain('Shop name')
  })

  it('is not offered a back link it cannot use', () => {
    expect(render()).not.toContain('Back to')
  })
})

describe('a user who already runs a shop', () => {
  it('is redirected away when it lands here by accident', () => {
    asMember()
    const html = render('/onboarding')
    expect(html).not.toContain('Set up your shop')
    expect(html).not.toContain('Shop name')
  })

  it('stays put when it asked for the page with ?new=true', () => {
    asMember()
    const html = render('/onboarding?new=true')
    expect(html).toContain('You already run')
    expect(html).toContain('Sri Lakshmi Textiles')
  })

  it('gets both exits — back to its shop, and sign out', () => {
    asMember()
    const html = render('/onboarding?new=true')
    expect(html).toContain('Back to Sri Lakshmi Textiles')
    expect(html).toContain('Sign out')
  })

  it('is told plainly why there is no form, rather than being shown a doomed one', () => {
    asMember()
    const html = render('/onboarding?new=true')
    expect(html).toContain('One account is tied to one shop')
    expect(html).toContain('Nothing has been changed')
    expect(html).not.toContain('Create my shop')
  })

  it('is pointed at the two things that do work', () => {
    asMember()
    const html = render('/onboarding?new=true')
    expect(html).toContain('Add them under Staff')
    expect(html).toContain('different email address')
  })
})

describe('whatever the state', () => {
  it('always renders at least one escape from the page', () => {
    for (const [setup, path] of [
      [() => {}, '/onboarding'],
      [() => asMember(), '/onboarding?new=true'],
      [() => asMember('admin'), '/onboarding?new=true'],
    ] as Array<[() => void, string]>) {
      authState.member = null
      authState.shop = null
      setup()
      expect(render(path)).toMatch(/Sign out|Back to/)
    }
  })
})
