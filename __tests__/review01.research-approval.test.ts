// @vitest-environment node
//
// REVIEW_01 Phase 5 (R1-51, D14, Q12): text goes to PubMed and Cochrane only as approved medical terms.
// The real chat route, the real evidence and sync routes, and the real knowledge base. Only the two outbound clients are replaced by
// recorders, and `fetch` is a trap, so any request that tried to leave this computer with the question in it would be seen.
// With a planted name, date, age and record number in the question: no request leaves before approval, after approval only the
// stripped terms leave, and a refused or unavailable check sends nothing.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import Database from 'better-sqlite3';
import { detectRedFlags } from '@/app/lib/clinical/decisionSupport';
import type { PubMedClient as PubMed } from '@/app/lib/knowledge/evidence/pubmedClient';
import { enterTempApp, type Review01Env } from './helpers/review01-env';
import { decideRemote, proposeRemoteTerms } from '@/app/lib/learning/researchTerms';

// The document search needs an embedding server; it is not what is under test. The evidence search and the remote clients are real.
vi.mock('@/app/lib/knowledge', () => ({ getKnowledgeManager: () => ({ search: async () => [] }) }));

let env: Review01Env;
let memoryModule: typeof import('@/app/lib/memory');
let POST: (req: NextRequest) => Promise<Response>;
let actualPubMedSearch: PubMed['search'];
let sentOut: Array<{ source: string; query: string }>;
let networkAttempts: string[];

const QUESTION = 'Patient Zorblax Quintet, 34-year-old, MRN 48213377, seen on 14 March 2026: knee pain with a locked knee after a meniscal tear. What imaging next?';
const PLANTED = ['Zorblax', 'Quintet', '48213377', '14 March', '34-year', 'MRN'];
const noPlanted = (text: string) => PLANTED.every(word => !text.includes(word));

beforeAll(async () => {
  env = enterTempApp();
  process.env.CHROMA_PORT = '1';
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  memoryModule = await import('@/app/lib/memory');
  const { RAGManager } = await import('@/app/lib/memory/rag');
  vi.spyOn(RAGManager.prototype, 'processMessageForRAG').mockResolvedValue(undefined);
  await memoryModule.initializeStorage();

  // Published records that use the medical words, so those words count as medical terms.
  const db = memoryModule.getStorage().getDatabase();
  const add = db.prepare(`INSERT INTO knowledge_evidence (id, source_key, external_id, title, abstract_text) VALUES (?, 'pubmed', ?, ?, ?)`);
  for (let i = 0; i < 5; i += 1) {
    add.run(`ev_t${i}`, String(i), `Meniscal tear and locked knee imaging study ${i}`, 'A locked knee after a meniscal tear needs imaging; knee pain and imaging findings guide treatment.');
  }

  // The two outbound clients are recorders.
  const { PubMedClient } = await import('@/app/lib/knowledge/evidence/pubmedClient');
  const { CochraneClient } = await import('@/app/lib/knowledge/evidence/cochraneClient');
  actualPubMedSearch = PubMedClient.prototype.search;
  vi.spyOn(PubMedClient.prototype, 'search').mockImplementation(async (query: string) => {
    sentOut.push({ source: 'pubmed', query });
    return [] as never;
  });
  vi.spyOn(CochraneClient.prototype, 'search').mockImplementation(async (query: string) => {
    sentOut.push({ source: 'cochrane', query });
    return [] as never;
  });

  const { strategyManager } = await import('@/app/lib/strategy/manager');
  const { StrategyAnalytics } = await import('@/app/lib/strategy/analytics/tracker');
  let counter = 0;
  vi.spyOn(strategyManager, 'executeStrategy').mockImplementation(async (_strategy, _context, options) => {
    counter += 1;
    const decision = {
      id: `dec_research_${counter}`, strategyName: 'workflow', timestamp: new Date(), selectedModel: 'qwen3.5-9b', temperature: 0.3, maxTokens: 1000,
      streaming: false, enableTools: false, maxToolLoops: 0, reasoning: 'test', confidence: 0.9, complexityScore: 30,
      modelChain: { enabled: true, mergeStrategy: 'last', steps: [{ model: 'qwen3.5-9b', role: 'draft' }] }, metadata: {},
    };
    if (options?.recordDecision !== false) await new StrategyAnalytics().logDecision(decision as never);
    return decision as never;
  });
  POST = (await import('@/app/api/llm/route')).POST;
});

