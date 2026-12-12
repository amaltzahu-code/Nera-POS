import { createClient, type SupabaseClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

/**
 * True when the app has been given credentials. The UI uses this to show a
 * setup screen instead of failing with an opaque network error.
 */
export const isSupabaseConfigured = Boolean(url && anonKey)

if (!isSupabaseConfigured && import.meta.env.DEV) {
  // eslint-disable-next-line no-console
  console.warn(
    '[NERA POS] VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY are missing. ' +
      'Copy .env.example to .env and fill them in.',
  )
}

export const supabase: SupabaseClient = createClient(
  url ?? 'http://localhost:54321',
  anonKey ?? 'public-anon-key-placeholder',
  {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      storageKey: 'nera-pos-auth',
    },
    global: {
      headers: { 'x-client-info': 'nera-pos' },
    },
    db: { schema: 'public' },
  },
)

/**
 * Supabase calls hang for a long time on a flaky mobile connection. The POS
 * must never wait that long, so every network call is raced against a timeout
 * and the caller falls back to the local Dexie mirror.
 */
export async function withTimeout<T>(
  promise: PromiseLike<T>,
  ms = 8000,
  label = 'request',
): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`TIMEOUT: ${label} exceeded ${ms}ms`)), ms)
  })
  try {
    return await Promise.race([promise as Promise<T>, timeout])
  } finally {
    clearTimeout(timer!)
  }
}

/** Turn a Supabase/network failure into something a shopkeeper can read. */
export function friendlyError(error: unknown): string {
  if (!error) return 'Something went wrong.'
  const message = (error as { message?: string })?.message ?? String(error)

  const map: Array<[RegExp, string]> = [
    [/TIMEOUT/i, 'The server is not responding. Working offline — your bill is safe.'],
    [/Failed to fetch|NetworkError|network request failed/i, 'No internet connection.'],
    [/Invalid login credentials/i, 'Wrong email or password.'],
    [/Email not confirmed/i, 'Please confirm your email address first.'],
    [/User already registered/i, 'That email already has an account. Try signing in.'],
    [/Password should be at least/i, 'Password must be at least 6 characters.'],
    [/ALREADY_IN_SHOP/i, 'This account already belongs to a shop.'],
    [/NO_SHOP_ACCESS/i, 'You do not have access to this shop.'],
    [/SUBSCRIPTION_SUSPENDED/i, 'This shop is suspended. Contact support to reactivate.'],
    [/MANAGER_ONLY/i, 'Only the owner or an admin can do that.'],
    [/PLATFORM_ADMIN_ONLY/i, 'Platform administrators only.'],
    [/USER_NOT_REGISTERED/i, 'No account with that email yet — ask them to sign up first.'],
    [/duplicate key|already exists|23505/i, 'That entry already exists.'],
    [/row-level security|42501/i, 'You are not allowed to do that.'],
    [/shops_gstin_required/i, 'A GSTIN is required for a regular GST shop.'],
  ]
  for (const [pattern, friendly] of map) {
    if (pattern.test(message)) return friendly
  }
  return message
}
