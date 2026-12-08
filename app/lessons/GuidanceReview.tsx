'use client';

import { useState, type FormEvent } from 'react';
import type { GuidanceReview as Article } from '@/app/lib/learning/guidance';

export default function GuidanceReview({ onSaved }: { onSaved: () => void }) {
  const [query, setQuery] = useState('');
  const [articles, setArticles] = useState<Article[] | null>(null);
  const [article, setArticle] = useState<Article | null>(null);
  const [selected, setSelected] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setArticle(null);
    setArticles(null);
    setMessage('');
    try {
      const response = await fetch(`/api/lessons/guidance?q=${encodeURIComponent(query.trim())}`);
      if (!response.ok) throw new Error('Article search failed.');
      const body = await response.json() as { articles: Article[] };
      setArticles(body.articles);
    } catch {
      setMessage('Could not search cached evidence.');
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!article) return;
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch('/api/lessons/guidance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: article.id, revision: article.revision, selected }),
      });
      const body = await response.json() as { article?: Article; error?: string };
      if (!response.ok || !body.article) {
        setMessage(body.error ?? 'Could not save your selection.');
        return;
      }
      const updated = body.article;
      setArticle(updated);
      setSelected(updated.approved);
      setArticles(list => list?.map(item => item.id === updated.id ? updated : item) ?? null);
      setMessage(updated.approved.length ? 'Approved guidance saved.' : 'Guidance approval withdrawn.');
      onSaved();
    } catch {
      setMessage('Could not save your selection.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
      <summary className="cursor-pointer font-semibold text-slate-800">Approved guidance</summary>
      <p className="mt-2 text-sm text-slate-600">Select complete sentences that state general guidance. Leave out individual case descriptions.</p>
      <form className="mt-3 flex flex-wrap gap-2" onSubmit={search}>
        <label className="grow">
          <span className="sr-only">Article title or ID</span>
          <input className="w-full rounded border border-slate-300 px-3 py-2 text-sm" placeholder="Article title or ID" value={query} onChange={event => setQuery(event.target.value)} />
        </label>
        <button type="submit" className="rounded border border-slate-300 px-3 py-2 text-sm disabled:opacity-60" disabled={busy}>Search cached evidence</button>
      </form>
      {articles?.length === 0 && <p className="mt-2 text-sm text-slate-600">No matching articles.</p>}
      {articles && articles.length > 0 && (
        <ul className="mt-3 space-y-1">
          {articles.map(item => (
            <li key={item.id}>
              <button type="button" className="text-left text-sm text-teal-800 underline disabled:opacity-60" disabled={busy} onClick={() => {
                setArticle(item);
                setSelected(item.approved);
                setMessage('');
              }}>
                {item.title}
              </button>
              {item.approved.length > 0 && <span className="ml-2 text-xs text-slate-600">{item.approved.length} approved</span>}
            </li>
          ))}
        </ul>
      )}
      {article && (
        <div className="mt-3 border-t border-slate-200 pt-3">
          {article.url && <a className="text-sm text-teal-800 underline" href={article.url} target="_blank" rel="noreferrer">Open full citation</a>}
          <fieldset className="mt-2 space-y-2" disabled={busy}>
            <legend className="text-sm font-semibold text-slate-800">{article.title}</legend>
            {article.sentences.length === 0 && <p className="text-sm text-slate-600">This article has no cached abstract.</p>}
            {article.sentences.map((sentence, index) => (
              <label key={index} className="flex items-start gap-2 text-sm text-slate-800">
                <input className="mt-1 accent-teal-700" type="checkbox" checked={selected.includes(index)} onChange={event => {
                  setSelected(current => event.target.checked ? [...current, index] : current.filter(value => value !== index));
                }} />
                {sentence}
              </label>
            ))}
          </fieldset>
          {article.sentences.length > 0 && (
            <button type="button" className="mt-3 rounded bg-teal-700 px-3 py-2 text-sm text-white disabled:opacity-60" disabled={busy} onClick={save}>Save guidance selection</button>
          )}
        </div>
      )}
      {message && <p role="status" className="mt-2 text-sm text-slate-700">{message}</p>}
    </details>
  );
}
