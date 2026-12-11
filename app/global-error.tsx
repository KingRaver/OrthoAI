'use client';

import { useEffect } from 'react';
import './globals.css';

/** R02-M9: the last resort, for a failure in the root layout. It has to draw its own page. */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <html lang="en">
      <body>
        <title>OrthoAI: something went wrong</title>
        <main role="alert" className="mx-auto max-w-lg px-6 py-24 text-center">
          <h1 className="text-xl font-black">OrthoAI could not be shown</h1>
          <p className="mt-3 text-sm">Something went wrong. Your saved data is not affected.</p>
          <button type="button" onClick={() => retry()} className="mt-6 rounded-xl border px-4 py-2 text-sm font-semibold">
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