afterAll(() => {
  memoryModule.resetMemoryManagerForTests();
  env.cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete process.env.CHROMA_PORT;
});

beforeEach(() => {
  sentOut = [];
  networkAttempts = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: { body?: string }) => {
      // The model server is a stand-in. Anything aimed at a research site is a trapped attempt.
      if (/ncbi|nih\.gov|cochrane/i.test(String(url))) networkAttempts.push(String(url) + ' ' + (init?.body ?? ''));
      const text = 'an answer';
      return { ok: true, status: 200, text: async () => text, json: async () => ({ choices: [{ message: { role: 'assistant', content: text } }], usage: { total_tokens: 7 } }) } as unknown as Response;
    })
  );
});

async function chat(researchApproved?: boolean) {
  const { NextRequest: Req } = await import('next/server');
  const response = await POST(
    new Req('http://localhost/api/llm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ useMemory: false, stream: false, model: 'qwen3.5-9b', enableTools: false, researchMode: true, researchApproved, messages: [{ role: 'user', content: QUESTION }] }),
    })
  );
  return { status: response.status, json: (await response.json()) as { research?: { remote: boolean; terms: string[]; needsApproval: boolean } | null } };
}

describe('REVIEW_01 R1-51: the terms', () => {
  it('keep only medical words: the name, date, age and record number cannot survive', () => {
    const terms = proposeRemoteTerms(QUESTION);
    expect(terms).toEqual(expect.arrayContaining(['knee', 'locked', 'meniscal', 'imaging']));
    expect(terms.length).toBeLessThanOrEqual(8);
    expect(noPlanted(terms.join(' '))).toBe(true);
    expect(terms.join(' ')).not.toMatch(/\d/);
  });

  it('a text with no medical terms gives none, and so nothing can be sent', () => {
    expect(proposeRemoteTerms('Zorblax Quintet 34 MRN 48213377 14 March')).toEqual([]);
    expect(decideRemote('Zorblax Quintet 48213377', true)).toMatchObject({ send: false, remoteQuery: '', needsApproval: false });
  });

  it('nothing is sent without approval; with approval only the terms; an unreadable check sends nothing', async () => {
    expect(decideRemote(QUESTION, false)).toMatchObject({ send: false, remoteQuery: '', needsApproval: true });
    const approved = decideRemote(QUESTION, true);
    expect(approved.send).toBe(true);
    expect(approved.remoteQuery).toBe(approved.terms.join(' '));
    const lists = await import('@/app/lib/lessons/wordLists');
    const broken = vi.spyOn(lists, 'loadNames').mockImplementation(() => { throw new Error('name list unavailable'); });
    try {
      expect(decideRemote(QUESTION, true)).toMatchObject({ send: false, terms: [] }); // fail closed
    } finally {
      broken.mockRestore();
    }
  });
});

describe('REVIEW_01 R1-51: the chat route (Research mode)', () => {
  it('before approval no request leaves: the answer carries the proposed terms and says approval is needed', async () => {
    const { status, json } = await chat(undefined);
    expect(status).toBe(200);
    expect(sentOut).toEqual([]);
    expect(networkAttempts).toEqual([]);
    expect(json.research).toMatchObject({ remote: false, needsApproval: true });
    expect(noPlanted((json.research?.terms ?? []).join(' '))).toBe(true);
    expect(json.research?.terms).toEqual(expect.arrayContaining(['knee', 'meniscal']));
  });

  it('after approval only the stripped terms reach PubMed and Cochrane, and the answer reports them', async () => {
    const { json } = await chat(true);
    expect(json.research).toMatchObject({ remote: true, needsApproval: false });
    expect(sentOut.length).toBeGreaterThan(0);
    expect(new Set(sentOut.map(s => s.source))).toEqual(new Set(['pubmed', 'cochrane']));
    for (const sent of sentOut) {
      expect(sent.query).toBe((json.research?.terms ?? []).join(' '));
      expect(noPlanted(sent.query)).toBe(true);
    }
    expect(networkAttempts).toEqual([]);
  });

  it('without Research mode nothing is sent either way', async () => {
    const { NextRequest: Req } = await import('next/server');
    await POST(new Req('http://localhost/api/llm', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ useMemory: false, stream: false, model: 'qwen3.5-9b', enableTools: false, researchApproved: true, messages: [{ role: 'user', content: QUESTION }] }) }));
    expect(sentOut).toEqual([]);
  });
});

