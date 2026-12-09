'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';

type ConversationSummary = {
  id: string;
  title: string;
  updated_at: string;
  owner_case_id: string | null;
};

const endpoint = '/api/memory/conversations';

export default function SavedChatsPage() {
  const [page, setPage] = useState(1);
  const [refresh, setRefresh] = useState(0);
  const [chats, setChats] = useState<ConversationSummary[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(`${endpoint}?page=${page}`, { signal: controller.signal });
        if (!response.ok) throw new Error('Saved chats could not be loaded.');
        const data = await response.json() as { conversations: ConversationSummary[]; hasMore: boolean };
        if (controller.signal.aborted) return;
        setChats(data.conversations);
        setHasMore(data.hasMore);
      } catch {
        if (!controller.signal.aborted) {
          setError('Saved chats could not be loaded.');
          setChats([]);
          setHasMore(false);
        }
      }
    })();
    return () => controller.abort();
  }, [page, refresh]);

  function navigate(nextPage: number) {
    setError('');
    setChats(null);
    setPage(nextPage);
  }

  async function deleteChat(chat: ConversationSummary) {
    if (deleting || !window.confirm(`Permanently delete “${chat.title}” and its messages and search copies?`)) return;
    setDeleting(chat.id);
    setError('');
    setNotice('');
    try {
      const response = await fetch(`${endpoint}?${new URLSearchParams({ id: chat.id })}`, { method: 'DELETE' });
      if (!response.ok) throw new Error('The saved chat could not be deleted.');
      const data = await response.json() as { searchCopyPending: boolean };
      setNotice(data.searchCopyPending ? 'Chat deleted. Search-copy removal is queued and will retry automatically.' : 'Chat deleted.');
      if (chats?.length === 1 && page > 1) navigate(page - 1);
      else {
        setChats(null);
        setRefresh(value => value + 1);
      }
    } catch {
      setError('The saved chat could not be deleted.');
    } finally {
      setDeleting(null);
    }
  }

  return (
    <main className="mx-auto max-w-3xl space-y-6 p-6 text-slate-900">
      <Link href="/" className="text-sm font-medium underline">Back to chat</Link>
      <h1 className="text-3xl font-semibold">Saved chats</h1>
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert" className="text-red-700">{error}</p>}
      {chats === null && <p role="status">Loading saved chats…</p>}
      {chats?.length === 0 && !error && <p>No saved chats on this page.</p>}
      {Boolean(chats?.length) && (
        <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
          {chats?.map(chat => (
            <li key={chat.id} className="flex items-center justify-between gap-4 p-4">
              <div>
                <p className="font-medium">{chat.title}</p>
                <p className="text-sm text-slate-600">
                  {chat.owner_case_id && <Link className="underline" href={`/cases/${chat.owner_case_id}`}>Patient case</Link>}
                  {chat.owner_case_id && ' · '}
                  <time dateTime={chat.updated_at}>{new Date(chat.updated_at).toLocaleString()}</time>
                </p>
              </div>
              <button type="button" className="rounded border border-red-300 px-3 py-1 text-sm text-red-800 disabled:opacity-50" disabled={deleting !== null} onClick={() => void deleteChat(chat)}>
                {deleting === chat.id ? 'Deleting…' : 'Delete chat'}
              </button>
            </li>
          ))}
        </ul>
      )}
      {(page > 1 || hasMore) && (
        <nav aria-label="Saved chat pages" className="flex gap-4 text-sm">
          <button type="button" disabled={page === 1 || chats === null || deleting !== null} onClick={() => navigate(page - 1)} className="underline disabled:opacity-50">Previous</button>
          <span>Page {page}</span>
          <button type="button" disabled={!hasMore || chats === null || deleting !== null} onClick={() => navigate(page + 1)} className="underline disabled:opacity-50">Next</button>
        </nav>
      )}
    </main>
  );
}
