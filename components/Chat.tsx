// components/Chat.tsx
'use client';
import type { WorkflowMetadata } from '@/app/lib/strategy/orchestrator';
import { useState, useRef, useEffect, useCallback, memo } from 'react';
import dynamic from 'next/dynamic';
import ReactMarkdown, { type Components } from 'react-markdown';
import TopNav from './TopNav';
import LeftToolbar, { ToolbarSettings } from './LeftToolbar';
import type { VoicePanelHandle } from './VoicePanel';

const VoicePanel = dynamic(() => import('./VoicePanel'), { ssr: false });
const DEBUG_VOICE = process.env.NEXT_PUBLIC_DEBUG_VOICE === 'true';
const DEBUG_METRICS = process.env.NEXT_PUBLIC_DEBUG_METRICS === 'true';

const userMarkdownComponents: Components = {
  p: ({ children }) => (
    <p className="whitespace-pre-wrap leading-relaxed font-medium text-white text-sm mb-2 last:mb-0">
      {children}
    </p>
  ),
  code: ({ children }) => (
    <code className="text-cyan-light bg-white/20 px-1.5 py-0.5 rounded text-xs">
      {children}
    </code>
  ),
  pre: ({ children }) => (
    <pre className="bg-slate-900/50 text-cyan-light p-3 rounded-lg overflow-x-auto text-xs my-2">
      {children}
    </pre>
  )
};

const assistantMarkdownComponents: Components = {
  p: ({ children }) => (
    <p className="whitespace-pre-wrap leading-relaxed font-normal text-slate-900 text-sm mb-2 last:mb-0">
      {children}
    </p>
  ),
  code: ({ children }) => (
    <code className="text-teal bg-slate-200 px-1.5 py-0.5 rounded text-xs font-mono">
      {children}
    </code>
  ),
  pre: ({ children }) => (
    <pre className="bg-slate-800 text-white p-4 rounded-lg overflow-x-auto text-xs my-3 border-2 border-slate-300">
      {children}
    </pre>
  ),
  ul: ({ children }) => (
    <ul className="list-disc list-inside text-slate-900 text-sm space-y-1 my-2">{children}</ul>
  ),
  ol: ({ children }) => (
    <ol className="list-decimal list-inside text-slate-900 text-sm space-y-1 my-2">{children}</ol>
  ),
  li: ({ children }) => (
    <li className="text-slate-900">{children}</li>
  ),
  h1: ({ children }) => (
    <h1 className="text-lg font-bold text-slate-900 mt-3 mb-2">{children}</h1>
  ),
  h2: ({ children }) => (
    <h2 className="text-base font-bold text-slate-900 mt-2 mb-1">{children}</h2>
  ),
  h3: ({ children }) => (
    <h3 className="text-sm font-bold text-slate-900 mt-2 mb-1">{children}</h3>
  ),
  strong: ({ children }) => (
    <strong className="font-bold text-slate-900">{children}</strong>
  ),
  em: ({ children }) => (
    <em className="italic text-slate-700">{children}</em>
  ),
  a: ({ children, href }) => (
    <a href={href} className="text-teal hover:text-cyan-light underline" target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  )
};

const UserMessageContent = memo(({ content }: { content: string }) => (
  <div className="prose prose-sm prose-invert max-w-none">
    <ReactMarkdown components={userMarkdownComponents}>
      {content}
    </ReactMarkdown>
  </div>
));

UserMessageContent.displayName = 'UserMessageContent';

const AssistantMessageContent = memo(({ content }: { content: string }) => (
  <div className="prose prose-sm prose-slate max-w-none">
    <ReactMarkdown components={assistantMarkdownComponents}>
      {content}
    </ReactMarkdown>
  </div>
));

AssistantMessageContent.displayName = 'AssistantMessageContent';

/** R1-51: Research mode sends only the medical terms of a question, and only after the operator approves. */
type EnsembleStatus = { agreement: number | null; lowConsensus: boolean; comparisonFailed?: boolean; failedModels?: string[] };

function ensembleStatus(metadata?: WorkflowMetadata): EnsembleStatus | undefined {
  if (metadata?.type === 'combined') return metadata.ensemble;
  if (metadata?.type === 'ensemble') return metadata;
}

type ResearchReport = { remote: boolean; terms: string[]; needsApproval: boolean; failedSources?: string[] };

interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  feedback?: 'positive' | 'negative' | null;
  isError?: boolean; // R1-15: an error bubble is shown but never sent to the model
  feedbackError?: string; // R1-22: the last vote did not save
  contextNote?: string; // R1-27: what was left out to fit the model's size limit
  lessonsUsed?: string[]; // R1-46: the approved lessons this answer used
  ensemble?: EnsembleStatus;
  research?: ResearchReport; // R1-51: what Research mode did, and whether it needs approval
  decisionId?: string; // For tracking strategy decisions and manual mode feedback
  learningContext?: {
    theme?: string;
    complexity?: number;
    temperature?: number;
    maxTokens?: number;
    toolsEnabled?: boolean;
    modelUsed?: string;


    mode?: string; // Track interaction mode (clinical-consult, surgical-planning, complications-risk, imaging-dx, rehab-rtp, evidence-brief, auto)
    modeInteractionId?: string;
  };
}

type LearningContext = NonNullable<Message['learningContext']>;
type StreamMetadata = {
  type: 'metadata';
  decisionId?: string;
  modeInteractionId?: string;
  modeUsed?: string;
  conversationId?: string;
  theme?: string;
  complexity?: number;
  temperature?: number;
  maxTokens?: number;
  modelUsed?: string;
  contextNote?: string | null;
  lessonsUsed?: string[];
  research?: ResearchReport | null;
};

