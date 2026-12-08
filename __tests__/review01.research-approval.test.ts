// @vitest-environment node
//
// REVIEW_01 Phase 5 (R1-51, D14, Q12): text goes to PubMed and Cochrane only as approved medical terms.
// The real chat route, the real evidence and sync routes, and the real knowledge base. Only the two outbound clients are replaced by
// recorders, and `fetch` is a trap, so any request that tried to leave this computer with the question in it would be seen.
// With a planted name, date, age and record number in the question: no request leaves before approval, after approval only the
// stripped terms leave, and a refused or unavailable check sends nothing.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';
import { enterTempApp, type Review01Env } from './helpers/review01-env';
import { decideRemote, proposeRemoteTerms } from '@/app/lib/learning/researchTerms';

// The document search needs an embedding server; it is not what is under test. The evidence search and the remote clients are real.
vi.mock('@/app/lib/knowledge', () => ({ getKnowledgeManager: () => ({ search: async () => [] }) }));

let env: Review01Env;
let memoryModule: typeof import('@/app/lib/memory');
let POST: (req: NextRequest) => Promise<Response>;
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
  vi.spyOn(strategyManager, 'executeStrategy').mockImplementation(async () => {
    counter += 1;
    const decision = {
      id: `dec_research_${counter}`, strategyName: 'workflow', timestamp: new Date(), selectedModel: 'qwen3.5-9b', temperature: 0.3, maxTokens: 1000,
      streaming: false, enableTools: false, maxToolLoops: 0, reasoning: 'test', confidence: 0.9, complexityScore: 30,
      modelChain: { enabled: true, mergeStrategy: 'last', steps: [{ model: 'qwen3.5-9b', role: 'draft' }] }, metadata: {},
    };
    await new StrategyAnalytics().logDecision(decision as never);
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
