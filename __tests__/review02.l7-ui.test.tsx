// REVIEW_02 R02-L7: a knowledge document can be deleted from the Knowledge page.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import KnowledgePage from '@/app/knowledge/page';

const doc = (id: string, title: string, shared: boolean) => ({
  id, title, shared, subspecialty: null, version: null, created_at: '2026-12-01T00:00:00Z',
});

let deletes: string[];
let deleteStatus: number;

beforeEach(() => {
  deletes = [];
  deleteStatus = 200;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'DELETE') {
      deletes.push(url);
      return new Response(
        JSON.stringify(deleteStatus === 200 ? { success: true } : { error: 'document not found' }),
        { status: deleteStatus }
      );
    }
    if (url === '/api/knowledge') {
      return new Response(JSON.stringify({ documents: [doc('mine', 'Old protocol', false), doc('app', 'Bundled guideline', true)] }));
    }
    return new Response(JSON.stringify({ sources: [], jobs: [] }));
  }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('REVIEW_02 R02-L7: deleting a knowledge document', () => {
  it('deletes only after Confirm, and removes it from the list', async () => {
    render(<KnowledgePage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete Old protocol' }));
    expect(deletes).toEqual([]);

    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));

    await screen.findByText('Deleted "Old protocol".');
    expect(deletes).toEqual(['/api/knowledge/mine']);
    expect(screen.queryByText('Old protocol')).toBeNull();
    expect(screen.getByText('Bundled guideline')).toBeTruthy();
  });

  it('Cancel deletes nothing', async () => {
    render(<KnowledgePage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete Old protocol' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Confirm' })).toBeNull());
    expect(deletes).toEqual([]);
    expect(screen.getByText('Old protocol')).toBeTruthy();
  });

  it('offers no delete for a built-in document', async () => {
    render(<KnowledgePage />);
    await screen.findByText('Bundled guideline');
    expect(screen.getByText('Built in')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Delete Bundled guideline' })).toBeNull();
  });

  it('says so when the server refuses, and keeps the document', async () => {
    deleteStatus = 404;
    render(<KnowledgePage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete Old protocol' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    await screen.findByText('document not found');
    expect(screen.getByText('Old protocol')).toBeTruthy();
  });
});
