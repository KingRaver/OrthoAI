'use client';

import { useEffect } from 'react';
import Link from 'next/link';

/** R02-M9: shown in place of a page that failed to render. */
export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main role="alert" className="mx-auto max-w-lg px-6 py-24 text-center">
      <h1 className="text-xl font-black text-slate-900">This page could not be shown</h1>
      <p className="mt-3 text-sm text-slate-600">
        Something went wrong while drawing it. Your saved data is not affected.
      </p>
      <div className="mt-6 flex justify-center gap-4 text-sm font-semibold">
        <button type="button" onClick={() => retry()} className="rounded-xl bg-teal px-4 py-2 text-white">
          Try again
        </button>
        <Link href="/" className="rounded-xl border border-slate-300 px-4 py-2 text-slate-700">
          Back to Chat
        </Link>
      </div>
    </main>
  );
}
