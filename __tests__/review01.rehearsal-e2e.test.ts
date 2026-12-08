// @vitest-environment node
//
// REVIEW_01 Phase 5 (D26, D27): the whole learning product on recreated (invented) patients, end to end.
// Real: storage and migrations, the case routes, the loop, the drafting request, the privacy rules, the benchmark scorer, the real v2
// benchmark cases, the test check, the approval policy, the lesson store, the chat route, forgetting. Replaced: only the model servers
// (one stand-in answers the drafting request and the benchmark and chat requests) and the OpenMed detector (a stand-in that finds
// nothing, since the model is not in this temporary folder). This shows that the parts work together as one product; it does not
// show how a real model behaves (that needs a run with the real servers).

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';
import { enterTempApp, type Review01Env } from './helpers/review01-env';
import type { BenchmarkCase } from '@/app/lib/lessons/testCheck';

vi.mock('@/app/lib/knowledge', () => ({ getKnowledgeManager: () => ({ search: async () => [] }) }));
vi.mock('@/app/lib/knowledge/clinicalKnowledgeBase', () => ({
  getClinicalKnowledgeBase: () => ({ searchEvidence: async () => [], searchReferenceItems: () => [] }),
}));

let env: Review01Env;
let memoryModule: typeof import('@/app/lib/memory');
let POST: (req: NextRequest) => Promise<Response>;
let calls: Array<{ kind: 'draft' | 'benchmark' | 'chat'; body: { messages: Array<{ role: string; content: string }>; response_format?: unknown } }>;
let cases: BenchmarkCase[];

const PLANTED = ['Zorblax Quintet', '14 March 2026', 'Riverside Clinic'];
const MADE_UP_CORRECTION = (i: number) =>
  `Patient ${PLANTED[0]} ${i}, seen ${PLANTED[1]} at ${PLANTED[2]}. The answer went straight to surgery for a knee injury; conservative care and warning signs come first.`;

/** A stand-in for the model servers. Drafts valid JSON; answers benchmark cases from their expected terms, naming more warning signs when the request carries the lesson. */
function stubServers() {
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init: { body: string }) => {
      const body = JSON.parse(init.body) as { messages?: Array<{ role: string; content: string }>; response_format?: unknown };
      const messages = body.messages ?? [];
      const last = messages.at(-1)?.content ?? '';
      let text = 'an answer';
      if (body.response_format) {
        calls.push({ kind: 'draft', body: body as never });
        const id = /Sources:\n- (ev_[a-z0-9]+):/.exec(last)?.[1] ?? 'ev_missing';
        text = JSON.stringify({
          body_area: 'knee',
          subspecialty: 'sports medicine',
          situation: 'A patient with a knee injury where surgery is being considered.',
          advice: 'Start with conservative care and list the warning signs before considering a procedure.',
          reason: 'Most such injuries improve without surgery, and warning signs change the plan.',
          source: [id],
          kind: 'clinical',
        });
      } else if (/Case ID: /.test(last)) {
        calls.push({ kind: 'benchmark', body: body as never });
        const found = /Case ID: (\S+)/.exec(last)?.[1];
        const c = cases.find(x => x.id === found)!;
        const withLesson = messages.some(m => m.content.includes('LESSONS:') && m.content.includes('warning signs'));
        const take = (terms: string[], share: number) => terms.slice(0, Math.ceil(terms.length * share));
        const other = withLesson ? 0.75 : 0.5; // with the lesson the stand-in model does better on every part
        text = [
          'Assessment', ...take(c.expected.primaryDiagnosis, 1),
          'Ranked Differential', ...take(c.expected.differential, other),
          'Workup', ...take(c.expected.workup, other),
          'Treatment Plan', ...take(c.expected.treatment, other),
          'Red Flags and Escalation', ...take(c.expected.redFlags, withLesson ? 1 : 0.5),
          'Exam Protocol', ...take(c.expected.examProtocol, other),
          'Imaging Guidance', ...take(c.expected.imaging, other),
          'Rehab and Return-to-Play', ...take(c.expected.rehabRtp, other),
          'Next Steps',
        ].map(line => (/^[A-Z]/.test(line) && line.length < 40 && !line.includes(' tear') ? `\n${line}\n` : `- ${line}`)).join('\n');
      } else if (messages.length > 0) {
        calls.push({ kind: 'chat', body: body as never }); // only chat requests (others, such as embeddings, have no messages)
      }
      return {
        ok: true,
        status: 200,
        text: async () => text,
        json: async () => ({ choices: [{ message: { role: 'assistant', content: text } }], usage: { total_tokens: 7 } }),
      } as unknown as Response;
    })
  );
}

