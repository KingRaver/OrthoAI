'use client';

// R1-52: the sign-in page. Accounts are created by the operator with scripts/auth/create-user.mjs;
// there is no sign-up here.

import { FormEvent, useState } from 'react';

export default function LoginPage() {
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, password }),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string; user?: { role?: string } };
      if (!response.ok) {
        const wait = response.headers.get('Retry-After');
        setError(wait ? `${body.error ?? 'Try again later.'} (about ${wait} seconds)` : body.error ?? 'Sign-in failed.');
        return;
      }
      // Reviewers and operators work on the lessons screen; clinicians on the chat.
      // A full page load starts the signed-in session cleanly.
      window.location.assign(body.user?.role === 'clinician' ? '/' : '/lessons');
    } catch {
      setError('The app could not be reached.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <form onSubmit={submit} className="w-full max-w-sm rounded-lg border border-slate-200 bg-white p-6 shadow-sm">
        <h1 className="text-xl font-black text-slate-900">🦴 OrthoAI</h1>
        <p className="mt-1 text-sm text-slate-600">Sign in to continue.</p>
        <label className="mt-4 block text-xs font-semibold text-slate-600">
          User name
          <input
            className="mt-1 w-full rounded border border-slate-300 p-2 text-sm font-normal"
            value={name}
            onChange={event => setName(event.target.value)}
            autoComplete="username"
            autoFocus
            required
          />
        </label>
        <label className="mt-3 block text-xs font-semibold text-slate-600">
          Password
          <input
            className="mt-1 w-full rounded border border-slate-300 p-2 text-sm font-normal"
            type="password"
            value={password}
            onChange={event => setPassword(event.target.value)}
            autoComplete="current-password"
            required
          />
        </label>
        {error && (
          <p role="alert" className="mt-3 text-sm text-red-700">
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={busy}
          className="mt-4 w-full rounded bg-teal-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"
        >
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
        <p className="mt-4 text-xs text-slate-500">Accounts are created by the operator on this computer.</p>
      </form>
    </main>
  );
}
