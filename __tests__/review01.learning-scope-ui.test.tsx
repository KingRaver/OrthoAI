// REVIEW_01 Phase 5 (R1-55, D18, D27): the case page shows the learning switch and the made-up mark, and the new-patient form can mark a patient made-up.

import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('next/navigation', () => ({
  useParams: () => ({ id: 'case_A' }),
  useRouter: () => ({ push: vi.fn() }),
}));

import CaseDetailPage from '@/app/cases/[id]/page';
import CaseForm from '@/components/CaseForm';

const json = (status: number, body: unknown) =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body }) as unknown as Response;

const base = {
  id: 'case_A', title: 'Patient A', status: 'active', demographics: null, history: null, complaints: null, imaging: null, labs: null,
  medications: null, allergies: null, tags: [], created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
};
let patched: Array<Record<string, unknown>>;
let current: Record<string, unknown>;
let lessonsRetired: number;

beforeEach(() => {
  patched = [];
  current = { ...base, made_up: false, exclude_from_learning: true };
  lessonsRetired = 0;
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
      if (url === '/api/cases/case_A' && init?.method === 'PATCH') {
        const change = JSON.parse(init.body ?? '{}') as Record<string, unknown>;
        patched.push(change);
        current = { ...current, ...change };
        return json(200, { case: current, lessonsRetired });
      }
      if (url === '/api/cases/case_A') return json(200, { case: current, events: [], conversations: [] });
      return json(404, {});
    })
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('R1-55: the case page', () => {
  it('a real patient shows as real and out of learning; the switches save through the server', async () => {
    render(<CaseDetailPage />);
    const panel = await screen.findByTestId('learning-scope');
    const [madeUp, excluded] = Array.from(panel.querySelectorAll('input[type="checkbox"]')) as HTMLInputElement[];
    expect(madeUp.checked).toBe(false);
    expect(excluded.checked).toBe(true); // real patients start out of learning

    fireEvent.click(excluded);
    await waitFor(() => expect(patched).toEqual([{ exclude_from_learning: false }]));
    await waitFor(() => expect((panel.querySelectorAll('input[type="checkbox"]')[1] as HTMLInputElement).checked).toBe(false));

    fireEvent.click(madeUp);
    await waitFor(() => expect(patched.at(-1)).toEqual({ made_up: true }));
  });

  it('says so when turning a patient out of learning took lessons out of use, and when the save fails', async () => {
    render(<CaseDetailPage />);
    const panel = await screen.findByTestId('learning-scope');
    lessonsRetired = 2;
    fireEvent.click(panel.querySelectorAll('input[type="checkbox"]')[1]);
    expect(await screen.findByRole('status')).toHaveTextContent(/2 lesson\(s\) that depended on this patient were taken out of use/);

    vi.stubGlobal('fetch', vi.fn(async () => json(500, { error: 'The disk is full.' })));
    fireEvent.click(panel.querySelectorAll('input[type="checkbox"]')[0]);
    expect(await screen.findByRole('status')).toHaveTextContent(/The disk is full/);
  });

  it('an older record without the new fields is treated as a real patient out of learning', async () => {
    current = { ...base }; // no made_up, no exclude_from_learning
    render(<CaseDetailPage />);
    const panel = await screen.findByTestId('learning-scope');
    const [madeUp, excluded] = Array.from(panel.querySelectorAll('input[type="checkbox"]')) as HTMLInputElement[];
    expect([madeUp.checked, excluded.checked]).toEqual([false, true]);
  });
});

describe('R1-55: the new-patient form', () => {
  it('sends made_up only when ticked, and a new patient is real by default', async () => {
    const posted: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: { body?: string }) => {
        posted.push(JSON.parse(init?.body ?? '{}'));
        return json(201, { case: { ...base, made_up: posted.at(-1)?.made_up === true, exclude_from_learning: posted.at(-1)?.made_up !== true } });
      })
    );
    const { container } = render(<CaseForm onSave={vi.fn()} />);
    fireEvent.change(container.querySelector('input[type="text"]') as HTMLInputElement, { target: { value: 'New patient' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create Case' }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0].made_up).toBe(false);

    fireEvent.click(screen.getByTestId('made-up-checkbox').querySelector('input') as HTMLInputElement);
    fireEvent.click(screen.getByRole('button', { name: 'Create Case' }));
    await waitFor(() => expect(posted).toHaveLength(2));
    expect(posted[1].made_up).toBe(true);
  });

  it('an existing patient\'s edit form does not offer the made-up mark: it has its own switch on the page', () => {
    render(<CaseForm initialCase={{ ...base, made_up: false, exclude_from_learning: true } as never} onSave={vi.fn()} />);
    expect(screen.queryByTestId('made-up-checkbox')).not.toBeInTheDocument();
  });
});
