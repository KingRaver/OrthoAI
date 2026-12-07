'use client';

// R1-52: who is signed in, and a way to sign out.

import { useEffect, useState } from 'react';

export default function SessionBadge() {
  const [user, setUser] = useState<{ name: string; role: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/auth/me')
      .then(response => (response.ok ? response.json() : null))
      .then(body => {
        if (!cancelled && body?.user) setUser(body.user);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  async function signOut() {
    await fetch('/api/auth/logout', { method: 'POST' }).catch(() => undefined);
    // A full page load on purpose: it drops everything the signed-out user had on screen.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign('/login');
  }

  if (!user) return null;
  return (
    <span className="flex items-center gap-2 text-xs font-semibold text-slate-800">
      <span>
        {user.name} ({user.role})
      </span>
      <button type="button" onClick={signOut} className="rounded border border-slate-800/40 px-2 py-0.5 hover:bg-white/30">
        Sign out
      </button>
    </span>
  );
}
