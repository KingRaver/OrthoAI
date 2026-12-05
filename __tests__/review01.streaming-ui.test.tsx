// REVIEW_01 Phase 4 (R1-29, D8): the chat screen while a workflow streams, tests F21.
// The real Chat component is rendered; the network, the side toolbar and the voice panel are replaced.

import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('next/dynamic', () => ({ default: () => () => null }));
vi.mock('react-markdown', () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/components/LeftToolbar', () => ({
  default: ({ onSettingsChange }: { onSettingsChange: (settings: Record<string, unknown>) => void }) => {
    const base = {
      manualMode: '', enableTools: false, researchMode: false, voiceEnabled: false, memoryConsent: false,
      ragHybrid: false, ragChunking: false, ragTokenBudget: 1000, ragSummaryFrequency: 5,
      microphoneSensitivity: 1,
    };
    return (
      <div>
        <button onClick={() => onSettingsChange({ ...base, selectedCaseId: 'case_A' })}>Pick patient A</button>
        <button onClick={() => onSettingsChange({ ...base, selectedCaseId: 'case_B' })}>Pick patient B</button>
      </div>
    );
  },
}));

import Chat from '@/components/Chat';

type LlmRequest = { messages: Array<{ role: string; content: string }>; stream?: boolean; caseId?: string };

interface Controlled {
  response: Response;
  signal: AbortSignal | undefined;
  send: (event: Record<string, unknown>) => Promise<void>;
  close: () => void;
}

let llmRequests: LlmRequest[];
let streams: Controlled[];

const json = (status: number, body: unknown) =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body }) as unknown as Response;

/** A reply the test feeds by hand, one event at a time. Aborting the request errors the stream. */
function controlledStream(signal: AbortSignal | undefined): Controlled {
  const encoder = new TextEncoder();
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
      signal?.addEventListener('abort', () => c.error(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    },
  });
  const response = new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
  return {
    response,
    signal,
    send: async event => {
      await act(async () => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        await new Promise(resolve => setTimeout(resolve, 0));
      });
    },
    close: () => controller.close(),
  };
}

