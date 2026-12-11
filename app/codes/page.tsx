'use client';

import { useState } from 'react';
import Link from 'next/link';

const SETS = [
  { key: 'icd10', label: 'ICD-10', placeholder: 'Diagnosis or code, e.g. knee osteoarthritis or M17.11' },
  { key: 'cpt', label: 'CPT', placeholder: 'Procedure or code, e.g. knee arthroscopy' },
  { key: 'drugs', label: 'Drugs', placeholder: 'Drug name, class or use' },
] as const;

type SetKey = (typeof SETS)[number]['key'];

interface CodeRow {
  code?: string;
  id?: string;
  name?: string;
  generic_name?: string | null;
  drug_class?: string | null;
  typical_dosing?: string | null;
  max_dose?: string | null;
  contraindications?: string[];
  short_description?: string;
  description?: string;
  long_description?: string | null;
  is_billable?: boolean;
}

/** Looks like a code that can be fetched directly: M17.11, QA0.0101 or 29881. A word like ACL does not. */
const exactCode = (set: SetKey, text: string) =>
  (set === 'icd10' && /^[A-Z](\d[0-9A-Z]|[A-Z]\d)(\.[0-9A-Z]{1,4})?$/i.test(text)) || (set === 'cpt' && /^\d{4}[0-9A-Z]$/i.test(text));

export default function CodesPage() {
  const [set, setSet] = useState<SetKey>('icd10');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<CodeRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const search = async (event: React.FormEvent) => {
    event.preventDefault();
    const text = query.trim();
    if (!text) return;
    setLoading(true);
    setError(null);
    try {
      const direct = exactCode(set, text);
      const params = new URLSearchParams(direct ? { code: text.toUpperCase() } : { q: text, limit: '30' });
      const response = await fetch(`/api/codes/${set}?${params}`);
      const body = await response.json().catch(() => null);
      if (direct && response.status === 404) {
        setResults([]);
      } else if (!response.ok) {
        throw new Error(body?.error || `Search failed (status ${response.status}).`);
      } else {
        setResults(direct ? [body as CodeRow] : (body.results as CodeRow[]));
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Search failed.');
      setResults(null);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-linear-to-br from-slate-50 via-cyan-50/30 to-slate-50">
      <div className="sticky top-0 z-40 border-b border-slate-200 bg-white/80 backdrop-blur-md">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-8 py-4">
          <Link href="/" className="text-sm font-semibold text-slate-600 hover:text-teal">
            Back to Chat
          </Link>
          <h1 className="text-lg font-black text-slate-900">Medical Codes</h1>
        </div>
      </div>

      <main className="mx-auto max-w-4xl px-8 py-8">
        <div className="mb-4 flex gap-2" role="group" aria-label="Code set">
          {SETS.map(item => (
            <button
              key={item.key}
              type="button"
              aria-pressed={set === item.key}
              onClick={() => {
                setSet(item.key);
                setResults(null);
                setError(null);
              }}
              className={`rounded-xl px-4 py-2 text-sm font-semibold ${
                set === item.key ? 'bg-slate-900 text-white' : 'border border-slate-300 bg-white text-slate-700'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <form onSubmit={search} className="flex gap-2">
          <input
            value={query}
            onChange={event => setQuery(event.target.value)}
            aria-label="Search codes"
            placeholder={SETS.find(item => item.key === set)?.placeholder}
            className="flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
          />
          <button type="submit" disabled={loading || !query.trim()} className="rounded-xl bg-teal px-4 text-sm font-semibold text-white disabled:opacity-50">
            {loading ? 'Searching...' : 'Search'}
          </button>
        </form>

        {error && <p role="alert" className="mt-4 text-sm text-red-600">{error}</p>}

        {results && results.length === 0 && (
          <p className="mt-6 text-sm text-slate-600">
            Nothing found. Codes have to be imported before they can be searched: see &quot;Medical codes&quot; in guides/SETUP.md.
          </p>
        )}

        <ul className="mt-6 space-y-3">
          {results?.map(row => (
            <li key={row.code ?? row.id} className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-sm font-bold text-slate-900">
                {row.code ?? row.name}
                {row.is_billable === false && <span className="ml-2 text-xs font-medium text-slate-500">heading, not billable</span>}
              </p>
              <p className="text-sm text-slate-700">
                {row.short_description ?? row.description ?? [row.generic_name, row.drug_class].filter(Boolean).join(' · ')}
              </p>
              {row.long_description && row.long_description !== (row.short_description ?? row.description) && (
                <p className="mt-1 text-xs text-slate-500">{row.long_description}</p>
              )}
              {row.typical_dosing && <p className="mt-1 text-xs text-slate-600">Typical dosing: {row.typical_dosing}</p>}
              {row.max_dose && <p className="text-xs text-slate-600">Maximum dose: {row.max_dose}</p>}
              {row.contraindications && row.contraindications.length > 0 && (
                <p className="text-xs text-slate-600">Contraindications: {row.contraindications.join('; ')}</p>
              )}
            </li>
          ))}
        </ul>
      </main>
    </div>
  );
}