// R1-29 (D8): what the server sends while a workflow runs.
type StreamEvent =
  | { type: 'progress'; phase: string; model: string; status: 'started' | 'done' | 'failed'; step?: number; steps?: number }
  | { type: 'text'; delta: string }
  | {
      type: 'final';
      content?: string;
      model?: string;
      autoSelectedModel?: string;
      decisionId?: string;
      modeInteractionId?: string;
      modeUsed?: string;
      conversationId?: string | null;
      contextNote?: string | null;
      lessonsUsed?: string[];
      research?: ResearchReport | null;
      workflowMetadata?: WorkflowMetadata;
      metadata?: { detectedTheme?: string; complexityScore?: number; temperature?: number; maxTokens?: number };
    }
  | { type: 'error'; error?: string; conversationId?: string | null; redFlagBlock?: string }
  | { type: 'cancelled'; conversationId?: string | null };

const PHASE_LABELS: Record<string, string> = {
  ensemble: 'Drafting',
  draft: 'Drafting',
  refine: 'Refining',
  review: 'Reviewing',
  validate: 'Checking',
  critique: 'Critiquing',
  compare: 'Comparing the drafts',
};

/** One line for the reader: what the workflow is doing now. */
const describeProgress = (event: Extract<StreamEvent, { type: 'progress' }>): string => {
  if (event.phase === 'single-model fallback') {
    return 'The multi-step workflow did not finish; answering with one model…';
  }
  const label = PHASE_LABELS[event.phase] ?? event.phase;
  const position = event.step && event.steps ? ` (step ${event.step} of ${event.steps})` : '';
  if (event.status === 'failed') return `${label} did not work (${event.model}); continuing…`;
  return `${label} with ${event.model}${position}…`;
};

const isStreamMetadata = (value: unknown): value is StreamMetadata => {
  if (!value || typeof value !== 'object') return false;
  return (value as { type?: string }).type === 'metadata';
};

// R1-07: one chat per patient, plus one chat for no patient.
const NO_PATIENT_KEY = '__no_patient__';

type ChatLoadState = 'loading' | 'ready' | 'error';

interface ChatState {
  messages: Message[];
  conversationId: string | null;
  input: string;
  isLoading: boolean;
  loadState: ChatLoadState;
  loadError?: string;
  patientName?: string;
  /** What the workflow is doing now, while a request is running (R1-29). */
  progress?: string;
}

const newChatState = (loadState: ChatLoadState): ChatState => ({
  messages: [],
  conversationId: null,
  input: '',
  isLoading: false,
  loadState,
});