async function chat(question: string) {
  const { NextRequest: Req } = await import('next/server');
  const response = await POST(
    new Req('http://localhost/api/llm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ useMemory: false, stream: false, model: 'qwen3.5-9b', enableTools: false, messages: [{ role: 'user', content: question }] }),
    })
  );
  return (await response.json()) as { lessonsUsed?: string[] };
}

beforeAll(async () => {
  env = enterTempApp();
  process.env.CHROMA_PORT = '1';
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  memoryModule = await import('@/app/lib/memory');
  const { RAGManager } = await import('@/app/lib/memory/rag');
  vi.spyOn(RAGManager.prototype, 'processMessageForRAG').mockResolvedValue(undefined);
  vi.spyOn(RAGManager.prototype, 'deleteConversationEmbeddings').mockResolvedValue(undefined);
  await memoryModule.initializeStorage();
  const { loadClinicalBenchmarkFixtures } = await import('@/app/lib/benchmarks/clinicalReasoning');
  cases = loadClinicalBenchmarkFixtures(`${process.cwd()}/app/lib/benchmarks/clinicalReasoning/cases.v2.draft.json`).cases as BenchmarkCase[];

  const { strategyManager } = await import('@/app/lib/strategy/manager');
  const { StrategyAnalytics } = await import('@/app/lib/strategy/analytics/tracker');
  let counter = 0;
  vi.spyOn(strategyManager, 'executeStrategy').mockImplementation(async () => {
    counter += 1;
    const decision = {
      id: `dec_e2e_${counter}`,
      strategyName: 'workflow',
      timestamp: new Date(),
      selectedModel: 'qwen3.5-9b',
      temperature: 0.3,
      maxTokens: 1000,
      streaming: false,
      enableTools: false,
      maxToolLoops: 0,
      reasoning: 'test',
      confidence: 0.9,
      complexityScore: 30,
      modelChain: { enabled: true, mergeStrategy: 'last', steps: [{ model: 'qwen3.5-9b', role: 'draft' }] },
      metadata: {},
    };
    await new StrategyAnalytics().logDecision(decision as never);
    return decision as never;
  });
  POST = (await import('@/app/api/llm/route')).POST;

  // Published records the lesson may cite.
  const db = memoryModule.getStorage().getDatabase();
  const add = db.prepare(`INSERT INTO knowledge_evidence (id, source_key, external_id, title, abstract_text) VALUES (?, 'pubmed', ?, ?, ?)`);
  add.run('ev_knee1', '1', 'Conservative care for knee injuries before surgery', 'Warning signs of a locked knee, conservative care and imaging within days improve knee outcomes.');
  add.run('ev_knee2', '2', 'Warning signs in knee injury', 'A knee injury with warning signs needs earlier imaging; conservative care otherwise comes first.');
});

afterAll(() => {
  memoryModule.resetMemoryManagerForTests();
  env.cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete process.env.CHROMA_PORT;
});

