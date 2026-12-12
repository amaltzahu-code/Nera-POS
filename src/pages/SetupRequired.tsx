import { Database, FileCode, Terminal } from 'lucide-react'

/**
 * Shown when the build has no Supabase credentials. A blank white screen with
 * a console error helps nobody; this says exactly what to do.
 */
export default function SetupRequired() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-900 p-6">
      <div className="w-full max-w-xl rounded-2xl bg-white p-8 shadow-lift">
        <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-brand-600 text-white">
          <Database size={22} />
        </div>
        <h1 className="mt-4 text-2xl font-bold text-slate-900">Connect your Supabase project</h1>
        <p className="mt-2 text-sm leading-relaxed text-slate-600">
          NERA POS needs a database before it can sign anyone in. This takes about five minutes.
        </p>

        <ol className="mt-6 space-y-4 text-sm text-slate-700">
          <Step n={1} title="Create a project">
            Go to <a className="font-semibold text-brand-600 underline" href="https://supabase.com/dashboard" target="_blank" rel="noreferrer">supabase.com/dashboard</a> and
            create a new project. Any region near your users is fine.
          </Step>
          <Step n={2} title="Run the schema">
            Open <strong>SQL Editor → New query</strong>, paste the whole of{' '}
            <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs">supabase/schema.sql</code>{' '}
            from this repository, and run it. It is safe to run more than once.
          </Step>
          <Step n={3} title="Add your keys">
            Copy <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs">.env.example</code> to{' '}
            <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs">.env</code> and fill in the
            Project URL and the <strong>anon public</strong> key from{' '}
            <strong>Project Settings → API</strong>.
          </Step>
          <Step n={4} title="Restart the dev server">
            Vite only reads <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs">.env</code> at
            startup.
          </Step>
        </ol>

        <div className="mt-6 rounded-xl bg-slate-900 p-4 font-mono text-xs text-slate-300">
          <p className="flex items-center gap-2 text-slate-500">
            <Terminal size={12} /> .env
          </p>
          <p className="mt-2">VITE_SUPABASE_URL=https://your-project.supabase.co</p>
          <p>VITE_SUPABASE_ANON_KEY=eyJhbGciOi…</p>
        </div>

        <p className="mt-4 flex items-start gap-2 text-xs text-slate-500">
          <FileCode size={14} className="mt-0.5 shrink-0" />
          Never put the <strong>service_role</strong> key in a VITE_ variable — anything with that
          prefix is bundled into the JavaScript your customers download.
        </p>
      </div>
    </div>
  )
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-100 text-xs font-bold text-brand-700">
        {n}
      </span>
      <span>
        <strong className="block text-slate-900">{title}</strong>
        <span className="text-slate-600">{children}</span>
      </span>
    </li>
  )
}
