// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { enterTempApp, type Review01Env } from './helpers/review01-env';
import { checkedLesson } from './helpers/checked-lesson';

// The container and the SQLite databases contain only synthetic records.
describe.skipIf(process.env.PHASE10_CHROMA_LIVE !== '1')('Phase 10 with temporary Chroma', () => {
  const name = `orthoai-phase10-${process.pid}`;
  const docker = (...args: string[]) => execFileSync('docker', args, { encoding: 'utf8', timeout: 60_000 }).trim();
  let env: Review01Env;
  let memory: typeof import('@/app/lib/memory');
  let port: number;
  let created = false;

  async function ready() {
    await vi.waitFor(async () => {
      const response = await fetch(`http://127.0.0.1:${port}/api/v2/heartbeat`, { signal: AbortSignal.timeout(1000) });
      expect(response.ok).toBe(true);
    }, { timeout: 20_000, interval: 250 });
  }

  beforeAll(async () => {
    // Fix the host port so the client sees the same endpoint after Docker restarts.
    port = await new Promise<number>((resolve, reject) => {
      const server = createServer().once('error', reject).listen(0, '127.0.0.1', () => {
        const address = server.address();
        if (!address || typeof address === 'string') {
          server.close(() => reject(new Error('Could not allocate a loopback port')));
        } else {
          server.close(error => error ? reject(error) : resolve(address.port));
        }
      });
    });
    docker('create', '--name', name, '-p', `127.0.0.1:${port}:8000`, 'chromadb/chroma:1.4.1');
    created = true;
    docker('start', name);
    await ready();
    vi.stubEnv('CHROMA_HOST', '127.0.0.1');
    vi.stubEnv('CHROMA_PORT', String(port));
    vi.stubEnv('RAG_SUMMARY_FREQUENCY', '0');
    env = enterTempApp();
    const { LocalEmbeddings } = await import('@/app/lib/memory/rag/embeddings');
    vi.spyOn(LocalEmbeddings.prototype, 'embed').mockResolvedValue([1, 0, 0]);
    vi.spyOn(LocalEmbeddings.prototype, 'embedBatch').mockImplementation(async texts => texts.map(() => [1, 0, 0]));
    vi.spyOn(LocalEmbeddings.prototype, 'getEmbeddingDimension').mockResolvedValue(3);
    vi.spyOn(LocalEmbeddings.prototype, 'checkModelAvailability').mockResolvedValue(true);
    memory = await import('@/app/lib/memory');
    await memory.initializeMemory();
  }, 110_000);

  afterAll(() => {
    memory?.resetMemoryManagerForTests();
    env?.cleanup();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    if (created) docker('rm', '-fv', name);
  });

  it('filters summaries in each mode and finishes committed patient and profile cleanup after an outage and restart', async () => {
    const { ChromaClient } = await import('chromadb');
    const { RAGManager } = await import('@/app/lib/memory/rag');
    const { getCaseManager } = await import('@/app/lib/cases');
    const { ClinicalLearningManager } = await import('@/app/lib/clinical/learning');
    const { pendingLessonRechecks, recordLessonSources } = await import('@/app/lib/clinical/lessonSources');
    const { lessonHasEligibleSources } = await import('@/app/lib/learning/lessonEligibility');
    const { retryLessonRechecks, withLessonStore } = await import('@/app/lib/learning/forgetting');
    const { loadActiveLessons } = await import('@/app/lib/lessons/read');
    const { approveFixtureGuidance } = await import('./helpers/approved-guidance');
    const client = new ChromaClient({ host: '127.0.0.1', port });
    const collection = await client.getCollection({ name: 'orthoai_conversations' });
    const manager = memory.getMemoryManager();
    const cases = getCaseManager();
    const corrections = new ClinicalLearningManager();
    const person = (title: string, owner = 'clinician-a') => cases.createCase(owner, { title, made_up: true });
    const support = [person('First synthetic case'), person('Second synthetic case'), person('Third synthetic case')];
    const kept = person('Other clinician synthetic case', 'clinician-b');
    const separate = [person('Fourth synthetic case'), person('Fifth synthetic case'), person('Sixth synthetic case')];
    approveFixtureGuidance('synthetic', 'Synthetic extension documentation', ['Synthetic situation.', 'Check extension.', 'Synthetic rationale.']);
    const makeLesson = (group: ReturnType<typeof person>[]) => withLessonStore(store => {
      const id = store.insertPendingLesson({ kind: 'clinical', origin: 'patients', bodyArea: 'knee', subspecialty: 'sports', situation: 'Synthetic situation.', advice: 'Check extension.', reason: 'Synthetic rationale.', sources: ['synthetic'] });
      store.setOwner(id, 'clinician-a');
      recordLessonSources(id, group.map(patient => corrections.addCorrection({ caseId: patient.id, sourceMessage: 'Synthetic note.', correctedRecommendation: 'Check extension.' }).id));
      store.setStatus(checkedLesson(store, id), 'active', 'operator', 'fixture');
      return id;
    });
    const deletedLesson = makeLesson(support);
    const excludedLesson = makeLesson(separate);
    const unaffectedLesson = makeLesson([support[2], separate[1], separate[2]]);

    const allowed = manager.createConversation('Allowed', 'm', support[0].id, 'clinician-a');
    const excluded = manager.createConversation('Excluded', 'm', null, 'clinician-a');
    const other = manager.createConversation('Other', 'm', kept.id, 'clinician-b');
    await manager.saveUserProfile('clinician-a', 'quokka own profile', true);
    await manager.saveUserProfile('clinician-b', 'quokka foreign profile', true);
    vi.stubEnv('RAG_CHUNKING', 'true');
    for (const [chat, label] of [[allowed, 'allowed'], [excluded, 'excluded'], [other, 'foreign']] as const) {
      await manager.saveMessage(chat.id, 'user', `quokka ${label} message`);
      await manager.saveConversationSummary(chat.id, `quokka ${label} summary`);
    }
    expect(await manager.waitForBackgroundIdle()).toBe(true);
    memory.getStorage().getDatabase().prepare('UPDATE conversations SET excluded_from_search = 1 WHERE id = ?').run(excluded.id);
    expect((await collection.get({ ids: [`summary_${excluded.id}`] })).ids).toHaveLength(1);
    const rag = new RAGManager();
    for (const flags of [{ hybrid: false, chunking: false }, { hybrid: false, chunking: true }, { hybrid: true, chunking: false }, { hybrid: true, chunking: true }]) {
      vi.stubEnv('RAG_HYBRID', String(flags.hybrid));
      vi.stubEnv('RAG_CHUNKING', String(flags.chunking));
      const retrieve = async (id: string, user = 'clinician-a', profile = true) =>
        (await rag.retrieveSimilarMessages('quokka', 12, id, profile, user)).map(result => result.message.content);
      expect(await retrieve(allowed.id)).toEqual(expect.arrayContaining(['quokka allowed summary', 'quokka own profile']));
      expect(await retrieve(excluded.id)).toEqual(['quokka own profile']);
      expect(await retrieve(excluded.id, 'clinician-a', false)).toEqual([]);
      expect(await retrieve(other.id)).toEqual([]);
      expect((await retrieve(allowed.id)).join(' ')).not.toMatch(/foreign|excluded/);
    }

    // Simulate exit immediately after the local transactions, before secondary cleanup.
    docker('stop', name);
    memory.getStorage().deleteCaseWithConversations(support[0].id, 'clinician-a');
    cases.updateCase('clinician-a', separate[0].id, { exclude_from_learning: true });
    memory.getStorage().deleteUserProfile('clinician-a');
    const visible = () => loadActiveLessons('clinician-a', lessonHasEligibleSources).map(lesson => lesson.id);
    expect(new Set(visible())).toEqual(new Set([unaffectedLesson]));
    expect(pendingLessonRechecks()).toEqual(new Set([deletedLesson, excludedLesson]));
    expect(await manager.retryPendingDeletions()).toEqual({ remaining: 3 });
    memory.resetMemoryManagerForTests();

    docker('start', name);
    await ready();
    await memory.initializeMemory();
    expect(retryLessonRechecks().sort()).toEqual([deletedLesson, excludedLesson].sort());
    withLessonStore(store => {
      expect(store.getLesson(deletedLesson)?.status).toBe('retired');
      expect(store.getLesson(excludedLesson)?.status).toBe('retired');
      expect(store.getLesson(unaffectedLesson)?.status).toBe('active');
    });
    expect((await collection.get({ where: { conversation_id: allowed.id } })).ids).toEqual([]);
    expect((await collection.get({ where: { conversation_id: excluded.id } })).ids).toEqual([]);
    expect((await collection.get({ ids: ['profile_clinician-a'] })).ids).toEqual([]);
    expect((await collection.get({ ids: ['profile_clinician-b', `summary_${other.id}`] })).ids).toHaveLength(2);
    expect(await memory.getMemoryManager().retryPendingDeletions()).toEqual({ remaining: 0 });
    expect(retryLessonRechecks()).toEqual([]);
  }, 80_000);

  it('R02-H2 removes one owned chat from SQLite and Chroma and keeps a different chat', async () => {
    const { ChromaClient } = await import('chromadb');
    const { NextRequest } = await import('next/server');
    const route = await import('@/app/api/memory/conversations/route');
    const manager = memory.getMemoryManager();
    const target = manager.createConversation('Delete just this chat', 'm', null, 'test-user');
    const other = manager.createConversation('Keep this other user’s chat', 'm', null, 'other-user');
    await manager.saveMessage(target.id, 'user', 'Synthetic target example.');
    await manager.saveConversationSummary(target.id, 'Synthetic target summary.');
    await manager.saveMessage(other.id, 'user', 'Synthetic other example.');
    expect(await manager.waitForBackgroundIdle()).toBe(true);
    const client = new ChromaClient({ host: '127.0.0.1', port });
    const collection = await client.getCollection({ name: 'orthoai_conversations' });
    const copiesOf = (id: string) => collection.get({ where: { conversation_id: id } });
    expect((await copiesOf(target.id)).ids.length).toBeGreaterThanOrEqual(2);
    const base = 'http://localhost/api/memory/conversations';
    const listed = await (await route.GET(new NextRequest(base))).json();
    expect(listed.conversations.map((chat: { id: string }) => chat.id)).toEqual([target.id]);
    const remove = (id: string) => route.DELETE(new NextRequest(`${base}?id=${id}`, { method: 'DELETE' }));
    expect((await remove(other.id)).status).toBe(404);
    const response = await remove(target.id);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ deleted: true, searchCopyPending: false });
    expect(manager.getConversation(target.id)).toBeNull();
    expect(manager.getConversationMessages(target.id)).toEqual([]);
    expect((await copiesOf(target.id)).ids).toEqual([]);
    expect((await copiesOf(other.id)).ids.length).toBeGreaterThan(0);
  });

});
