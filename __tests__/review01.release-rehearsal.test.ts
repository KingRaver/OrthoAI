// @vitest-environment node
//
// REVIEW_01 R1-68: one synthetic deployment rehearsal on a separate copy, with nothing real in it.
//
// Real: the encrypted disk image and the operator's own `data:setup`, `data:mount`, `data:unmount` and `data:backup` commands (a throw-away
// image, a throw-away Keychain item), the app's data guard switched on, a real temporary Chroma container (its own data volume, removed with
// the container; `docker cp` puts its backup on the encrypted image and restores it, as guides/ACCOUNTS_AND_ENCRYPTED_DATA.md describes),
// real SQLite storage and migrations, real login sessions for four accounts, the real routes (cases, auth,
// lessons, llm) and the real memory search. Replaced: only the embedding vectors (every text gets the same vector, so any leak
// from a missing filter shows) and the language model (one stand-in answers the chat route).
// The approval route runs its drift check on both stand-in models (the same stand-in as the D26 rehearsal: it answers a benchmark case from the
// case's expected terms, naming more of them when the request carries the lesson). That shows the route and the gate work together; it does not
// show how a real model behaves (R1-66 and the deferred live validation).
//
// It runs only when asked, because it creates an encrypted image, a Keychain item and two Docker containers:
//
//   RELEASE_REHEARSAL_LIVE=1 RELEASE_REHEARSAL_OUT=<folder outside the repo> npx vitest run __tests__/review01.release-rehearsal.test.ts
//
// Chroma does not bind-mount the image here. Docker Desktop refused the bind mount of a folder on a freshly attached image in this session
// ("not a directory", "Operation not permitted" on the mount point); the first attempt had worked. That is recorded in R1-68, and the bind-mounted
// start on the operator's real image stays as R1-60 recorded it. Everything the test makes is removed at the end, and only that.

import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ChromaClient } from 'chromadb';
import { makeAccount, request, enableRealAuth, type TestAccount } from './helpers/auth';

// the same two stand-ins as the D26 rehearsal: the chat route would otherwise search the knowledge base, which is not part of this rehearsal
vi.mock('@/app/lib/knowledge', () => ({ getKnowledgeManager: () => ({ search: async () => [] }) }));
vi.mock('@/app/lib/knowledge/clinicalKnowledgeBase', () => ({
  getClinicalKnowledgeBase: () => ({ searchEvidence: async () => [], searchReferenceItems: () => [] }),
}));

// The app keeps SQLite files open for as long as its process lives; an operator stops the app before closing the image (the guide says so). This test
// runs the app inside the test process, so it records every database it opens and closes them all at the point where the operator would stop the app.
const opened = vi.hoisted(() => new Set<{ open: boolean; close: () => void }>());
vi.mock('better-sqlite3', async importOriginal => {
  const actual = (await importOriginal()) as { default: new (...args: unknown[]) => { open: boolean; close: () => void } };
  const Real = actual.default;
  function Recording(this: unknown, ...args: unknown[]) {
    const db = new Real(...args);
    opened.add(db);
    return db;
  }
  Recording.prototype = Real.prototype;
  Object.assign(Recording, Real);
  return { ...actual, default: Recording };
});
const stopApp = () => {
  for (const db of opened) if (db.open) db.close();
  opened.clear();
};

const LIVE = process.env.RELEASE_REHEARSAL_LIVE === '1' && process.platform === 'darwin';
const repoRoot = process.cwd();
const cli = path.join(repoRoot, 'scripts', 'data', 'cli.mjs');
const SERVICE = `orthoai-rehearsal-${process.pid}`;

if (LIVE) enableRealAuth();

type Handler = (req: Request, context?: unknown) => Promise<Response>;
const evidence: Array<{ step: string; result: string }> = [];
const note = (step: string, result: string) => evidence.push({ step, result });