beforeEach(() => {
  llmRequests = [];
  streams = [];
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: { body?: string; signal?: AbortSignal }) => {
      const chatMatch = /\/api\/cases\/(case_[AB])\/chat$/.exec(url);
      if (chatMatch) return json(200, { caseTitle: `Patient ${chatMatch[1].slice(-1)}`, conversationId: null, messages: [] });
      if (url === '/api/llm') {
        llmRequests.push(JSON.parse(init?.body ?? '{}') as LlmRequest);
        const stream = controlledStream(init?.signal);
        streams.push(stream);
        return stream.response;
      }
      return json(404, {});
    })
  );
  HTMLElement.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function ask(text: string) {
  const box = screen.getByPlaceholderText(/Ask about orthopedic cases/);
  await waitFor(() => expect(box).toBeEnabled());
  fireEvent.change(box, { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await waitFor(() => expect(streams.length).toBeGreaterThan(0));
}

describe('REVIEW_01 streaming chat screen (F21)', () => {
  it('F21a: progress and text show while the workflow runs, and the finished answer replaces them', async () => {
    render(<Chat />);
    await ask('Explain the repair');
    expect(llmRequests[0].stream).toBe(true);
    const stream = streams[0];

    await stream.send({ type: 'metadata', decisionId: 'dec_1', conversationId: 'conv_1', modelUsed: 'model-a' });
    await stream.send({ type: 'progress', phase: 'draft', model: 'model-a', status: 'started', step: 1, steps: 3 });
    expect(await screen.findByText('Drafting with model-a (step 1 of 3)…')).toBeInTheDocument();
    await stream.send({ type: 'progress', phase: 'review', model: 'model-c', status: 'started', step: 3, steps: 3 });
    expect(await screen.findByText('Reviewing with model-c (step 3 of 3)…')).toBeInTheDocument();

    await stream.send({ type: 'text', delta: 'Partial ' });
    await stream.send({ type: 'text', delta: 'answer' });
    expect(await screen.findByText('Partial answer')).toBeInTheDocument();

    // The finished answer is what was saved; it replaces the text shown so far.
    await stream.send({
      type: 'final',
      content: 'The finished, saved answer',
      model: 'model-c',
      decisionId: 'dec_1',
      conversationId: 'conv_1',
      contextNote: "Left out to fit the model's size limit (2048 tokens): background text (knowledge).",
    });
    stream.close();

    expect(await screen.findByText('The finished, saved answer')).toBeInTheDocument();
    expect(screen.queryByText('Partial answer')).not.toBeInTheDocument();
    // The note and the vote buttons are set when the stream closes, a moment after the text; wait for them.
    expect(await screen.findByTestId('context-note')).toHaveTextContent(/Left out to fit the model's size limit/);
    // The answer can be voted on, and the working indicator is gone.
    expect(await screen.findByTitle('Good response - helps the AI learn')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument());
  });

  it('F21b: Cancel stops the request, drops the partial text and says no answer was saved', async () => {
    render(<Chat />);
    await ask('Cancel this one');
    const stream = streams[0];
    await stream.send({ type: 'progress', phase: 'refine', model: 'model-b', status: 'started', step: 2, steps: 3 });
    await stream.send({ type: 'text', delta: 'half an answer' });
    expect(await screen.findByText('half an answer')).toBeInTheDocument();
    expect(stream.signal?.aborted).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    // The request is aborted, the partial text is gone and the reader is told.
    expect(stream.signal?.aborted).toBe(true);
    expect(await screen.findByText('Stopped. This answer was not saved.')).toBeInTheDocument();
    expect(screen.queryByText('half an answer')).not.toBeInTheDocument();
    expect(screen.queryByText(/^Error:/)).not.toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument());

    // The next question is sent without the note (it is not part of the conversation).
    await ask('A new question');
    await waitFor(() => expect(llmRequests).toHaveLength(2));
    expect(llmRequests[1].messages.map(m => m.content)).toEqual(['Cancel this one', 'A new question']);
  });

  it('F21c: a server "cancelled" event ends the request the same way', async () => {
    render(<Chat />);
    await ask('Server stops it');
    const stream = streams[0];
    await stream.send({ type: 'text', delta: 'some text' });
    await stream.send({ type: 'cancelled' });
    stream.close();
    expect(await screen.findByText('Stopped. This answer was not saved.')).toBeInTheDocument();
    expect(screen.queryByText('some text')).not.toBeInTheDocument();
  });

  it('F21d: an error event shows the server\'s message and drops the partial text', async () => {
    render(<Chat />);
    await ask('Will fail');
    const stream = streams[0];
    await stream.send({ type: 'text', delta: 'start of an answer' });
    await stream.send({ type: 'error', error: 'All configured models are currently unavailable.' });
    stream.close();
    expect(await screen.findByText(/All configured models are currently unavailable/)).toBeInTheDocument();
    expect(screen.queryByText('start of an answer')).not.toBeInTheDocument();
  });

  it('F21e: streamed text stays with the patient who asked, even after switching patient (R1-09)', async () => {
    render(<Chat />);
    fireEvent.click(screen.getByText('Pick patient A'));
    await waitFor(() => expect(screen.getByTestId('chat-owner')).toHaveTextContent('Patient A'));
    await ask('Question for A');
    const stream = streams[0];
    await stream.send({ type: 'text', delta: 'Text for A' });
    expect(await screen.findByText('Text for A')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Pick patient B'));
    await waitFor(() => expect(screen.getByTestId('chat-owner')).toHaveTextContent('Patient B'));
    await stream.send({ type: 'text', delta: ' and more for A' });
    await stream.send({ type: 'final', content: 'Final for A', decisionId: 'dec_A', conversationId: 'conv_A' });
    stream.close();

    expect(screen.queryByText(/Text for A/)).not.toBeInTheDocument();
    expect(screen.queryByText('Final for A')).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('Pick patient A'));
    await waitFor(() => expect(screen.getByTestId('chat-owner')).toHaveTextContent('Patient A'));
    expect(await screen.findByText('Final for A')).toBeInTheDocument();
  });

  it('F21f: a plain JSON reply (tools on) still works', async () => {
    vi.mocked(fetch).mockImplementation((async (url: string, init?: { body?: string }) => {
      if (url === '/api/llm') {
        llmRequests.push(JSON.parse(init?.body ?? '{}') as LlmRequest);
        return json(200, { content: 'A JSON answer', conversationId: 'conv_j', decisionId: 'dec_j' });
      }
      return json(404, {});
    }) as never);
    render(<Chat />);
    const box = screen.getByPlaceholderText(/Ask about orthopedic cases/);
    fireEvent.change(box, { target: { value: 'Plain question' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('A JSON answer')).toBeInTheDocument();
  });
});