describe('REVIEW_01 R1-51: the knowledge base itself', () => {
  it('a remote search with no approved query stays local, even if the caller asks for remote with the raw question', async () => {
    const { getClinicalKnowledgeBase } = await import('@/app/lib/knowledge/clinicalKnowledgeBase');
    await getClinicalKnowledgeBase().searchEvidence(QUESTION, { includeRemote: true });
    expect(sentOut).toEqual([]);
    await getClinicalKnowledgeBase().searchEvidence(QUESTION, { includeRemote: true, remoteQuery: 'knee meniscal' });
    expect(sentOut.every(s => s.query === 'knee meniscal')).toBe(true);
    expect(sentOut.length).toBeGreaterThan(0);
  });
});

describe('REVIEW_01 R1-51: the evidence route and the sync route', () => {
  it('evidence search: remote needs approval and sends only terms', async () => {
    const route = await import('@/app/api/knowledge/evidence/route');
    const { NextRequest: Req } = await import('next/server');
    const url = (approved: boolean) => `http://localhost/api/knowledge/evidence?q=${encodeURIComponent(QUESTION)}&remote=1${approved ? '&approved=1' : ''}`;
    const before = (await (await route.GET(new Req(url(false)))).json()) as { research: { remote: boolean; needsApproval: boolean } };
    expect(before.research).toMatchObject({ remote: false, needsApproval: true });
    expect(sentOut).toEqual([]);
    const after = (await (await route.GET(new Req(url(true)))).json()) as { research: { remote: boolean; terms: string[] } };
    expect(after.research.remote).toBe(true);
    expect(sentOut.length).toBeGreaterThan(0);
    for (const sent of sentOut) expect(noPlanted(sent.query)).toBe(true);

    sentOut = [];
    await route.POST(new Req('http://localhost/x', { method: 'POST', body: JSON.stringify({ query: QUESTION, includeRemote: true }) }));
    expect(sentOut).toEqual([]);
    await route.POST(new Req('http://localhost/x', { method: 'POST', body: JSON.stringify({ query: QUESTION, includeRemote: true, approved: true }) }));
    expect(sentOut.length).toBeGreaterThan(0);
    for (const sent of sentOut) expect(noPlanted(sent.query)).toBe(true);
  });

  it('sync route: a query is refused until approved, then only its terms are sent; the built-in default query is unchanged', async () => {
    const route = await import('@/app/api/knowledge/sync/route');
    const { NextRequest: Req } = await import('next/server');
    const post = (body: Record<string, unknown>) => route.POST(new Req('http://localhost/api/knowledge/sync', { method: 'POST', body: JSON.stringify(body) }));

    const refused = await post({ action: 'syncEvidence', sourceKey: 'pubmed', query: QUESTION });
    expect(refused.status).toBe(409);
    expect(sentOut).toEqual([]);
    const noTerms = await post({ action: 'syncEvidence', sourceKey: 'pubmed', query: 'Zorblax Quintet 48213377', approved: true });
    expect(noTerms.status).toBe(409); // approved, but nothing medical to send
    expect(sentOut).toEqual([]);
    const ok = await post({ action: 'syncEvidence', sourceKey: 'pubmed', query: QUESTION, approved: true });
    expect(ok.status).toBe(200);
    expect(sentOut).toHaveLength(1);
    expect(noPlanted(sentOut[0].query)).toBe(true);

    sentOut = [];
    await post({ action: 'syncEvidence', sourceKey: 'pubmed' });
    expect(sentOut.map(s => s.query)).toEqual(['orthopedic treatment outcomes']);
  });

  it('a queued evidence search is held to the same rule: refused without approval, stored with only its terms after', async () => {
    const route = await import('@/app/api/knowledge/sync/route');
    const { NextRequest: Req } = await import('next/server');
    const post = (body: Record<string, unknown>) => route.POST(new Req('http://localhost/api/knowledge/sync', { method: 'POST', body: JSON.stringify(body) }));
    expect((await post({ jobType: 'evidence_sync', sourceKey: 'pubmed', payload: { query: QUESTION } })).status).toBe(409);
    const queued = await post({ jobType: 'evidence_sync', sourceKey: 'pubmed', payload: { query: QUESTION }, approved: true });
    expect(queued.status).toBe(201);
    const { job } = (await queued.json()) as { job: { payload?: { query?: string } | string } };
    const stored = typeof job.payload === 'string' ? (JSON.parse(job.payload) as { query?: string }) : job.payload;
    expect(noPlanted(stored?.query ?? '')).toBe(true);
    expect(stored?.query).toMatch(/knee/);
  });
});