describe.skipIf(!LIVE)('R1-68: synthetic deployment rehearsal', () => {
  const made: string[] = []; // folders this test created, removed at the end
  const containers: string[] = [];
  const mounts: string[] = [];
  let live: string; // the live copy
  let restored: string; // the copy made from the backup
  let liveEnv: Record<string, string>;
  let key = '';
  let port = 0;
  let accounts: Record<'A' | 'B' | 'R' | 'O', TestAccount>;
  let memory: typeof import('@/app/lib/memory');
  const ids = {} as Record<string, string>;
  let backupFile = '';

  const docker = (...args: string[]) => execFileSync('docker', args, { encoding: 'utf8', timeout: 90_000 }).trim();
  const freePort = () =>
    new Promise<number>((resolve, reject) => {
      const server = createServer().once('error', reject).listen(0, '127.0.0.1', () => {
        const address = server.address();
        if (!address || typeof address === 'string') return server.close(() => reject(new Error('no port')));
        server.close(error => (error ? reject(error) : resolve(address.port)));
      });
    });
  const ready = (p: number) =>
    vi.waitFor(async () => expect((await fetch(`http://127.0.0.1:${p}/api/v2/heartbeat`, { signal: AbortSignal.timeout(1000) })).ok).toBe(true), { timeout: 30_000, interval: 300 });
  const operatorCommand = (args: string[], cwd: string, env: Record<string, string>) =>
    spawnSync('node', [cli, ...args], { cwd, env: { ...process.env, ...env }, encoding: 'utf8', timeout: 120_000 });
  const makeCopy = (prefix: string) => {
    const dir = fs.mkdtempSync(path.join(os.homedir(), prefix));
    fs.symlinkSync(path.join(repoRoot, 'app'), path.join(dir, 'app'), 'dir'); // for the migrations; removed before the folder is
    made.push(dir);
    return dir;
  };
  async function call(who: TestAccount, file: string, method: string, url: string, body?: unknown, id?: string) {
    const handler = ((await import(`@/app/api/${file}/route`)) as Record<string, Handler>)[method];
    const response = await handler(request(url, { method, cookie: who.cookie, body }), id ? { params: Promise.resolve({ id }) } : undefined);
    const text = await response.text();
    let json: Record<string, any> = {}; // eslint-disable-line @typescript-eslint/no-explicit-any
    try {
      json = JSON.parse(text);
    } catch {
      json = { text };
    }
    return { status: response.status, json };
  }
  /** A real Chroma container with its own data volume (no bind mount), listening on 127.0.0.1 only. */
  const startChromaFor = async (name: string, p: number, dataFrom?: string) => {
    docker('create', '--name', name, '-p', `127.0.0.1:${p}:8000`, '-e', 'CHROMA_PERSIST_PATH=/data', 'chromadb/chroma:1.4.1');
    containers.push(name);
    if (dataFrom) docker('cp', `${dataFrom}${path.sep}.`, `${name}:/data`); // the restore: the backup folder goes into the new container before it starts
    docker('start', name);
    await ready(p);
  };
  async function openApp(dir: string, p: number) {
    process.chdir(dir);
    vi.stubEnv('CHROMA_HOST', '127.0.0.1');
    vi.stubEnv('CHROMA_PORT', String(p));
    vi.stubEnv('RAG_SUMMARY_FREQUENCY', '0');
    memory = await import('@/app/lib/memory');
    memory.resetMemoryManagerForTests();
    await memory.initializeMemory();
  }
  async function closeApp() {
    await memory.getMemoryManager().waitForBackgroundIdle();
    memory.resetMemoryManagerForTests();
    stopApp();
    process.chdir(repoRoot);
  }
  const collectionOf = (p: number) => new ChromaClient({ host: '127.0.0.1', port: p }).getCollection({ name: 'orthoai_conversations' });
  const chatReply = async (who: TestAccount, text: string) => {
    const handler = (await import('@/app/api/llm/route')).POST as Handler;
    const response = await handler(
      request('/api/llm', { method: 'POST', cookie: who.cookie, body: { useMemory: false, stream: false, model: 'qwen3.5-9b', enableTools: false, messages: [{ role: 'user', content: text }] } })
    );
    return (await response.json()) as { lessonsUsed?: string[] };
  };

  beforeAll(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    port = await freePort();
    live = makeCopy('OrthoAI-rehearsal-live-');
    liveEnv = {
      ORTHOAI_DATA_IMAGE: path.join(live, 'live.sparsebundle'),
      ORTHOAI_DATA_MOUNT: path.join(live, 'mnt'),
      ORTHOAI_DATA_KEYCHAIN_SERVICE: SERVICE,
    };
    mounts.push(liveEnv.ORTHOAI_DATA_MOUNT);
    Object.assign(process.env, liveEnv, { ORTHOAI_REQUIRE_ENCRYPTED_DATA: 'true', LLM_SECOND_MODEL: 'checker-rehearsal' });

    // The operator's own setup command, on a throw-away image and Keychain item.
    const setup = operatorCommand(['setup', '--size-gb', '1'], live, liveEnv);
    expect(setup.status, setup.stderr).toBe(0);
    key = /KEY \(shown once\)[\s\S]*?\n {2}(\S+)/.exec(setup.stdout)?.[1] ?? '';
    expect(key.length).toBeGreaterThan(20);
    // The app's start-up check passes only when .data is on the mounted image.
    expect(operatorCommand(['require'], live, liveEnv).status).toBe(0);

    const { LocalEmbeddings } = await import('@/app/lib/memory/rag/embeddings');
    vi.spyOn(LocalEmbeddings.prototype, 'embed').mockResolvedValue([1, 0, 0]);
    vi.spyOn(LocalEmbeddings.prototype, 'embedBatch').mockImplementation(async texts => texts.map(() => [1, 0, 0]));
    vi.spyOn(LocalEmbeddings.prototype, 'getEmbeddingDimension').mockResolvedValue(3);
    vi.spyOn(LocalEmbeddings.prototype, 'checkModelAvailability').mockResolvedValue(true);

    await startChromaFor(`orthoai-rehearsal-live-${process.pid}`, port);
    await openApp(live, port);
  }, 240_000);

  afterAll(async () => {
    try {
      if (memory) memory.resetMemoryManagerForTests();
    } catch {
      // already closed
    }
    process.chdir(repoRoot);
    for (const name of containers) spawnSync('docker', ['rm', '-fv', name], { encoding: 'utf8' });
    for (const mount of mounts) if (fs.existsSync(mount)) spawnSync('hdiutil', ['detach', '-force', mount], { encoding: 'utf8' });
    spawnSync('security', ['delete-generic-password', '-a', os.userInfo().username, '-s', SERVICE], { encoding: 'utf8' });
    const out = process.env.RELEASE_REHEARSAL_OUT;
    if (out) {
      fs.mkdirSync(out, { recursive: true });
      fs.writeFileSync(path.join(out, 'evidence.json'), JSON.stringify({ date: new Date().toISOString(), evidence }, null, 2));
    }
    const stillMounted = (dir: string) => spawnSync('mount', [], { encoding: 'utf8' }).stdout.includes(` on ${fs.realpathSync(dir)}/`);
    const left: string[] = [];
    for (const dir of made) {
      // remove the links first, never what they point to; never walk a folder that still has an image mounted under it
      for (const name of ['app', '.data']) {
        const link = path.join(dir, name);
        if (fs.lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink()) fs.unlinkSync(link);
      }
      if (stillMounted(dir)) {
        left.push(dir);
        continue;
      }
      fs.rmSync(dir, { recursive: true, force: true });
    }
    const keychainLeft = spawnSync('security', ['find-generic-password', '-a', os.userInfo().username, '-s', SERVICE], { encoding: 'utf8' }).status === 0;
    const containersLeft = docker('container', 'ls', '-a', '--format', '{{.Names}}').split('\n').filter(n => n.startsWith('orthoai-rehearsal-'));
    note('clean up', `folders left: ${left.length + made.filter(d => fs.existsSync(d)).length}; Keychain item left: ${keychainLeft}; rehearsal containers left: ${containersLeft.length}`);
    if (out) fs.writeFileSync(path.join(out, 'evidence.json'), JSON.stringify({ date: new Date().toISOString(), evidence }, null, 2));
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  }, 120_000);

  it('four accounts with four roles sign in (clinician A, clinician B, reviewer, operator)', async () => {
    accounts = { A: makeAccount('rehearsal-clinician-a', 'clinician'), B: makeAccount('rehearsal-clinician-b', 'clinician'), R: makeAccount('rehearsal-reviewer', 'reviewer'), O: makeAccount('rehearsal-operator', 'operator') };
    for (const [label, role] of [['A', 'clinician'], ['B', 'clinician'], ['R', 'reviewer'], ['O', 'operator']] as const) {
      const me = await call(accounts[label], 'auth/me', 'GET', '/api/auth/me');
      expect([label, me.status, me.json.user?.role]).toEqual([label, 200, role]);
    }
    expect((await call({ ...accounts.A, cookie: '' }, 'cases', 'GET', '/api/cases')).status).toBe(401);
    note('accounts', 'two clinicians, one reviewer and one operator all got 200 with their own role from /api/auth/me; a request with no session got 401');
  });

  it('each clinician has their own patient and chat; search on real Chroma never crosses them; a reviewer sees nothing', async () => {
    const { A, B, R, O } = accounts;
    ids.caseA = (await call(A, 'cases', 'POST', '/api/cases', { title: 'Rehearsal patient of A', complaints: 'knee pain A', made_up: true })).json.case.id;
    ids.caseB = (await call(B, 'cases', 'POST', '/api/cases', { title: 'Rehearsal patient of B', complaints: 'knee pain B', made_up: true })).json.case.id;
    const manager = memory.getMemoryManager();
    ids.chatA = manager.createConversation('A chat', 'm', ids.caseA, A.user.id).id;
    ids.chatB = manager.createConversation('B chat', 'm', ids.caseB, B.user.id).id;
    await manager.saveMessage(ids.chatA, 'user', 'Okapi note alpha-patient meniscus protocol');
    await manager.saveMessage(ids.chatB, 'user', 'Okapi note beta-patient meniscus protocol');
    expect(await manager.waitForBackgroundIdle()).toBe(true);

    const count = (await (await collectionOf(port)).count()) as number;
    expect(count).toBeGreaterThanOrEqual(2);

    const rag = new (await import('@/app/lib/memory/rag')).RAGManager();
    const newA = manager.createConversation('A new chat', 'm', ids.caseA, A.user.id).id;
    const newB = manager.createConversation('B new chat', 'm', ids.caseB, B.user.id).id;
    const texts = async (conversation: string, user: string) => (await rag.retrieveSimilarMessages('okapi meniscus protocol', 10, conversation, false, user)).map(r => r.message.content).join(' | ');
    expect(await texts(newA, A.user.id)).toMatch(/alpha-patient/);
    expect(await texts(newA, A.user.id)).not.toMatch(/beta-patient/);
    expect(await texts(newB, B.user.id)).toMatch(/beta-patient/);
    expect(await texts(newB, B.user.id)).not.toMatch(/alpha-patient/);
    // naming the other clinician's chat finds nothing
    expect(await rag.retrieveSimilarMessages('okapi meniscus protocol', 10, ids.chatB, false, A.user.id)).toEqual([]);

    const listA = (await call(A, 'cases', 'GET', '/api/cases')).json.cases.map((c: { id: string }) => c.id);
    const listB = (await call(B, 'cases', 'GET', '/api/cases')).json.cases.map((c: { id: string }) => c.id);
    expect([listA, listB]).toEqual([[ids.caseA], [ids.caseB]]);
    expect((await call(A, 'cases/[id]', 'GET', `/api/cases/${ids.caseB}`, undefined, ids.caseB)).status).toBe(404);
    for (const file of ['cases', 'llm']) expect((await call(R, file, file === 'llm' ? 'POST' : 'GET', `/api/${file}`, file === 'llm' ? {} : undefined)).status, `reviewer ${file}`).toBe(403);
    expect((await call(O, 'cases', 'GET', '/api/cases')).status).toBe(403);
    note('isolation', `Each clinician found only their own patient's chat (real similarity search, same vector for every text); the other clinician's chat id found nothing; the patient list showed one patient each; another's patient read 404; the reviewer and the operator got 403 on patient routes`);
  });

  it('a lesson is approved by the operator, used in the next chat, and withdrawn', async () => {
    const { A, B, R, O } = accounts;
    const { LessonStore } = await import('@/app/lib/lessons/store');
    const store = new LessonStore();
    ids.lesson = store.insertPendingLesson({ kind: 'clinical', origin: 'benchmark', bodyArea: 'knee', subspecialty: 'sports medicine', situation: 'A knee injury where surgery is being considered.', advice: 'List the warning signs before considering a procedure.', reason: 'Warning signs change the plan.', sources: ['ev_rehearsal'] });
    for (const name of ['format', 'sources', 'privacy', 'test_check']) store.recordCheck(ids.lesson, name, true, 'rehearsal_pass');
    store.close();
    const { approveFixtureGuidance } = await import('./helpers/approved-guidance');
    approveFixtureGuidance('ev_rehearsal', 'Rehearsal documentation', ['A knee injury where surgery is being considered.', 'List the warning signs before considering a procedure.', 'Warning signs change the plan.']);

    // a reviewer can look at the lesson list and cannot approve; a clinician cannot approve either
    expect((await call(R, 'lessons', 'GET', '/api/lessons')).status).toBe(200);
    expect((await call(R, 'lessons', 'POST', '/api/lessons', { action: 'approve', lessonId: ids.lesson })).status).toBe(403);
    expect((await call(A, 'lessons', 'POST', '/api/lessons', { action: 'approve', lessonId: ids.lesson })).status).toBe(403);

    const { loadClinicalBenchmarkFixtures } = await import('@/app/lib/benchmarks/clinicalReasoning');
    const benchmark = loadClinicalBenchmarkFixtures(path.join(repoRoot, 'app/lib/benchmarks/clinicalReasoning/cases.v2.draft.json')).cases as unknown as Array<{ id: string; expected: Record<string, string[]> }>;
    const realFetch = globalThis.fetch;
    let sentToModel = '';
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      // the Chroma client calls fetch with a Request object; anything that is not a model-server call goes to the real fetch
      const target = url instanceof Request ? url.url : String(url);
      if (!/:8080\//.test(target)) return realFetch(url, init);
      const body = JSON.parse(String(init?.body ?? '{}')) as { model: string; messages?: Array<{ content: string }> };
      const messages = body.messages ?? [];
      const last = messages.at(-1)?.content ?? '';
      let text = 'an answer';
      const asked = /Case ID: (\S+)/.exec(last)?.[1];
      if (asked) {
        // a benchmark case (the drift check): answer from the expected terms, more of them when the lesson is in the request
        const c = benchmark.find(x => x.id === asked)!;
        const withLesson = messages.some(m => m.content.includes('LESSONS:') && m.content.includes('warning signs'));
        const take = (terms: string[], share: number) => terms.slice(0, Math.ceil(terms.length * share));
        const other = withLesson ? 0.75 : 0.5;
        text = ['Assessment', ...take(c.expected.primaryDiagnosis, 1), 'Ranked Differential', ...take(c.expected.differential, other), 'Workup', ...take(c.expected.workup, other),
          'Treatment Plan', ...take(c.expected.treatment, other), 'Red Flags and Escalation', ...take(c.expected.redFlags, withLesson ? 1 : 0.5), 'Exam Protocol', ...take(c.expected.examProtocol, other),
          'Imaging Guidance', ...take(c.expected.imaging, other), 'Rehab and Return-to-Play', ...take(c.expected.rehabRtp, other), 'Next Steps',
        ].map(line => (/^[A-Z]/.test(line) && line.length < 40 && !line.includes(' tear') ? `\n${line}\n` : `- ${line}`)).join('\n');
      } else {
        sentToModel = messages.map(m => m.content).join('\n');
      }
      return { ok: true, status: 200, text: async () => text, json: async () => ({ model: body.model, choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: text } }], usage: { total_tokens: 7 } }) } as unknown as Response;
    }));
    const { strategyManager } = await import('@/app/lib/strategy/manager');
    const { StrategyAnalytics } = await import('@/app/lib/strategy/analytics/tracker');
    vi.spyOn(strategyManager, 'executeStrategy').mockImplementation(async () => {
      const decision = { id: `dec_${Math.random().toString(36).slice(2, 8)}`, strategyName: 'workflow', timestamp: new Date(), selectedModel: 'qwen3.5-9b', temperature: 0.3, maxTokens: 1000, streaming: false, enableTools: false, maxToolLoops: 0, reasoning: 'rehearsal', confidence: 0.9, complexityScore: 30, modelChain: { enabled: true, mergeStrategy: 'last', steps: [{ model: 'qwen3.5-9b', role: 'draft' }] }, metadata: {} };
      await new StrategyAnalytics().logDecision(decision as never);
      return decision as never;
    });

    // before approval: not used
    expect((await chatReply(A, 'My patient has a knee injury and surgery is planned. What next?')).lessonsUsed ?? []).toEqual([]);
    const approved = await call(O, 'lessons', 'POST', '/api/lessons', { action: 'approve', lessonId: ids.lesson });
    expect(approved.status, JSON.stringify(approved.json)).toBe(200);
    // after approval: both clinicians' next chat carries it as labelled data
    for (const who of [A, B]) {
      sentToModel = '';
      expect((await chatReply(who, 'My patient has a knee injury and surgery is planned. What next?')).lessonsUsed).toEqual([ids.lesson]);
      expect(sentToModel).toContain('LESSONS:');
      expect(sentToModel).toContain('warning signs');
    }
    // withdrawn by the operator: no one gets it
    expect((await call(O, 'lessons', 'POST', '/api/lessons', { action: 'undo', lessonId: ids.lesson })).status).toBe(200);
    for (const who of [A, B]) expect((await chatReply(who, 'My patient has a knee injury and surgery is planned. What next?')).lessonsUsed ?? []).toEqual([]);
    const { withLessonStore } = await import('@/app/lib/learning/forgetting');
    withLessonStore(s => {
      expect(s.getLesson(ids.lesson)?.status).toBe('retired');
      expect(s.listAudit(ids.lesson).map(row => [row.actor, row.reasonCode])).toEqual(expect.arrayContaining([['operator', 'undone']]));
    });
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    note('lesson', 'a pending lesson with four passed checks was refused to the reviewer and to a clinician (403), approved by the operator (200, with the drift check run on both stand-in models), carried by both clinicians\' next chat as labelled LESSONS data, then withdrawn by the operator (retired, audit row "operator undone"), after which neither chat carried it');
    // put the embedding stand-ins back for the later steps
    const { LocalEmbeddings } = await import('@/app/lib/memory/rag/embeddings');
    vi.spyOn(LocalEmbeddings.prototype, 'embed').mockResolvedValue([1, 0, 0]);
    vi.spyOn(LocalEmbeddings.prototype, 'embedBatch').mockImplementation(async texts => texts.map(() => [1, 0, 0]));
    vi.spyOn(LocalEmbeddings.prototype, 'getEmbeddingDimension').mockResolvedValue(3);
    vi.spyOn(LocalEmbeddings.prototype, 'checkModelAvailability').mockResolvedValue(true);
  }, 60_000);

  it('backup: stop Chroma, close the image, back it up with the operator command; a closed image and its backup hold no readable text', async () => {
    await closeApp(); // waits for the app's background indexing to finish
    ids.chromaCountAtBackup = String((await (await collectionOf(port)).count()) as number); // counted once the app is idle and before Chroma stops
    docker('stop', containers[0]);
    // the guide's Chroma backup: copy the stopped container's data folder into the mounted, encrypted image (it is closed with the rest)
    const chromaBackup = path.join(liveEnv.ORTHOAI_DATA_MOUNT, '.data', 'chroma-backup');
    fs.mkdirSync(chromaBackup, { recursive: true });
    docker('cp', `${containers[0]}:/data/.`, chromaBackup);
    expect(fs.existsSync(path.join(chromaBackup, 'chroma.sqlite3'))).toBe(true);
    const closed = operatorCommand(['unmount'], live, liveEnv);
    expect(closed.status, closed.stderr).toBe(0);
    expect(operatorCommand(['require'], live, liveEnv).status, 'the start-up check must refuse once the image is closed').not.toBe(0);
    const backup = operatorCommand(['backup', path.join(live, 'backups')], live, liveEnv);
    expect(backup.status, backup.stderr).toBe(0);
    backupFile = /Backed up to (\S+\.sparsebundle)/.exec(backup.stdout)?.[1] ?? '';
    expect(fs.existsSync(backupFile)).toBe(true);
    // the planted words are nowhere in the bytes of the closed image or the backup
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (['alpha-patient', 'beta-patient', 'rehearsal-clinician-a', 'Rehearsal patient of A'].some(word => fs.readFileSync(full).includes(Buffer.from(word)))) hits.push(full);
      }
    };
    walk(liveEnv.ORTHOAI_DATA_IMAGE);
    walk(backupFile);
    expect(hits).toEqual([]);
    note('backup', `Chroma stopped and its data folder copied onto the mounted image with \`docker cp\`, image unmounted (the start-up check then refused), \`data:backup\` copied ${path.basename(backupFile)}; none of four planted words (patient titles, chat text, an account name) appear in any byte of the closed image or of the backup`);
  }, 120_000);

  it('after the backup, the live copy changes; then the backup is restored on a separate copy and the later change is not there (the rollback)', async () => {
    const { A } = accounts;
    // the live image is reopened and gets one more patient and one more chat message (the "later change")
    expect(operatorCommand(['mount'], live, liveEnv).status).toBe(0);
    docker('start', containers[0]);
    await ready(port);
    await openApp(live, port);
    const later = (await call(A, 'cases', 'POST', '/api/cases', { title: 'Rehearsal patient C, after the backup', made_up: true })).json.case.id;
    const manager = memory.getMemoryManager();
    const laterChat = manager.createConversation('C chat', 'm', later, A.user.id).id;
    await manager.saveMessage(laterChat, 'user', 'Okapi note gamma-patient after-backup meniscus protocol');
    expect(await manager.waitForBackgroundIdle()).toBe(true);
    expect((await call(A, 'cases', 'GET', '/api/cases')).json.cases).toHaveLength(2);
    const liveCount = (await (await collectionOf(port)).count()) as number;
    expect(liveCount).toBeGreaterThan(Number(ids.chromaCountAtBackup));
    await closeApp();
    docker('stop', containers[0]);
    expect(operatorCommand(['unmount'], live, liveEnv).status).toBe(0);

    // restore: a different folder, the backup as the image, the same key from the Keychain, its own Chroma container and port
    restored = makeCopy('OrthoAI-rehearsal-restored-');
    const restoredEnv = { ORTHOAI_DATA_IMAGE: backupFile, ORTHOAI_DATA_MOUNT: path.join(restored, 'mnt'), ORTHOAI_DATA_KEYCHAIN_SERVICE: SERVICE };
    mounts.push(restoredEnv.ORTHOAI_DATA_MOUNT);
    // without the key, the backup does not open
    const noKey = operatorCommand(['mount'], restored, { ...restoredEnv, ORTHOAI_DATA_KEYCHAIN_SERVICE: `${SERVICE}-missing` });
    expect(noKey.status).not.toBe(0);
    expect(noKey.stderr).toMatch(/no key/i);
    // with a wrong key (the right Keychain item cannot be swapped, so the image library is asked directly), it does not open either
    const { attachImage, isMounted } = await import('../scripts/data/encryptedImage.mjs');
    fs.mkdirSync(path.join(restored, 'wrong-mnt'));
    expect(() => attachImage({ imagePath: backupFile, passphrase: `${key}-wrong`, mountPoint: path.join(restored, 'wrong-mnt') })).toThrow();
    expect(isMounted(path.join(restored, 'wrong-mnt'))).toBe(false);
    const mounted = operatorCommand(['mount'], restored, restoredEnv);
    expect(mounted.status, mounted.stderr).toBe(0);
    Object.assign(process.env, restoredEnv);
    expect(operatorCommand(['require'], restored, restoredEnv).status).toBe(0);

    // the app keeps one Chroma client for its whole life and expects Chroma at one address, so the restored container takes the same loopback port
    const port2 = port;
    await startChromaFor(`orthoai-rehearsal-restored-${process.pid}`, port2, path.join(restoredEnv.ORTHOAI_DATA_MOUNT, '.data', 'chroma-backup'));
    // what the restored Chroma holds before the app touches it: exactly what the backup held
    const restoredRaw = (await (await collectionOf(port2)).count()) as number;
    expect(restoredRaw).toBe(Number(ids.chromaCountAtBackup));
    await openApp(restored, port2);
    // the sessions in the backup still work: the same cookies, the data as it was at the backup
    const listA = (await call(A, 'cases', 'GET', '/api/cases')).json.cases.map((c: { id: string; title: string }) => c.title);
    expect(listA).toEqual(['Rehearsal patient of A']);
    const listB = (await call(accounts.B, 'cases', 'GET', '/api/cases')).json.cases.map((c: { title: string }) => c.title);
    expect(listB).toEqual(['Rehearsal patient of B']);
    expect((await call(accounts.O, 'auth/me', 'GET', '/api/auth/me')).json.user.role).toBe('operator');
    const restoredCount = (await (await collectionOf(port2)).count()) as number;
    ids.restoredAfterStart = String(restoredCount);
    const rag = new (await import('@/app/lib/memory/rag')).RAGManager();
    const manager2 = memory.getMemoryManager();
    const newA = manager2.createConversation('A after restore', 'm', ids.caseA, A.user.id).id;
    const found = (await rag.retrieveSimilarMessages('okapi meniscus protocol', 10, newA, false, A.user.id)).map(r => r.message.content).join(' | ');
    expect(found).toMatch(/alpha-patient/);
    expect(found).not.toMatch(/beta-patient|gamma-patient/);
    const { withLessonStore } = await import('@/app/lib/learning/forgetting');
    withLessonStore(s => expect(s.getLesson(ids.lesson)?.status).toBe('retired')); // the withdrawal survived the restore
    note('restore and rollback', `the backup opened only with the right key (no Keychain item: refused; a wrong key: refused); on a separate copy and a second Chroma container the same four cookies worked, clinician A saw only "Rehearsal patient of A" (the patient added after the backup was absent), the restored Chroma held ${restoredRaw} records before the app touched it (the backup held ${ids.chromaCountAtBackup}; the live copy had ${liveCount} by then) and ${restoredCount} after the app started, A's search found alpha-patient and neither beta-patient nor gamma-patient, and the lesson was still retired. The live image was untouched by the restore, so rolling back is switching to the backup copy`);
    await closeApp();
    docker('stop', containers[1]);
    expect(operatorCommand(['unmount'], restored, restoredEnv).status).toBe(0);
  }, 240_000);
});
