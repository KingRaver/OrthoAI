// REVIEW_01 Phase 0 (R1-01): R1-05, the case page shows why a link was refused.

import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('next/navigation', () => ({
  useParams: () => ({ id: 'case_A' }),
  useRouter: () => ({ push: vi.fn() }),
}));

import CaseDetailPage from '@/app/cases/[id]/page';

const json = (status: number, body: unknown) =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body }) as unknown as Response;

let linkReply: () => Response;

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  linkReply = () => json(201, { link: {} });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url === '/api/cases/case_A') {
        return json(200, {
          case: {
            id: 'case_A', title: 'Patient A', status: 'active', demographics: null, history: null,
            complaints: null, imaging: null, labs: null, medications: null, allergies: null,
            tags: [], created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
          },
          events: [],
          conversations: [],
        });
      }
      if (url === '/api/cases/case_A/link') return linkReply();
      return json(404, {});
    })
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('R1-05: the case page shows a refused link', () => {
  it('shows the server\'s reason when the conversation belongs to another patient, and clears it when the text changes', async () => {
    linkReply = () => json(409, { error: 'This conversation already belongs to another patient and cannot be linked.' });
    render(<CaseDetailPage />);
    const input = await screen.findByPlaceholderText('Conversation ID');
    fireEvent.change(input, { target: { value: 'conv_other' } });
    fireEvent.click(screen.getByRole('button', { name: 'Link' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/already belongs to another patient/);

    fireEvent.change(input, { target: { value: 'conv_other2' } });
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  });

  it('shows an error for a missing conversation (404) too', async () => {
    linkReply = () => json(404, { error: 'Conversation not found: conv_none' });
    render(<CaseDetailPage />);
    fireEvent.change(await screen.findByPlaceholderText('Conversation ID'), { target: { value: 'conv_none' } });
    fireEvent.click(screen.getByRole('button', { name: 'Link' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Conversation not found/);
  });
});