describe('R1-63: scheduled evidence approval at execution', () => {
  it('holds a legacy query, including client-supplied approval fields, and sends only persisted approved or default terms', async () => {
    const route = await import('@/app/api/knowledge/sync/route');
    const { NextRequest: Req } = await import('next/server');
    const { getClinicalKnowledgeBase } = await import('@/app/lib/knowledge/clinicalKnowledgeBase');
    const post = (body: Record<string, unknown>) => route.POST(new Req('http://localhost/api/knowledge/sync', { method: 'POST', body: JSON.stringify(body) }));
    const manager = getClinicalKnowledgeBase();
    memoryModule.getStorage().getDatabase().prepare('DELETE FROM knowledge_sync_jobs').run();
    const legacy = manager.enqueueSyncJob({ jobType: 'evidence_sync', payload: { query: QUESTION, approved: true, queryApproval: { terms: QUESTION } } });
    expect(legacy.payload).not.toHaveProperty('query');
    const refused = await (await post({ action: 'processNext' })).json();
    expect(refused.job).toMatchObject({ id: legacy.id, status: 'failed', error_message: expect.stringContaining('held for review') });
    expect(sentOut).toEqual([]);

    const future = await post({ jobType: 'evidence_sync', scheduledAt: '2099-01-01T00:00:00Z' });
    expect(future.status).toBe(201);
    expect(await (await post({ action: 'processNext' })).json()).toMatchObject({ processed: false });
    expect(sentOut).toEqual([]);

    const approved = await post({ jobType: 'evidence_sync', sourceKey: 'pubmed', payload: { query: QUESTION }, approved: true });
    expect(approved.status).toBe(201);
    const { job } = await approved.json();
    expect(await (await post({ action: 'processNext' })).json()).toMatchObject({ job: { id: job.id, status: 'completed' } });
    const terms = decideRemote(QUESTION, true).remoteQuery;
    expect(sentOut.map(entry => entry.query)).toEqual([terms]);

    const modified = await post({ jobType: 'evidence_sync', sourceKey: 'pubmed', payload: { query: QUESTION }, approved: true });
    const modifiedId = (await modified.json()).job.id;
    memoryModule.getStorage().getDatabase().prepare('UPDATE knowledge_sync_jobs SET payload = ? WHERE id = ?')
      .run(JSON.stringify({ query: 'changed terms' }), modifiedId);
    expect(await (await post({ action: 'processNext' })).json()).toMatchObject({ job: { id: modifiedId, status: 'failed' } });
    expect(sentOut.map(entry => entry.query)).toEqual([terms]);

    expect((await post({ jobType: 'evidence_sync', sourceKey: 'pubmed' })).status).toBe(201);
    expect(await (await post({ action: 'processNext' })).json()).toMatchObject({ job: { status: 'completed' } });
    expect(sentOut.map(entry => entry.query)).toEqual([terms, 'orthopedic treatment outcomes']);
  });
});