export default function Chat() {
  const DEFAULT_MODEL = 'biomistral-7b-instruct';
  const WORKFLOW_LABEL = 'Multi-step workflow';
  const MESSAGE_WINDOW_STEP = 50;

  // State Management - one chat per patient (R1-07). Replies, errors and votes are
  // written to the chat that asked, never to whichever chat is on screen (R1-09).
  const [chats, setChats] = useState<Record<string, ChatState>>({
    [NO_PATIENT_KEY]: newChatState('ready'),
  });

  // Settings come from LeftToolbar
  // R1-51: approval to send the medical terms of a question to PubMed and Cochrane lasts for this browser session only.
  const [researchApproved, setResearchApproved] = useState(false);
  useEffect(() => {
    // Read after mount: the server render has no session storage.
    const stored = window.sessionStorage.getItem('orthoai.researchApproved') === '1';
    if (stored) setResearchApproved(true);
  }, []);
  const approveResearch = () => {
    window.sessionStorage.setItem('orthoai.researchApproved', '1');
    setResearchApproved(true);
  };
  const [currentSettings, setCurrentSettings] = useState<ToolbarSettings>({
    manualMode: '',
    enableTools: false,
    researchMode: false,
    voiceEnabled: false,
    memoryConsent: false,
    noStore: false,
    ragHybrid: false,
    ragChunking: false,
    ragTokenBudget: 1000,
    ragSummaryFrequency: 5,
    selectedCaseId: null,
    microphoneSensitivity: 1,
  });
  
  const caseKey = currentSettings.selectedCaseId ?? NO_PATIENT_KEY;
  const activeKey = currentSettings.noStore ? `temporary:${caseKey}` : caseKey;
  const chat = chats[activeKey] ?? newChatState(currentSettings.noStore || caseKey === NO_PATIENT_KEY ? 'ready' : 'loading');
  const { messages, input, isLoading, conversationId } = chat;

  const updateChat = useCallback((key: string, update: (current: ChatState) => ChatState) => {
    setChats(prev => ({
      ...prev,
      [key]: update(prev[key] ?? newChatState(key === NO_PATIENT_KEY || key.startsWith('temporary:') ? 'ready' : 'loading')),
    }));
  }, []);
  const setMessagesFor = useCallback(
    (key: string, update: (prev: Message[]) => Message[]) =>
      updateChat(key, current => ({ ...current, messages: update(current.messages) })),
    [updateChat]
  );
  const setConversationIdFor = useCallback(
    (key: string, id: string) => updateChat(key, current => ({ ...current, conversationId: id })),
    [updateChat]
  );
  const setInput = (value: string) => updateChat(activeKey, current => ({ ...current, input: value }));

  // Refs
  const activeKeyRef = useRef(activeKey);
  const requestedLoadsRef = useRef(new Set<string>());
  // R1-29: one running request per chat, so Cancel stops the right one.
  const abortControllersRef = useRef<Record<string, AbortController>>({});
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const userHasScrolledUp = useRef(false);
  const scrollRafRef = useRef<number | null>(null);
  const voicePanelRef = useRef<VoicePanelHandle | null>(null);
  const pendingSpeechRef = useRef<{ text: string; autoResume: boolean } | null>(null);
  const [visibleCount, setVisibleCount] = useState(MESSAGE_WINDOW_STEP);
  const [renderStart] = useState(() => (typeof performance !== 'undefined' ? performance.now() : 0));

  const attachVoicePanelRef = useCallback((instance: VoicePanelHandle | null) => {
    voicePanelRef.current = instance;
    if (instance && pendingSpeechRef.current) {
      const pending = pendingSpeechRef.current;
      pendingSpeechRef.current = null;
      instance.speakResponse(pending.text, pending.autoResume).catch(() => {});
    }
  }, []);

  // Auto-scroll to bottom of messages (only if user hasn't scrolled up)
  const scrollToBottom = useCallback(() => {
    if (!userHasScrolledUp.current) {
      if (scrollRafRef.current !== null) return;
      scrollRafRef.current = requestAnimationFrame(() => {
        scrollRafRef.current = null;
        messagesEndRef.current?.scrollIntoView({ behavior: 'auto' });
      });
    }
  }, []);

  // Detect when user scrolls up manually
  const handleScroll = useCallback(() => {
    const container = messagesContainerRef.current;
    if (!container) return;

    // Check if user is scrolled to bottom (within 50px threshold)
    const isAtBottom = container.scrollHeight - container.scrollTop - container.clientHeight < 50;
    userHasScrolledUp.current = !isAtBottom;
  }, []);

  useEffect(() => {
    scrollToBottom();
  }, [messages.length, isLoading, scrollToBottom]);

  // R1-10 (D4): load a patient's saved chat the first time that patient is selected.
  // The result is written to that patient's chat only, so a slow load for A cannot fill B.
  const loadPatientChat = useCallback(async (key: string) => {
    updateChat(key, current => ({ ...current, loadState: 'loading', loadError: undefined }));
    try {
      const response = await fetch(`/api/cases/${key}/chat`);
      if (!response.ok) {
        throw new Error(`Could not load this patient's chat (status ${response.status}).`);
      }
      const data = (await response.json()) as {
        caseTitle?: string;
        conversationId?: string | null;
        messages?: Array<{ id: string; role: 'user' | 'assistant'; content: string }>;
      };
      updateChat(key, current => ({
        ...current,
        loadState: 'ready',
        loadError: undefined,
        patientName: data.caseTitle,
        conversationId: current.conversationId ?? data.conversationId ?? null,
        // Restored answers have no decisionId, so they have no vote buttons.
        messages: current.messages.length > 0
          ? current.messages
          : (data.messages ?? []).map(message => ({
              id: message.id,
              role: message.role,
              content: message.content,
            })),
      }));
    } catch (error) {
      updateChat(key, current => ({
        ...current,
        loadState: 'error',
        loadError: error instanceof Error ? error.message : 'Could not load this patient\'s chat.',
      }));
    }
  }, [updateChat]);

  useEffect(() => {
    activeKeyRef.current = activeKey;
    // Stop speech and drop queued speech from the chat that was on screen.
    voicePanelRef.current?.stop();
    pendingSpeechRef.current = null;
    if (!currentSettings.noStore && activeKey !== NO_PATIENT_KEY && !requestedLoadsRef.current.has(activeKey)) {
      requestedLoadsRef.current.add(activeKey);
      void loadPatientChat(activeKey);
    }
  }, [activeKey, currentSettings.noStore, loadPatientChat]);

  // Keep the visible window no larger than the message list
  if (messages.length < visibleCount) {
    setVisibleCount(messages.length);
  }

  useEffect(() => {
    return () => {
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (DEBUG_METRICS && typeof performance !== 'undefined') {
      const renderTime = performance.now() - renderStart;
      console.log(`[Metrics] Chat initial render: ${Math.round(renderTime)}ms`);
    }
  }, [renderStart]);

  // Memory consent is now handled by LeftToolbar

  /**
   * Strip markdown formatting for TTS (so it sounds natural when spoken)
   */
  const stripMarkdownForSpeech = useCallback((text: string): string => {
    return text
      // Remove code blocks entirely
      .replace(/```[\s\S]*?```/g, '')
      // Remove inline code
      .replace(/`([^`]+)`/g, '$1')
      // Remove bold/italic
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/\*([^*]+)\*/g, '$1')
      .replace(/__([^_]+)__/g, '$1')
      .replace(/_([^_]+)_/g, '$1')
      // Remove links but keep text
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      // Remove headers
      .replace(/^#{1,6}\s+/gm, '')
      // Remove list markers
      .replace(/^[-*+]\s+/gm, '')
      .replace(/^\d+\.\s+/gm, '')
      // Clean up extra whitespace
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }, []);

  /**
   * Send message to LLM (called by text input or voice transcript)
   */
  const handleSendMessage = async (textToSend?: string) => {
    // Everything below is bound to the chat that was on screen when Send was pressed.
    const key = activeKey;
    const sendingCaseId = currentSettings.selectedCaseId;
    const noStore = currentSettings.noStore;
    const messageText = textToSend || input;
    if (!messageText.trim() || isLoading || chat.loadState !== 'ready') return;

    const userId = Date.now().toString();
    const userMsg: Message = { id: userId, role: 'user', content: messageText };
    // R1-15: error bubbles and extra fields never go to the model.
    const requestMessages = [
      ...messages.filter(message => !message.isError),
      userMsg,
    ].map(message => ({ role: message.role, content: message.content }));

    // Update messages and clear input
    updateChat(key, current => ({
      ...current,
      messages: [...current.messages, userMsg],
      input: '',
      isLoading: true,
    }));

    // Reset scroll flag so auto-scroll resumes for new messages
    userHasScrolledUp.current = false;

    // R1-29: text shown while streaming sits in a placeholder bubble until the finished answer arrives.
    let placeholderAdded = false;
    let streamingPlaceholderId: string | null = null;
    let cancelledNoted = false;
    let redFlagBlock = '';
    const removePlaceholder = (chatKey: string) => {
      if (placeholderAdded && streamingPlaceholderId) {
        const id = streamingPlaceholderId;
        placeholderAdded = false;
        streamingPlaceholderId = null;
        setMessagesFor(chatKey, prev => prev.filter(msg => msg.id !== id));
      }
    };
    // Not sent to the model on the next question (same rule as an error bubble, R1-15).
    const cancelNote = (): Message => ({
      id: `cancelled-${Date.now()}`,
      role: 'assistant',
      content: 'Stopped. This answer was not saved.',
      isError: true,
    });

    try {
      // Notify voice system that LLM is thinking
      if (currentSettings.voiceEnabled) {
        voicePanelRef.current?.setThinking();
      }

      // R1-29 (D8): ask for a stream. A workflow answers with progress and text events and a final
      // event; a single model answers with text as it writes it, and a workflow that failed answers
      // with one JSON reply. All are handled.
      const controller = new AbortController();
      abortControllersRef.current[key] = controller;

      const response = await fetch('/api/llm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          model: DEFAULT_MODEL,
          messages: requestMessages,
          stream: true,
          enableTools: currentSettings.enableTools,
          researchMode: currentSettings.researchMode,
          researchApproved: researchApproved,
          useMemory: currentSettings.memoryConsent,
          noStore,
          memoryPreferences: {
            rag_hybrid: currentSettings.ragHybrid,
            rag_chunking: currentSettings.ragChunking,
            rag_token_budget: currentSettings.ragTokenBudget,
            rag_summary_frequency: currentSettings.ragSummaryFrequency,
          },
          manualModeOverride: currentSettings.manualMode || undefined,
          conversationId: conversationId || undefined,
          caseId: sendingCaseId || undefined
        })
      });

      if (!response.ok) {
        // R1-08: an error reply carries the conversation ID, so a retry reuses it.
        const errorBody = (await response.json().catch(() => null)) as
          | { error?: string; conversationId?: string | null; redFlagBlock?: string }
          | null;
        if (errorBody?.conversationId) {
          setConversationIdFor(key, errorBody.conversationId);
        }
        redFlagBlock = errorBody?.redFlagBlock ?? '';
        throw new Error(errorBody?.error || 'API error');
      }

      const aiId = (Date.now() + 1).toString();
      const contentType = response.headers?.get?.('content-type') ?? '';

      if (!contentType.includes('text/event-stream')) {
        // One JSON reply
        const data = await response.json();
        if (data.conversationId) {
          setConversationIdFor(key, data.conversationId);
        }
        const content = data.content || '';

        const aiMsg: Message = {
          id: aiId,
          role: 'assistant',
          content,
          contextNote: data.contextNote || undefined,
          lessonsUsed: Array.isArray(data.lessonsUsed) && data.lessonsUsed.length > 0 ? data.lessonsUsed : undefined,
          research: data.research || undefined,
          ensemble: ensembleStatus(data.workflowMetadata),
          decisionId: noStore ? undefined : data.decisionId || aiId, // Use decisionId or fallback to message ID
          learningContext: {
            theme: data.metadata?.detectedTheme,
            complexity: data.metadata?.complexityScore,
            temperature: data.metadata?.temperature,
            maxTokens: data.metadata?.maxTokens,
            toolsEnabled: currentSettings.enableTools,
            modelUsed: data.model || data.autoSelectedModel || DEFAULT_MODEL,
            mode: data.modeUsed || currentSettings.manualMode || 'auto', // Track which mode was used
            modeInteractionId: data.modeInteractionId || aiId,
          }
        };

        setMessagesFor(key, prev => [...prev, aiMsg]);

        // Speak response if voice enabled (strip markdown for natural speech)
        if (currentSettings.voiceEnabled && content && activeKeyRef.current === key) {
          const cleanedContent = stripMarkdownForSpeech(content);
          if (voicePanelRef.current) {
            await voicePanelRef.current.speakResponse(cleanedContent, true);
          } else {
            pendingSpeechRef.current = { text: cleanedContent, autoResume: true };
          }
        }
      } else if (response.body) {
        // Events: progress while the workflow runs, text as the last step writes it, then the finished
        // answer. The finished answer is what was saved, so it replaces any text shown so far.
        let streamDecisionId: string | undefined;
        let streamLearningContext: LearningContext | undefined;
        let streamContextNote: string | undefined;
        let streamLessons: string[] | undefined;
        let streamEnsemble: EnsembleStatus | undefined;
        let streamResearch: ResearchReport | undefined;
        let streamedText = '';
        let finalContent: string | null = null;

        const showText = (text: string) => {
          streamedText = text;
          if (!placeholderAdded) {
            placeholderAdded = true;
            streamingPlaceholderId = aiId;
            setMessagesFor(key, prev => [...prev, { id: aiId, role: 'assistant', content: text }]);
          } else {
            setMessagesFor(key, prev => prev.map(msg => (msg.id === aiId ? { ...msg, content: text } : msg)));
          }
        };

        const handleEvent = (parsed: unknown) => {
          if (isStreamMetadata(parsed)) {
            if (parsed.decisionId) streamDecisionId = parsed.decisionId;
            if (parsed.conversationId) setConversationIdFor(key, parsed.conversationId);
            if (parsed.contextNote) streamContextNote = parsed.contextNote;
            if (parsed.lessonsUsed?.length) streamLessons = parsed.lessonsUsed;
            if (parsed.research) streamResearch = parsed.research;
            streamLearningContext = {
              theme: parsed.theme,
              complexity: parsed.complexity,
              temperature: parsed.temperature,
              maxTokens: parsed.maxTokens,
              toolsEnabled: currentSettings.enableTools,
              modelUsed: parsed.modelUsed || DEFAULT_MODEL,
              mode: parsed.modeUsed || currentSettings.manualMode || 'auto',
              modeInteractionId: parsed.modeInteractionId || aiId,
            };
            return;
          }

          const event = parsed as Partial<StreamEvent> & { choices?: Array<{ delta?: { content?: string } }> };
          if (event.type === 'progress') {
            updateChat(key, current => ({ ...current, progress: describeProgress(event as Extract<StreamEvent, { type: 'progress' }>) }));
          } else if (event.type === 'text') {
            showText(streamedText + (event as Extract<StreamEvent, { type: 'text' }>).delta);
          } else if (event.type === 'final') {
            const final = event as Extract<StreamEvent, { type: 'final' }>;
            finalContent = final.content ?? streamedText;
            showText(finalContent);
            if (final.conversationId) setConversationIdFor(key, final.conversationId);
            streamDecisionId = final.decisionId || streamDecisionId;
            streamContextNote = final.contextNote || streamContextNote;
            if (final.lessonsUsed?.length) streamLessons = final.lessonsUsed;
            streamEnsemble = ensembleStatus(final.workflowMetadata);
            if (final.research) streamResearch = final.research;
            streamLearningContext = {
              theme: final.metadata?.detectedTheme,
              complexity: final.metadata?.complexityScore,
              temperature: final.metadata?.temperature,
              maxTokens: final.metadata?.maxTokens,
              toolsEnabled: currentSettings.enableTools,
              modelUsed: final.model || final.autoSelectedModel || streamLearningContext?.modelUsed || DEFAULT_MODEL,
              mode: final.modeUsed || currentSettings.manualMode || 'auto',
              modeInteractionId: final.modeInteractionId || streamLearningContext?.modeInteractionId || aiId,
            };
          } else if (event.type === 'error') {
            const failure = event as Extract<StreamEvent, { type: 'error' }>;
            if (failure.conversationId) setConversationIdFor(key, failure.conversationId);
            redFlagBlock = failure.redFlagBlock ?? '';
            throw new Error(failure.error || 'API error');
          } else if (event.type === 'cancelled') {
            cancelledNoted = true;
            removePlaceholder(key);
            setMessagesFor(key, prev => [...prev, cancelNote()]);
          } else {
            // A plain model chunk (single-model answer without a workflow)
            const delta = event.choices?.[0]?.delta?.content || '';
            if (delta) showText(streamedText + delta);
          }
        };

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            const lines = (buffer + decoder.decode(value, { stream: true })).split('\n');
            buffer = lines.pop() || '';
            for (const line of lines) {
              if (!line.startsWith('data: ')) continue;
              const data = line.slice(6);
              if (data === '[DONE]') continue;
              let parsed: unknown;
              try {
                parsed = JSON.parse(data);
              } catch {
                continue; // skip invalid JSON lines
              }
              handleEvent(parsed);
            }
          }
          const finalLine = buffer.trim();
          if (finalLine.startsWith('data: ') && finalLine.slice(6) !== '[DONE]') {
            try {
              handleEvent(JSON.parse(finalLine.slice(6)));
            } catch (error) {
              if (error instanceof Error && !(error instanceof SyntaxError)) throw error;
            }
          }
        } finally {
          reader.releaseLock();
        }

        if (!cancelledNoted) {
          // The decision ID is always set (even for manual mode) so the answer can be voted on.
          const settledContent = finalContent ?? streamedText;
          const finalDecisionId = noStore ? undefined : streamDecisionId || aiId;
          setMessagesFor(key, prev => prev.map(msg =>
            msg.id === aiId
              ? {
                  ...msg,
                  content: settledContent,
                  contextNote: streamContextNote,
                  lessonsUsed: streamLessons,
                  research: streamResearch,
                  ensemble: streamEnsemble,
                  decisionId: finalDecisionId,
                  learningContext: streamLearningContext || {
                    modelUsed: DEFAULT_MODEL,
                    mode: currentSettings.manualMode || 'auto',
                    modeInteractionId: aiId,
                  },
                }
              : msg
          ));
          placeholderAdded = false;
          streamingPlaceholderId = null;

          // Speak full response if voice enabled (strip markdown for natural speech)
          if (currentSettings.voiceEnabled && settledContent && activeKeyRef.current === key) {
            const cleanedContent = stripMarkdownForSpeech(settledContent);
            if (voicePanelRef.current) {
              await voicePanelRef.current.speakResponse(cleanedContent, true);
            } else {
              pendingSpeechRef.current = { text: cleanedContent, autoResume: true };
            }
          }
        }
      }

    } catch (error: unknown) {
      // Text shown so far was never confirmed as the saved answer, so it is removed.
      removePlaceholder(key);
      if (!cancelledNoted && (abortControllersRef.current[key]?.signal.aborted || (error as Error)?.name === 'AbortError')) {
        // R1-29: Cancel. The model request was stopped and no answer was saved.
        cancelledNoted = true;
        setMessagesFor(key, prev => [...prev, cancelNote()]);
      } else if (!cancelledNoted) {
        console.error('[Chat] Send message error:', error);
        const errorMsg: Message = {
          id: Date.now().toString(),
          role: 'assistant',
          content: `${redFlagBlock}Error: ${(error as Error).message}`,
          isError: true,
        };
        setMessagesFor(key, prev => [...prev, errorMsg]);
      }
    } finally {
      delete abortControllersRef.current[key];
      updateChat(key, current => ({ ...current, isLoading: false, progress: undefined }));
    }
  };

  /** Cancel button: stops the running request of the chat on screen (R1-29). */
  const handleCancel = () => {
    abortControllersRef.current[activeKey]?.abort();
  };

  const handleKeyPress = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSendMessage();
    }
  };

  const hiddenCount = Math.max(0, messages.length - visibleCount);
  const visibleMessages = hiddenCount > 0 ? messages.slice(-visibleCount) : messages;

  // Handle user feedback for continuous learning
  const handleFeedback = async (messageId: string, feedback: 'positive' | 'negative') => {
    // Bound to the chat the vote was cast in (R1-09).
    const key = activeKey;
    const message = messages.find(m => m.id === messageId);
    if (!message || !message.decisionId) return;

    // Find the corresponding user message for context
    const messageIndex = messages.findIndex(m => m.id === messageId);
    const userMessage = messageIndex > 0 ? messages[messageIndex - 1] : null;

    // Update UI immediately
    setMessagesFor(key, prev => prev.map(msg =>
      msg.id === messageId ? { ...msg, feedback, feedbackError: undefined } : msg
    ));

    // R1-22: if nothing was saved, put the button back and show the failure.
    const restoreButton = (reason: string) => {
      setMessagesFor(key, prev => prev.map(msg =>
        msg.id === messageId ? { ...msg, feedback: undefined, feedbackError: reason } : msg
      ));
    };

    // Send feedback to backend for learning
    try {
      const response = await fetch('/api/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messageId,
          decisionId: message.decisionId,
          modeInteractionId: message.learningContext?.modeInteractionId,
          feedback,
          conversationId: chats[key]?.conversationId ?? undefined,
          // Learning context for continuous improvement
          userMessage: userMessage?.content,
          ...message.learningContext
        })
      });
      const body = (await response.json().catch(() => null)) as { success?: boolean; error?: string } | null;
      if (!response.ok || body?.success === false) {
        restoreButton(body?.error || 'Your vote was not saved. Please try again.');
        return;
      }
      console.log('[Feedback] Feedback submitted successfully with learning context');
    } catch (error) {
      console.error('[Feedback] Error submitting feedback:', error);
      restoreButton('Your vote was not saved. Please try again.');
    }
  };

  return (
    <div className="flex h-full w-full flex-col overflow-hidden">
      {/* Sticky Top Navigation */}
      <TopNav
        messageCount={messages.length}
      />

      {/* Main Chat Container - Professional Light Background */}
      <div className="flex-1 min-h-0 px-6 pb-8 pt-6 overflow-hidden box-border bg-linear-to-br from-slate-50 via-cyan-50/30 to-slate-50">
        <div className="max-w-6xl mx-auto flex flex-col gap-4 h-full min-h-0 overflow-hidden">
          <div className="flex flex-col md:flex-row gap-6 flex-1 min-h-0">
            <LeftToolbar
              onSettingsChange={setCurrentSettings}
            />
            <div className="flex-1 flex flex-col gap-6 min-h-0">

              {/* Which chat this is (R1-07) */}
              <div className="text-xs font-bold text-slate-600 tracking-wide" data-testid="chat-owner">
                {caseKey === NO_PATIENT_KEY
                  ? 'Chat: no patient selected'
                  : `Chat for patient: ${chat.patientName ?? chats[caseKey]?.patientName ?? (currentSettings.noStore ? 'selected patient' : 'loading…')}`}
              </div>

              {/* Messages Container */}
              <div className="flex-1 flex flex-col bg-linear-to-br from-orange-50/95 to-rose-50/85 backdrop-blur-lg rounded-3xl p-8 border border-orange-200/60 shadow-inner shadow-orange-100/40 overflow-hidden min-h-0">
                <div
                  ref={messagesContainerRef}
                  onScroll={handleScroll}
                  className="flex-1 overflow-y-auto pr-3 scrollbar-thin scrollbar-thumb-orange-400/60 scrollbar-track-transparent space-y-5"
                >
                  {chat.loadState === 'loading' ? (
                    <div className="flex flex-col items-center justify-center h-full text-slate-500 text-sm" role="status">
                      Loading this patient&apos;s chat…
                    </div>
                  ) : chat.loadState === 'error' ? (
                    <div className="flex flex-col items-center justify-center h-full gap-3 text-sm" role="alert">
                      <p className="text-red-700 font-medium">{chat.loadError}</p>
                      <button
                        onClick={() => void loadPatientChat(activeKey)}
                        className="px-4 py-2 rounded-xl text-xs font-bold bg-slate-200 text-slate-800 hover:bg-slate-300"
                      >
                        Retry
                      </button>
                    </div>
                  ) : messages.length === 0 ? (
                    // Empty State
                    <div className="flex flex-col items-center justify-center h-full text-slate-400">
                      <div className="w-24 h-24 mb-6 rounded-2xl bg-linear-to-r from-cyan-light/30 to-teal/30 border-2 border-cyan-light/40 animate-pulse shadow-lg" />
                      <p className="text-lg font-bold text-slate-500 tracking-tight">
                        Select your OrthoAI mode
                      </p>
                      <p className="text-xs mt-3 opacity-70 font-medium text-slate-400">
                        Clinical consult • Surgical planning • Complications • Imaging • Rehab • Evidence
                      </p>
                    </div>
                  ) : (
                    <>
                      {hiddenCount > 0 && (
                        <div className="flex justify-center">
                          <button
                            onClick={() => setVisibleCount(prev => Math.min(messages.length, prev + MESSAGE_WINDOW_STEP))}
                            className="text-xs font-medium text-slate-600 bg-white/80 border border-slate-200 px-3 py-1 rounded-full shadow-sm hover:bg-white hover:text-slate-800 transition-colors"
                          >
                            Show earlier messages ({hiddenCount})
                          </button>
                        </div>
                      )}
                      {/* Message List */}
                      {visibleMessages.map((msg: Message) => (
                        <div
                          key={msg.id}
                          className={`flex ${
                            msg.role === 'user' ? 'justify-end' : 'justify-start'
                          } animate-in slide-in-from-bottom-3 duration-300 ease-out`}
                          style={{ contentVisibility: 'auto' }}
                        >
                          {msg.role === 'user' ? (
                            // User Message - Right aligned with teal/cyan gradient
                            <div className="max-w-2xl p-6 rounded-2xl shadow-lg border-2 border-teal/50 bg-linear-to-br from-teal/90 to-cyan-light/80 text-white hover:shadow-xl hover:shadow-teal/40 transition-all duration-200 hover:border-teal/70">
                              <UserMessageContent content={msg.content} />
                            </div>
                          ) : (
                            // Assistant Message - Left aligned with slate background
                            <div className="max-w-2xl">
                              <div className={`p-6 rounded-2xl shadow-md border-2 text-slate-900 transition-all duration-200 ${
                                msg.isError
                                  ? 'border-red-300 bg-red-50'
                                  : 'border-slate-200 bg-slate-100/80 hover:shadow-lg hover:shadow-teal/20 hover:bg-slate-100 hover:border-slate-300'
                              }`}>
                                <AssistantMessageContent content={msg.content} />
                              </div>
                              {msg.contextNote && (
                                <p className="mt-1 ml-2 text-xs font-medium text-slate-600" data-testid="context-note">
                                  {msg.contextNote}
                                </p>
                              )}
                              {msg.lessonsUsed && msg.lessonsUsed.length > 0 && (
                                <p className="mt-1 ml-2 text-xs font-medium text-slate-600" data-testid="lessons-used" title={msg.lessonsUsed.join(', ')}>
                                  Used {msg.lessonsUsed.length} approved {msg.lessonsUsed.length === 1 ? 'lesson' : 'lessons'}. <a className="underline" href="/lessons">Review lessons</a>
                                </p>
                              )}
                              {msg.ensemble?.lowConsensus && (
                                <p className="mt-1 ml-2 text-xs font-medium text-amber-800" data-testid="ensemble-consensus">
                                  {msg.ensemble.agreement !== null
                                    ? 'The model drafts disagree on the diagnosis or the plan.'
                                    : msg.ensemble.comparisonFailed
                                      ? 'Model agreement unknown. The drafts could not be compared.'
                                      : 'Model agreement unknown. Only one model answered.'}
                                  {Boolean(msg.ensemble.failedModels?.length) && ` Unavailable: ${msg.ensemble.failedModels?.join(', ')}.`}
                                </p>
                              )}
                              {msg.research?.needsApproval && msg.research.terms.length > 0 && (
                                <p className="mt-1 ml-2 text-xs font-medium text-amber-800" data-testid="research-approval">
                                  Research mode did not search PubMed or Cochrane: it needs your approval. It would send only these terms: {msg.research.terms.join(', ')}.{' '}
                                  <button className="underline" onClick={() => approveResearch()}>Allow for this session</button>
                                </p>
                              )}
                              {msg.research?.remote && (
                                <p className="mt-1 ml-2 text-xs font-medium text-slate-600" data-testid="research-sent">
                                  Research search terms: {msg.research.terms.join(', ')}.
                                </p>
                              )}
                              {msg.research?.failedSources && msg.research.failedSources.length > 0 && (
                                <p role="status" className="mt-1 ml-2 text-xs font-medium text-amber-800">
                                  Search failed for {msg.research.failedSources.join(', ')}. Evidence for this answer may be limited.
                                </p>
                              )}
                              {msg.feedbackError && (
                                <p role="alert" className="mt-1 ml-2 text-xs font-medium text-red-700">
                                  {msg.feedbackError}
                                </p>
                              )}

                              {/* Feedback Buttons - Continuous Learning UI - Now available for ALL modes! */}
                              {msg.decisionId && (
                                <div className="flex gap-2 mt-2 ml-2">
                                  <button
                                    onClick={() => handleFeedback(msg.id, 'positive')}
                                    disabled={msg.feedback !== undefined}
                                    className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all duration-200 ${
                                      msg.feedback === 'positive'
                                        ? 'bg-green-500 text-white shadow-md'
                                        : 'bg-slate-200 text-slate-600 hover:bg-green-100 hover:text-green-700 disabled:opacity-40'
                                    }`}
                                    title="Good response - helps the AI learn"
                                  >
                                    👍 Helpful
                                  </button>
                                  <button
                                    onClick={() => handleFeedback(msg.id, 'negative')}
                                    disabled={msg.feedback !== undefined}
                                    className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all duration-200 ${
                                      msg.feedback === 'negative'
                                        ? 'bg-red-500 text-white shadow-md'
                                        : 'bg-slate-200 text-slate-600 hover:bg-red-100 hover:text-red-700 disabled:opacity-40'
                                    }`}
                                    title="Poor response - helps the AI improve"
                                  >
                                    👎 Not Helpful
                                  </button>
                                </div>
                              )}
                        </div>
                      )}
                    </div>
                  ))}

                  {/* Loading Indicator */}
                  {isLoading && (
                    <div className="flex justify-start animate-in slide-in-from-bottom-3 duration-300">
                      <div className="p-6 rounded-2xl bg-slate-100/80 text-slate-900 border-2 border-slate-200 shadow-md">
                        <div className="flex items-center gap-3">
                          <div className="flex space-x-2">
                            <div className="w-2.5 h-2.5 bg-cyan-light rounded-full animate-bounce [animation-delay:0s]" />
                            <div className="w-2.5 h-2.5 bg-teal rounded-full animate-bounce [animation-delay:0.1s]" />
                            <div className="w-2.5 h-2.5 bg-yellow rounded-full animate-bounce [animation-delay:0.2s]" />
                          </div>
                          <span className="text-xs font-medium text-slate-600 ml-1" role="status">
                            {chat.progress ?? `${currentSettings.voiceEnabled ? 'Listening...' : 'Thinking...'} (${WORKFLOW_LABEL})`}
                          </span>
                          <button
                            type="button"
                            onClick={handleCancel}
                            className="ml-3 px-3 py-1 rounded-lg text-xs font-bold bg-slate-200 text-slate-800 hover:bg-red-100 hover:text-red-700 border border-slate-300"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </>
              )}

              {/* Scroll Anchor */}
              <div ref={messagesEndRef} />
            </div>
          </div>
            </div>
          </div>

          {/* Input Area - Voice or Text Mode */}
          {currentSettings.voiceEnabled ? (
            // Voice Mode - Seamless Conversation Loop
            <VoicePanel
              ref={attachVoicePanelRef}
              enabled={currentSettings.voiceEnabled}
              isLoading={isLoading}
              microphoneSensitivity={currentSettings.microphoneSensitivity}
              onTranscript={(text) => {
                if (DEBUG_VOICE) {
                  console.log('[Chat] Voice transcript received:', text);
                }
                handleSendMessage(text);
              }}
              onError={(error) => {
                console.error('[Chat] Voice error:', error);
              }}
              onToggle={() => {
                setCurrentSettings(prev => ({ ...prev, voiceEnabled: !prev.voiceEnabled }));
              }}
            />
          ) : (
            // Text Mode - Input Area
            <div className="flex gap-3 p-2 bg-white/80 backdrop-blur-lg rounded-2xl border-2 border-cyan-light/40 shadow-xl hover:border-cyan-light/60 transition-all duration-200 hover:shadow-2xl">
              <textarea
                ref={inputRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyPress}
                placeholder="Ask about orthopedic cases, surgical planning, complications, imaging, rehab, or evidence... (Enter to send)"
                className="flex-1 p-5 bg-transparent text-slate-900 placeholder-slate-400 border-0 resize-none focus:outline-none focus:ring-2 focus:ring-teal/60 rounded-xl min-h-11 max-h-32 font-medium text-sm transition-all duration-200"
                rows={1}
                disabled={isLoading || chat.loadState !== 'ready'}
              />
              <button
                onClick={() => handleSendMessage()}
                disabled={isLoading || chat.loadState !== 'ready' || !input.trim()}
                className="px-8 py-5 bg-linear-to-r from-yellow/90 to-peach/90 text-slate-900 font-bold rounded-xl shadow-lg hover:shadow-yellow/40 transition-all duration-200 disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap hover:scale-105 active:scale-95 text-sm tracking-wide border-2 border-slate-900/20"
              >
                Send
              </button>
            </div>
          )}

          {/* Footer - Status Info */}
          <div className="text-xs text-slate-500 text-center pt-4 border-t border-cyan-light/20 font-medium tracking-widest">
            🔒 Offline • M4 Optimized • {WORKFLOW_LABEL} • {messages.length} messages
            {currentSettings.manualMode && ` • ${
              currentSettings.manualMode === 'clinical-consult'
                ? '🩺'
                : currentSettings.manualMode === 'surgical-planning'
                ? '🧰'
                : currentSettings.manualMode === 'complications-risk'
                ? '⚠️'
                : currentSettings.manualMode === 'imaging-dx'
                ? '🧠'
                : currentSettings.manualMode === 'rehab-rtp'
                ? '🏃'
                : '📌'
            } ${currentSettings.manualMode}`}
            {currentSettings.voiceEnabled && ' • 🎤 Voice Active'}
            {currentSettings.selectedCaseId && ' • 📋 Case Context Active'}
            {currentSettings.noStore && ' • No-store chat'}
            {currentSettings.researchMode && !currentSettings.noStore && ' • 📚 Research Mode'}
          </div>
        </div>
      </div>
    </div>
  );
}