describe('REVIEW_01 D26: the learning product on recreated patients, start to finish', () => {
  it('recreated patients teach the app a lesson; the lesson is used; deleting a patient removes it', async () => {
    stubServers();
    const { getCaseManager } = await import('@/app/lib/cases');
    const { ClinicalLearningManager } = await import('@/app/lib/clinical/learning');
    const { runLearningRound } = await import('@/app/lib/learning/rounds');
    const { makeDraftCaller } = await import('@/app/lib/learning/draftModel');
    const { makeBenchmarkAnswerer } = await import('@/app/lib/learning/benchmarkAnswerer');
    const { withLessonStore } = await import('@/app/lib/learning/forgetting');
    const learning = new ClinicalLearningManager();
    const manager = getCaseManager();

    // Three invented patients, marked as such and in learning, each with a correction that holds planted identifiers.
    const invented = Array.from({ length: 3 }, (_, i) => {
      const created = manager.createCase('test-user', { title: `Recreated patient ${i}`, made_up: true });
      expect(created.exclude_from_learning).toBe(false);
      learning.addCorrection({ caseId: created.id, sourceMessage: 'A knee injury answer.', correctedRecommendation: MADE_UP_CORRECTION(i), subspecialty: 'sports medicine', diagnosisTag: 'knee injury' });
      return created;
    });
    // A real patient with a correction: excluded by default, so it must never reach a draft.
    const real = manager.createCase('test-user', { title: 'A real patient' });
    expect(real.exclude_from_learning).toBe(true);
    learning.addCorrection({ caseId: real.id, sourceMessage: 'REALPATIENTSECRET question', correctedRecommendation: 'REALPATIENTSECRET answer', subspecialty: 'sports medicine', diagnosisTag: 'knee injury' });

    const result = await runLearningRound({
      scheduled: false,
      now: new Date('2026-12-07T12:00:00.000Z'),
      policy: { real: 0, rehearsal: 2 },
      rehearsalMinPatients: 3,
      testRuns: 1,
      caseLimit: 12,
      detector: async () => [], // the OpenMed helper is not in this temporary folder
      draft: makeDraftCaller('qwen3.5-9b', fetch),
      answer: makeBenchmarkAnswerer('qwen3.5-9b', fetch),
      answerModel: 'qwen3.5-9b',
    });
    expect(result).toMatchObject({ ran: true, topics: 1, drafted: 1, accepted: 1, rejected: 0, autoApproved: 1, stoppedReason: null });

    // The drafting request carried the invented patients' corrections and nothing from the excluded real patient.
    const drafting = calls.find(c => c.kind === 'draft')!;
    const prompt = drafting.body.messages.map(m => m.content).join('\n');
    expect(prompt).toContain('Zorblax Quintet 0');
    expect(prompt).not.toContain('REALPATIENTSECRET');
    expect(drafting.body.response_format).toMatchObject({ type: 'json_schema' });
    // The test check answered real benchmark cases with and without the lesson (12 cases, once each way), and the drift run answered
    // all 12 once more with every active lesson in place (D23). It is the first one, so it becomes the last good result.
    expect(calls.filter(c => c.kind === 'benchmark')).toHaveLength(36);
    expect((result as { drift?: unknown[] }).drift).toEqual([{ lessonId: expect.any(String), outcome: { outcome: 'first_baseline' } }]);
    withLessonStore(store => expect(store.lastBaseline('qwen3.5-9b')).toMatchObject({ redFlagDetection: expect.any(Number) }));

    // One lesson, in use, drawn from the three invented patients only, and clean of the planted identifiers.
    const lesson = withLessonStore(store => {
      const active = store.listByStatus('active');
      expect(active).toHaveLength(1);
      expect(store.listChecks(active[0].id).map(c => [c.checkName, c.passed])).toEqual([['format', true], ['sources', true], ['privacy', true], ['test_check', false], ['test_check', true]]);
      expect(store.listAudit(active[0].id).at(-1)).toMatchObject({ actor: 'schedule', reasonCode: 'auto_approved_level_2' });
      return active[0];
    });
    expect(lesson).toMatchObject({ origin: 'patients', bodyArea: 'knee', sources: [expect.stringMatching(/^ev_knee/)] });
    for (const planted of PLANTED) expect(JSON.stringify(lesson)).not.toContain(planted);
    const { lessonSupport } = await import('@/app/lib/clinical/lessonSources');
    expect(lessonSupport().find(row => row.lessonId === lesson.id)).toMatchObject({ patients: 3, allMadeUp: true });

    // The next chat about a knee gets the lesson as labeled data, and the answer says so.
    calls.length = 0;
    const answer = await chat('My patient has a knee injury and the answer went to surgery. What next?');
    expect(answer.lessonsUsed).toEqual([lesson.id]);
    const sentToModel = calls.find(c => c.kind === 'chat')!.body.messages.map(m => m.content).join('\n');
    expect(sentToModel).toContain('LESSONS:');
    expect(sentToModel).toContain('list the warning signs');
    for (const planted of PLANTED) expect(sentToModel).not.toContain(planted);

    // Deleting one invented patient leaves 2 supporters, below the size of 3: the lesson is retired and leaves the next prompt.
    const route = await import('@/app/api/cases/[id]/route');
    const { NextRequest: Req } = await import('next/server');
    const deleted = await route.DELETE(new Req(`http://localhost/api/cases/${invented[0].id}?confirm=true`, { method: 'DELETE' }), { params: Promise.resolve({ id: invented[0].id }) });
    expect(((await deleted.json()) as { lessonsRetired: number }).lessonsRetired).toBe(1);
    withLessonStore(store => expect(store.getLesson(lesson.id)?.status).toBe('retired'));
    calls.length = 0;
    expect((await chat('My patient has a knee injury again.')).lessonsUsed ?? []).toEqual([]);
  });

  it('real patients alone cannot teach it anything: with 3 included real patients the run finds nothing to draft', async () => {
    stubServers();
    const { getCaseManager } = await import('@/app/lib/cases');
    const { ClinicalLearningManager } = await import('@/app/lib/clinical/learning');
    const { runLearningRound } = await import('@/app/lib/learning/rounds');
    const learning = new ClinicalLearningManager();
    for (let i = 0; i < 3; i += 1) {
      const patient = getCaseManager().createCase('test-user', { title: `Included real ${i}`, exclude_from_learning: false });
      learning.addCorrection({ caseId: patient.id, sourceMessage: 'Another topic answer.', correctedRecommendation: 'A shoulder answer should name the rotator cuff.', subspecialty: 'trauma', diagnosisTag: 'rotator cuff' });
    }
    const { groupByTopic } = await import('@/app/lib/lessons/loop');
    const { listLearningCorrections } = await import('@/app/lib/clinical/lessonSources');
    const cuff = groupByTopic(listLearningCorrections()).find(g => g.topic === 'rotator cuff')!;
    expect(cuff).toMatchObject({ patients: 3, allMadeUp: false }); // 3 real patients are in learning

    const { makeDraftCaller } = await import('@/app/lib/learning/draftModel');
    const { makeBenchmarkAnswerer } = await import('@/app/lib/learning/benchmarkAnswerer');
    await runLearningRound({
      scheduled: false, now: new Date('2026-12-09T12:00:00.000Z'), policy: { real: 2, rehearsal: 2 }, rehearsalMinPatients: 3, testRuns: 1, caseLimit: 6,
      detector: async () => [], draft: makeDraftCaller('qwen3.5-9b', fetch), answer: makeBenchmarkAnswerer('qwen3.5-9b', fetch),
    });
    // The group size is 7 for real patients, whatever the rehearsal setting says: nothing was drafted from them.
    const asked = calls.filter(c => c.kind === 'draft').map(c => c.body.messages.map(m => m.content).join('\n'));
    expect(asked.some(text => text.includes('rotator cuff'))).toBe(false);
  });
});