describe('REVIEW_02 Phase 2 chat and evidence', () => {
  const ask = (content: string, options: Record<string, unknown> = {}) => POST(new NextRequest('http://localhost/api/llm', {
    method: 'POST',
    body: JSON.stringify({ stream: false, useMemory: false, messages: [{ role: 'user', content }], ...options }),
  }));

  it.each([false, true])('H2 keeps a no-store turn out of storage with Memory set to %s', async useMemory => {
    const db = memoryModule.getStorage().getDatabase();
    const analytics = new Database('.data/strategy_analytics.db', { readonly: true });
    const modes = new Database('.data/mode_analytics.db', { readonly: true });
    try {
      const count = (database: Database.Database, tables: string[]) => tables.map(table => database.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get());
      const snapshot = () => [
        ...count(db, ['conversations', 'messages', 'search_queries', 'retrieval_metrics', 'embedding_metadata']),
        ...count(analytics, ['strategy_decisions', 'strategy_outcomes']),
        ...count(modes, ['mode_interactions']),
      ];
      const { RAGManager } = await import('@/app/lib/memory/rag');
      const embed = vi.mocked(RAGManager.prototype.processMessageForRAG);
      await memoryModule.getMemoryManager().waitForBackgroundIdle();
      const before = snapshot();
      const callsBefore = embed.mock.calls.length;
      const response = await ask(QUESTION, { noStore: true, useMemory, researchMode: true, researchApproved: true });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ content: 'an answer', conversationId: null });
      expect(await memoryModule.getMemoryManager().waitForBackgroundIdle()).toBe(true);
      expect(embed).toHaveBeenCalledTimes(callsBefore);
      expect(sentOut).toEqual([]);
      expect(snapshot()).toEqual(before);
    } finally {
      analytics.close();
      modes.close();
    }
  });

  it('H2 skips mode analytics when the saved chat is deleted during generation', async () => {
    const manager = memoryModule.getMemoryManager();
    const chat = manager.createConversation('Temporary fixture', 'qwen3.5-9b', null, 'test-user');
    const fakeFetch = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation((url, init) => {
      if (String(url).endsWith('/chat/completions')) manager.deleteConversation(chat.id);
      return fakeFetch(url, init);
    });

    const response = await ask('Synthetic question', { conversationId: chat.id });
    expect(response.status).toBe(200);
    const reply = await response.json();
    expect(reply).toMatchObject({ content: 'an answer' });
    expect(typeof reply.modeInteractionId).toBe('string');
    const modes = new Database('.data/mode_analytics.db', { readonly: true });
    try {
      expect(modes.prepare('SELECT id FROM mode_interactions WHERE id = ?').get(reply.modeInteractionId)).toBeUndefined();
    } finally {
      modes.close();
    }
  });

  it('H3 searches unrelated topics without a minimum date even with an existing sync cursor', async () => {
    const { getClinicalKnowledgeBase } = await import('@/app/lib/knowledge/clinicalKnowledgeBase');
    const { PubMedClient } = await import('@/app/lib/knowledge/evidence/pubmedClient');
    const knowledge = getClinicalKnowledgeBase();
    const db = memoryModule.getStorage().getDatabase();
    const cursor = db.prepare(`SELECT sync_cursor FROM knowledge_sources WHERE source_key = 'pubmed'`);
    db.prepare(`UPDATE knowledge_sources SET sync_cursor = '2026-12-01' WHERE source_key = 'pubmed'`).run();
    const urls: URL[] = [];
    vi.mocked(PubMedClient.prototype.search).mockImplementationOnce(actualPubMedSearch).mockImplementationOnce(actualPubMedSearch);
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      urls.push(new URL(url));
      return Response.json({ esearchresult: { idlist: [] } });
    }));
    await knowledge.searchEvidence(QUESTION, { includeRemote: true, sourceKey: 'pubmed', remoteQuery: 'knee meniscal' });
    await knowledge.searchEvidence('New Achilles injury', { includeRemote: true, sourceKey: 'pubmed', remoteQuery: 'achilles tendon' });
    expect(urls.map(url => url.searchParams.get('term'))).toEqual(['knee meniscal', 'achilles tendon']);
    expect(urls.every(url => !url.searchParams.has('mindate'))).toBe(true);
    expect(cursor.get()).toEqual({ sync_cursor: '2026-12-01' });
  });

  it('H3 reports a failed remote source while still answering', async () => {
    const { PubMedClient } = await import('@/app/lib/knowledge/evidence/pubmedClient');
    vi.mocked(PubMedClient.prototype.search).mockRejectedValueOnce(new Error('Unavailable'));
    const { status, json } = await chat(true);
    expect(status).toBe(200);
    expect(json.research).toMatchObject({ failedSources: ['pubmed'] });
  });

  it.each(['no fever, knee pain', 'denies numbness or weakness', 'medial compartment osteoarthritis', 'No saddle anesthesia or urinary retention. Back pain.'])('H6 leaves a red flag out for %s', complaint => {
    expect(detectRedFlags({ complaint })).toEqual([]);
  });

  it('H6 adds a red-flag block when a later clause affirms saddle anesthesia and retention', async () => {
    const response = await ask('No weakness, but new saddle anesthesia with urinary retention.');
    expect(response.status).toBe(200);
    const reply = await response.json();
    expect(reply.redFlags).toEqual([expect.objectContaining({ id: 'rf-cauda-equina' })]);
    expect(reply.content).toMatch(/^## Clinical red flags/);
    expect(reply.content).toContain('Possible cauda equina syndrome');
    const modelCalls = vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith('/chat/completions'));
    expect(modelCalls.some(([, init]) => JSON.parse(String(init?.body)).messages[0].content.includes('Clinical red flags'))).toBe(true);
  });

  it('H7 records the same server-measured latency in both answer tables and ignores vote timings', async () => {
    let now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
    const fakeFetch = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation((url, init) => {
      if (String(url).endsWith('/chat/completions')) now += 900;
      return fakeFetch(url, init);
    });
    try {
      const response = await ask('A synthetic knee scenario');
      expect(response.status).toBe(200);
      const reply = await response.json();
      const { POST: vote } = await import('@/app/api/feedback/route');
      const feedback = await vote(new NextRequest('http://localhost/api/feedback', {
        method: 'POST',
        body: JSON.stringify({ decisionId: reply.decisionId, feedback: 'positive', responseTime: 1 }),
      }));
      expect(feedback.status).toBe(200);
      const strategy = new Database('.data/strategy_analytics.db', { readonly: true });
      const modes = new Database('.data/mode_analytics.db', { readonly: true });
      try {
        const outcome = strategy.prepare('SELECT response_time_ms, response_quality, user_feedback FROM strategy_outcomes WHERE decision_id = ? ORDER BY rowid').all(reply.decisionId);
        expect(outcome).toEqual([
          { response_time_ms: 900, response_quality: null, user_feedback: null },
          expect.objectContaining({ response_time_ms: null, user_feedback: 'positive' }),
        ]);
        expect(modes.prepare('SELECT response_time_ms, response_quality FROM mode_interactions WHERE id = ?').get(reply.modeInteractionId)).toEqual({ response_time_ms: 900, response_quality: null });
      } finally {
        strategy.close();
        modes.close();
      }
    } finally {
      clock.mockRestore();
    }
  });
});

