// REVIEW_01 Phase 0 (R1-01): the chat screen and the dashboard, tests E8, E9, F15, F16
// (and the dashboard side of F9). The real Chat and LearningDashboard components are
// rendered; the network, the side toolbar and the voice panel are replaced.

import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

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
        <button onClick={() => onSettingsChange({ ...base, selectedCaseId: null })}>Pick no patient</button>
      </div>
    );
  },
}));

import Chat from '@/components/Chat';
import LearningDashboard from '@/components/LearningDashboard';

type LlmRequest = { messages: Array<{ role: string; content: string }>; conversationId?: string; caseId?: string };
let llmRequests: LlmRequest[];
let llmHandler: (request: LlmRequest, index: number) => Promise<Response> | Response;
let chatLoads: Record<string, { caseTitle: string; conversationId: string | null; messages: unknown[] }>;
let chatLoadHandler: ((caseId: string) => Promise<Response> | Response) | null;
let feedbackHandler: () => Promise<Response> | Response;

const json = (status: number, body: unknown) =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body }) as unknown as Response;

beforeEach(() => {
  llmRequests = [];
  chatLoads = {
    case_A: { caseTitle: 'Patient A', conversationId: null, messages: [] },
    case_B: { caseTitle: 'Patient B', conversationId: null, messages: [] },
  };
  llmHandler = () => json(200, { content: 'ok', conversationId: 'conv_default' });
  chatLoadHandler = null;
  feedbackHandler = () => json(200, { success: true });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: { body?: string }) => {
      const chatMatch = /\/api\/cases\/(case_[AB])\/chat$/.exec(url);
      if (chatMatch) return chatLoadHandler ? chatLoadHandler(chatMatch[1]) : json(200, chatLoads[chatMatch[1]]);
      if (url === '/api/feedback') return feedbackHandler();
      if (url === '/api/llm') {
        const request = JSON.parse(init?.body ?? '{}') as LlmRequest;
        llmRequests.push(request);
        return llmHandler(request, llmRequests.length - 1);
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

async function pickPatient(label: string, ownerText: string) {
  fireEvent.click(screen.getByText(label));
  await waitFor(() => expect(screen.getByTestId('chat-owner')).toHaveTextContent(ownerText));
}

async function ask(text: string) {
  const box = screen.getByPlaceholderText(/Ask about orthopedic cases/);
  await waitFor(() => expect(box).toBeEnabled());
  fireEvent.change(box, { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
}

describe('REVIEW_01 chat screen (E8, E9, F16)', () => {
  it('R02-H5 shows unknown agreement and the unavailable second model', async () => {
    llmHandler = () => json(200, {
      content: 'Single draft',
      workflowMetadata: { type: 'combined', ensemble: { agreement: null, lowConsensus: true, failedModels: ['second-model'] } },
    });
    render(<Chat />);
    await ask('Synthetic question');
    const notice = await screen.findByTestId('ensemble-consensus');
    expect(notice).toHaveTextContent('Model agreement unknown. Only one model answered.');
    expect(notice).toHaveTextContent('second-model');
  });

  it('E8: after asking as patient A and switching to B, B\'s request holds nothing from A', async () => {
    llmHandler = request =>
      json(200, {
        content: request.caseId === 'case_A' ? 'Answer for A' : 'Answer for B',
        conversationId: request.caseId === 'case_A' ? 'conv_A' : 'conv_B',
        decisionId: 'dec_1',
      });
    render(<Chat />);

    await pickPatient('Pick patient A', 'Patient A');
    await ask('Question for A');
    await screen.findByText('Answer for A');

    await pickPatient('Pick patient B', 'Patient B');
    expect(screen.queryByText('Question for A')).not.toBeInTheDocument();
    expect(screen.queryByText('Answer for A')).not.toBeInTheDocument();

    await ask('Question for B');
    await screen.findByText('Answer for B');

    expect(llmRequests).toHaveLength(2);
    const forB = llmRequests[1];
    expect(forB.caseId).toBe('case_B');
    expect(forB.conversationId).toBeUndefined();
    expect(forB.messages).toEqual([{ role: 'user', content: 'Question for B' }]);

    // Back to A: A's chat is still there, with its own conversation ID.
    await pickPatient('Pick patient A', 'Patient A');
    expect(screen.getByText('Question for A')).toBeInTheDocument();
    expect(screen.getByText('Answer for A')).toBeInTheDocument();
    expect(screen.queryByText('Question for B')).not.toBeInTheDocument();
    await ask('Second question for A');
    await waitFor(() => expect(llmRequests).toHaveLength(3));
    expect(llmRequests[2].conversationId).toBe('conv_A');
    expect(llmRequests[2].messages.map(m => m.content)).toEqual([
      'Question for A', 'Answer for A', 'Second question for A',
    ]);
  });

  it('E9: switching from A to B while A\'s answer loads never shows A\'s answer in B\'s view', async () => {
    let release!: (response: Response) => void;
    llmHandler = () => new Promise<Response>(resolve => { release = resolve; });
    render(<Chat />);

    await pickPatient('Pick patient A', 'Patient A');
    await ask('Slow question for A');
    await waitFor(() => expect(llmRequests).toHaveLength(1));

    // Switch while A's answer is still loading.
    await pickPatient('Pick patient B', 'Patient B');
    await act(async () => {
      release(json(200, { content: 'Late answer for A', conversationId: 'conv_A', decisionId: 'dec_late' }));
    });
    // Give the reply time to be (wrongly) written anywhere.
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(screen.queryByText('Late answer for A')).not.toBeInTheDocument();
    expect(screen.queryByText('Slow question for A')).not.toBeInTheDocument();

    // It is in A's chat.
    await pickPatient('Pick patient A', 'Patient A');
    expect(await screen.findByText('Late answer for A')).toBeInTheDocument();
  });

  it('F16: an error bubble is shown but never sent to the model, and the retry reuses the conversation', async () => {
    llmHandler = (_request, index) =>
      index === 0
        ? json(500, { error: 'Model request failed. Please retry.', conversationId: 'conv_keep' })
        : json(200, { content: 'Second answer', conversationId: 'conv_keep', decisionId: 'dec_2' });
    render(<Chat />);

    await ask('First question');
    await screen.findByText(/Error: Model request failed/);
    await ask('Second question');
    await screen.findByText('Second answer');

    expect(llmRequests).toHaveLength(2);
    const second = llmRequests[1];
    expect(second.messages).toEqual([
      { role: 'user', content: 'First question' },
      { role: 'user', content: 'Second question' },
    ]);
    expect(JSON.stringify(second.messages)).not.toMatch(/Error:|Model request failed/);
    expect(second.conversationId).toBe('conv_keep');
  });
});

describe('REVIEW_01 follow-ups: saved chats (R1-10), late replies (R1-09), failed votes (R1-22)', () => {
  const helpful = () => screen.getByRole('button', { name: /^👍 Helpful$/ });

  it('R1-10: a reload brings back the patient\'s saved chat, without vote buttons, and the next question continues it', async () => {
    chatLoads.case_A = {
      caseTitle: 'Patient A',
      conversationId: 'conv_saved',
      messages: [
        { id: 'm1', role: 'user', content: 'Saved question' },
        { id: 'm2', role: 'assistant', content: 'Saved answer' },
      ],
    };
    llmHandler = () => json(200, { content: 'Follow-up answer', conversationId: 'conv_saved' });
    render(<Chat />);
    await pickPatient('Pick patient A', 'Patient A');
    expect(await screen.findByText('Saved question')).toBeInTheDocument();
    expect(screen.getByText('Saved answer')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Helpful/ })).not.toBeInTheDocument();

    await ask('Follow-up question');
    await screen.findByText('Follow-up answer');
    expect(llmRequests[0].conversationId).toBe('conv_saved');
    expect(llmRequests[0].messages.map(m => m.content)).toEqual(['Saved question', 'Saved answer', 'Follow-up question']);
  });

  it('R1-10: a failed load shows the error with a Retry button and cannot send; Retry loads the chat', async () => {
    let failing = true;
    chatLoadHandler = caseId =>
      failing ? json(500, { error: 'boom' }) : json(200, { ...chatLoads[caseId], messages: [{ id: 'm1', role: 'user', content: 'Loaded on retry' }] });
    render(<Chat />);
    fireEvent.click(screen.getByText('Pick patient A'));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Could not load this patient's chat/);
    const box = screen.getByPlaceholderText(/Ask about orthopedic cases/);
    expect(box).toBeDisabled();
    fireEvent.change(box, { target: { value: 'Try to send' } });
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    expect(llmRequests).toHaveLength(0);

    failing = false;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Loaded on retry')).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/Ask about orthopedic cases/)).toBeEnabled();
  });

  it('R1-10: a slow load for A cannot fill B\'s chat', async () => {
    let releaseA!: (response: Response) => void;
    chatLoads.case_B = {
      caseTitle: 'Patient B', conversationId: 'conv_B',
      messages: [{ id: 'b1', role: 'user', content: 'B saved question' }],
    };
    chatLoadHandler = caseId =>
      caseId === 'case_A'
        ? new Promise<Response>(resolve => { releaseA = resolve; })
        : json(200, chatLoads.case_B);
    render(<Chat />);
    fireEvent.click(screen.getByText('Pick patient A'));
    await pickPatient('Pick patient B', 'Patient B');
    expect(await screen.findByText('B saved question')).toBeInTheDocument();

    await act(async () => {
      releaseA(json(200, {
        caseTitle: 'Patient A', conversationId: 'conv_A',
        messages: [{ id: 'a1', role: 'user', content: 'A saved question' }],
      }));
    });
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(screen.queryByText('A saved question')).not.toBeInTheDocument();
    expect(screen.getByText('B saved question')).toBeInTheDocument();

    await pickPatient('Pick patient A', 'Patient A');
    expect(await screen.findByText('A saved question')).toBeInTheDocument();
    expect(screen.queryByText('B saved question')).not.toBeInTheDocument();
  });

  it('R1-09: a late error from A\'s request stays in A\'s chat', async () => {
    let fail!: (response: Response) => void;
    llmHandler = () => new Promise<Response>(resolve => { fail = resolve; });
    render(<Chat />);
    await pickPatient('Pick patient A', 'Patient A');
    await ask('Question that will fail');
    await waitFor(() => expect(llmRequests).toHaveLength(1));
    await pickPatient('Pick patient B', 'Patient B');
    await act(async () => { fail(json(500, { error: 'Model request failed late', conversationId: 'conv_A' })); });
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(screen.queryByText(/Model request failed late/)).not.toBeInTheDocument();
    await pickPatient('Pick patient A', 'Patient A');
    expect(await screen.findByText(/Model request failed late/)).toBeInTheDocument();
  });

  it('R1-22: a vote that was not saved puts the button back and shows why', async () => {
    llmHandler = () => json(200, { content: 'An answer to vote on', conversationId: 'conv_v', decisionId: 'dec_1' });
    feedbackHandler = () => json(422, { success: false, error: 'Your vote was not saved: it did not match any answer on record.' });
    render(<Chat />);
    await ask('Question');
    await screen.findByText('An answer to vote on');
    fireEvent.click(helpful());
    expect(await screen.findByText(/Your vote was not saved/)).toBeInTheDocument();
    expect(helpful()).toBeEnabled();

    // Saved vote: the button stays pressed and no error is shown.
    feedbackHandler = () => json(200, { success: true });
    fireEvent.click(helpful());
    await waitFor(() => expect(helpful()).toBeDisabled());
    expect(screen.queryByText(/Your vote was not saved/)).not.toBeInTheDocument();
  });

  it('R1-09: a late failed vote lands on the answer that was voted on, not on the chat on screen', async () => {
    llmHandler = () => json(200, { content: 'A answer to vote on', conversationId: 'conv_A', decisionId: 'dec_1' });
    let failVote!: (response: Response) => void;
    feedbackHandler = () => new Promise<Response>(resolve => { failVote = resolve; });
    render(<Chat />);
    await pickPatient('Pick patient A', 'Patient A');
    await ask('Question');
    await screen.findByText('A answer to vote on');
    fireEvent.click(helpful());
    await pickPatient('Pick patient B', 'Patient B');
    await act(async () => { failVote(json(500, { success: false, error: 'Vote failed late' })); });
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(screen.queryByText(/Vote failed late/)).not.toBeInTheDocument();
    await pickPatient('Pick patient A', 'Patient A');
    expect(await screen.findByText(/Vote failed late/)).toBeInTheDocument();
  });
});

type StrategyRow = {
  strategy: string;
  totalDecisions: number;
  averageQuality: number | null;
  userSatisfaction: number | null;
  successRate: number | null;
  feedbackBreakdown: { positive: number; negative: number; neutral: number; total: number; satisfactionTrend: number[] };
};

function dashboardWith(strategies: StrategyRow[]) {
  vi.stubGlobal('fetch', vi.fn(async () => json(200, { success: true, data: { strategies, modes: [] } })));
}

describe('REVIEW_01 dashboard (F15, and the dashboard side of F9)', () => {
  const emptyFeedback = { positive: 0, negative: 0, neutral: 0, total: 0, satisfactionTrend: [] };

  it('F15: the Strategy tab shows a message, not a blank page, when no strategy has data', async () => {
    dashboardWith([
      { strategy: 'workflow', totalDecisions: 0, averageQuality: null, userSatisfaction: null, successRate: null, feedbackBreakdown: emptyFeedback },
    ]);
    render(<LearningDashboard />);
    fireEvent.click(await screen.findByRole('button', { name: /Strategy Performance/ }));
    expect(await screen.findByText(/No strategy data yet/)).toBeInTheDocument();
    expect(screen.queryByText(/Enable adaptive mode/)).not.toBeInTheDocument();
  });

  it('F9 (dashboard): answers with no votes show "No votes yet" and no percentage; a vote shows a score', async () => {
    dashboardWith([
      { strategy: 'workflow', totalDecisions: 3, averageQuality: null, userSatisfaction: null, successRate: null, feedbackBreakdown: { ...emptyFeedback, neutral: 3, total: 3 } },
    ]);
    const { unmount } = render(<LearningDashboard />);
    fireEvent.click(await screen.findByRole('button', { name: /Strategy Performance/ }));
    const card = (await screen.findByText('workflow')).closest('div.bg-slate-50') as HTMLElement;
    expect(within(card).getAllByText('No votes yet')).toHaveLength(3);
    expect(card.textContent).not.toMatch(/\d%/);
    unmount();

    dashboardWith([
      { strategy: 'workflow', totalDecisions: 3, averageQuality: 0.95, userSatisfaction: 1, successRate: 0.95, feedbackBreakdown: { ...emptyFeedback, positive: 1, neutral: 2, total: 3 } },
    ]);
    render(<LearningDashboard />);
    fireEvent.click(await screen.findByRole('button', { name: /Strategy Performance/ }));
    expect((await screen.findAllByText('95%')).length).toBe(2); // quality and success
    expect(screen.getByText('100%')).toBeInTheDocument();
    expect(screen.queryByText('No votes yet')).not.toBeInTheDocument();
  });
});
