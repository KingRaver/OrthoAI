// REVIEW_01 Phase 1 (R1-09): a spoken reply. The chat is fixed at the moment of sending, so an
// answer is spoken only if the chat that asked is still on screen, and speech stops on a switch.
// The real Chat component is rendered; the network, the side toolbar and the voice panel are
// replaced. The fake voice panel records what it is told to speak and when it is told to stop.

import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const voice = vi.hoisted(() => ({
  speakResponse: vi.fn(async () => undefined),
  setThinking: vi.fn(),
  stop: vi.fn(),
}));

vi.mock('next/dynamic', async () => {
  const react = await import('react');
  type PanelProps = { onTranscript: (text: string) => void };
  const FakeVoicePanel = react.forwardRef<unknown, PanelProps>(({ onTranscript }, ref) => {
    react.useImperativeHandle(ref, () => voice);
    return react.createElement(
      'button',
      { onClick: () => onTranscript('Spoken question') },
      'Say a question'
    );
  });
  FakeVoicePanel.displayName = 'FakeVoicePanel';
  return { default: () => FakeVoicePanel };
});
vi.mock('react-markdown', () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/components/LeftToolbar', () => ({
  default: ({ onSettingsChange }: { onSettingsChange: (settings: Record<string, unknown>) => void }) => {
    const base = {
      manualMode: '', enableTools: false, researchMode: false, voiceEnabled: true, memoryConsent: false,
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

type LlmRequest = { messages: Array<{ role: string; content: string }>; conversationId?: string; caseId?: string };
let llmRequests: LlmRequest[];
let llmHandler: (request: LlmRequest) => Promise<Response> | Response;

const json = (status: number, body: unknown) =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body }) as unknown as Response;

beforeEach(() => {
  llmRequests = [];
  llmHandler = () => json(200, { content: 'ok', conversationId: 'conv_default' });
  voice.speakResponse.mockClear();
  voice.setThinking.mockClear();
  voice.stop.mockClear();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: { body?: string }) => {
      const chatMatch = /\/api\/cases\/(case_[AB])\/chat$/.exec(url);
      if (chatMatch) {
        return json(200, { caseTitle: `Patient ${chatMatch[1].slice(-1)}`, conversationId: null, messages: [] });
      }
      if (url === '/api/llm') {
        const request = JSON.parse(init?.body ?? '{}') as LlmRequest;
        llmRequests.push(request);
        return llmHandler(request);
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

async function sayQuestion() {
  const button = await screen.findByRole('button', { name: 'Say a question' });
  fireEvent.click(button);
}

describe('REVIEW_01 spoken replies (R1-09)', () => {
  it('speaks the answer when the chat that asked is still on screen', async () => {
    llmHandler = () => json(200, { content: 'Answer for A', conversationId: 'conv_A', decisionId: 'dec_1' });
    render(<Chat />);

    await pickPatient('Pick patient A', 'Patient A');
    await sayQuestion();
    await screen.findByText('Answer for A');

    await waitFor(() => expect(voice.speakResponse).toHaveBeenCalledTimes(1));
    expect(voice.speakResponse).toHaveBeenCalledWith('Answer for A', true);
  });

  it('stops speech on a switch and never speaks A\'s late answer while B is on screen', async () => {
    let release!: (response: Response) => void;
    llmHandler = () => new Promise<Response>(resolve => { release = resolve; });
    render(<Chat />);

    await pickPatient('Pick patient A', 'Patient A');
    await sayQuestion();
    await waitFor(() => expect(llmRequests).toHaveLength(1));
    voice.stop.mockClear();

    // Switch while A's answer is still loading: speech is stopped.
    await pickPatient('Pick patient B', 'Patient B');
    expect(voice.stop).toHaveBeenCalled();

    // A's answer arrives late. It is neither shown in B's chat nor spoken.
    await act(async () => {
      release(json(200, { content: 'Late answer for A', conversationId: 'conv_A', decisionId: 'dec_1' }));
    });
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByText('Late answer for A')).not.toBeInTheDocument();
    expect(voice.speakResponse).not.toHaveBeenCalled();

    // Back on A, the answer is in A's chat; it was not spoken late.
    await pickPatient('Pick patient A', 'Patient A');
    expect(screen.getByText('Late answer for A')).toBeInTheDocument();
    expect(voice.speakResponse).not.toHaveBeenCalled();
  });
});