it('R02-H5 reports a missing or offline second model without recording agreement', async () => {
  const { getDefaultModel } = await import('@/app/lib/llm/config');
  const { EnsembleWorkflow } = await import('@/app/lib/strategy/workflows/ensemble');
  const { getSystemHealthSnapshot } = await import('@/app/lib/system/health');
  const { GET: health } = await import('@/app/api/health/route');
  const { LocalEmbeddings } = await import('@/app/lib/memory/rag/embeddings');
  const embeddings = vi.spyOn(LocalEmbeddings.prototype, 'checkModelAvailability').mockResolvedValue(true);
  vi.stubEnv('LLM_SECOND_MODEL', 'second-model');
  vi.stubEnv('LLM_BASE_URL_SECOND_MODEL', '');
  vi.stubEnv('MODEL_ENDPOINTS', '{}');
  try {
    const defaultModel = getDefaultModel();
    const config = { enabled: true, models: [defaultModel, 'second-model'], votingStrategy: 'majority' as const };
    const run = () => EnsembleWorkflow.executeEnsemble(config, [{ role: 'user', content: 'Synthetic question' }], 'Synthetic question');
    const unconfigured = await run();
    expect(unconfigured).toMatchObject({ modelAgreement: null, confidence: null, failedModels: ['second-model'], voteBreakdown: { lowConsensus: true } });
    const secondUrl = 'http://127.0.0.1:19823/v1';
    vi.stubEnv('LLM_BASE_URL_SECOND_MODEL', secondUrl);
    const fakeFetch = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation((url, init) =>
      String(url).startsWith(secondUrl) ? Promise.reject(new Error('Offline test server')) : fakeFetch(url, init)
    );
    expect(await run()).toMatchObject({ modelAgreement: null, failedModels: ['second-model'], voteBreakdown: { lowConsensus: true } });
    expect((await getSystemHealthSnapshot()).subsystems.llm).toMatchObject({ status: 'degraded', details: { secondary: { model: 'second-model', status: 'down' } } });
    expect(await (await health(new Request('http://localhost/api/health'))).json()).toMatchObject({ status: 'degraded' });
  } finally {
    embeddings.mockRestore();
    vi.unstubAllEnvs();
  }
});
