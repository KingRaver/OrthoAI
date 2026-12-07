// @vitest-environment node
//
// REVIEW_01 R1-06 / R1-38: memory search scope and search-copy deletion against a REAL
// Chroma server (no stand-in for the vector database). Real storage, real migrations,
// real keyword search; only the embedding vectors are fake (every text gets a near-identical
// vector, so every saved message passes the similarity threshold and any leak shows).
//
// Skipped unless a Chroma server answers on R01_CHROMA_PORT. To run it, start a throwaway
// server with no volume (never the `chromadb` container that holds the real data):
//
//   docker run -d --rm --name orthoai-review01-chroma -p 127.0.0.1:18000:8000 chromadb/chroma:latest
//   R01_CHROMA_PORT=18000 npx vitest run __tests__/review01.real-chroma.test.ts
//   docker stop orthoai-review01-chroma

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ChromaClient } from 'chromadb';
import { enterTempApp, type Review01Env } from './helpers/review01-env';

const port = process.env.R01_CHROMA_PORT;
const chromaIsUp = port
  ? await fetch(`http://127.0.0.1:${port}/api/v2/heartbeat`, { signal: AbortSignal.timeout(1500) })
      .then(response => response.ok)
      .catch(() => false)
  : false;

const describeReal = chromaIsUp ? describe : describe.skip;

let env: Review01Env;
let memoryModule: typeof import('@/app/lib/memory');
let rag: InstanceType<typeof import('@/app/lib/memory/rag').RAGManager>;
let makeCase: (title: string) => { id: string };
const collectionName = `review01_${Math.random().toString(36).slice(2, 10)}`;

// Near-identical vectors: cosine similarity is about 1 for any two texts.
const fakeVector = (text: string): number[] => {
  let hash = 0;
  for (const char of text) hash = (hash * 31 + char.charCodeAt(0)) % 1000;
  return [1, 0.5, 0.25, 0.125, 0.0625, 0.03125, 0.015625, 0.001 * (hash % 10)];
};

const texts = (results: Array<{ message: { content: string } }>) => results.map(r => r.message.content).join(' | ');

async function saveAndEmbed(conversationId: string, content: string) {
  const message = memoryModule.getStorage().saveMessage({
    id: `msg_${Math.random().toString(36).slice(2, 12)}`,
    conversation_id: conversationId,
    role: 'user',
    content,
  });
  await rag.processMessageForRAG(message);
  return message;
}

beforeAll(async () => {
  if (!chromaIsUp) return;
  env = enterTempApp();
  process.env.CHROMA_HOST = '127.0.0.1';
  process.env.CHROMA_PORT = String(port);
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);

  const { LocalEmbeddings } = await import('@/app/lib/memory/rag/embeddings');
  vi.spyOn(LocalEmbeddings.prototype, 'embed').mockImplementation(async text => fakeVector(text));
  vi.spyOn(LocalEmbeddings.prototype, 'embedBatch').mockImplementation(async items => items.map(fakeVector));
  vi.spyOn(LocalEmbeddings.prototype, 'checkModelAvailability').mockResolvedValue(true);
  vi.spyOn(LocalEmbeddings.prototype, 'getEmbeddingDimension').mockResolvedValue(8);

  memoryModule = await import('@/app/lib/memory');
  await memoryModule.initializeStorage();
  const { RAGManager } = await import('@/app/lib/memory/rag');
  rag = new RAGManager(undefined, collectionName);
  await rag.initialize();
  const { getCaseManager } = await import('@/app/lib/cases');
  makeCase = title => getCaseManager().createCase('test-user', { title });
});

afterAll(async () => {
  if (!chromaIsUp) return;
  await new ChromaClient({ host: '127.0.0.1', port: Number(port) })
    .deleteCollection({ name: collectionName })
    .catch(() => undefined);
  memoryModule.resetMemoryManagerForTests();
  env.cleanup();
  vi.restoreAllMocks();
  delete process.env.CHROMA_PORT;
  delete process.env.CHROMA_HOST;
  delete process.env.RAG_HYBRID;
  delete process.env.RAG_CHUNKING;
});

describeReal('REVIEW_01 against a real Chroma server', () => {
  for (const hybrid of [true, false]) {
    for (const chunking of [true, false]) {
      it(`R1-06: each owner finds only their own chats (hybrid ${hybrid ? 'on' : 'off'}, chunking ${chunking ? 'on' : 'off'})`, async () => {
        process.env.RAG_HYBRID = String(hybrid);
        process.env.RAG_CHUNKING = String(chunking);
        const tag = `${hybrid}-${chunking}`;
        const manager = new memoryModule.MemoryManager();
        const patientA = makeCase(`Real A ${tag}`);
        const patientB = makeCase(`Real B ${tag}`);
        const chatA = manager.createConversation('A chat', 'm', patientA.id, 'test-user');
        const chatB = manager.createConversation('B chat', 'm', patientB.id, 'test-user');
        const general = manager.createConversation('General chat', 'm', null, 'test-user');
        const unrelated = (label: string) => `Okapi ${label} ${tag} protocol notes. `.repeat(3);
        await saveAndEmbed(chatA.id, unrelated('alpha-patient'));
        await saveAndEmbed(chatB.id, unrelated('beta-patient'));
        await saveAndEmbed(general.id, unrelated('general-teaching'));

        const ask = async (conversationId: string) =>
          texts(await rag.retrieveSimilarMessages('okapi protocol notes', 10, conversationId, false));

        // New chats: nothing of the other owners shows, the owner's own chats do.
        const newA = manager.createConversation('A new chat', 'm', patientA.id, 'test-user');
        const foundByA = await ask(newA.id);
        expect(foundByA).toMatch(/alpha-patient/);
        expect(foundByA).not.toMatch(/beta-patient|general-teaching/);

        const newB = manager.createConversation('B new chat', 'm', patientB.id, 'test-user');
        const foundByB = await ask(newB.id);
        expect(foundByB).toMatch(/beta-patient/);
        expect(foundByB).not.toMatch(/alpha-patient|general-teaching/);

        const newGeneral = manager.createConversation('General new chat', 'm', null, 'test-user');
        const foundByGeneral = await ask(newGeneral.id);
        expect(foundByGeneral).toMatch(/general-teaching/);
        expect(foundByGeneral).not.toMatch(/alpha-patient|beta-patient/);

        // An unknown conversation finds nothing.
        expect(await ask('conv_unknown')).toBe('');
      });
    }
  }

  it('R1-38: deleting a conversation removes every search copy (message and chunks) from the real server', async () => {
    process.env.RAG_CHUNKING = 'true';
    const manager = new memoryModule.MemoryManager();
    const patient = makeCase('Real delete patient');
    const chat = manager.createConversation('Delete chat', 'm', patient.id, 'test-user');
    const other = manager.createConversation('Other chat', 'm', makeCase('Real other patient').id, 'test-user');
    await saveAndEmbed(chat.id, 'Quetzalcoatl delete test. '.repeat(40));
    await saveAndEmbed(other.id, 'Axolotl stays. '.repeat(10));

    type Retrieval = import('@/app/lib/memory/rag/retrieval').ChromaRetrieval;
    const retrieval = (rag as unknown as { retrieval: Retrieval }).retrieval;
    const before = (await retrieval.getStats()).count;
    expect(before).toBeGreaterThanOrEqual(2);
    const inChat = await retrieval.search('Quetzalcoatl', 10, { conversation_id: { $eq: chat.id } });
    expect(inChat.length).toBeGreaterThan(0);

    await rag.deleteConversationEmbeddings(chat.id);

    expect(await retrieval.search('Quetzalcoatl', 10, { conversation_id: { $eq: chat.id } })).toEqual([]);
    const keptCopies = await retrieval.search('Axolotl', 10, { conversation_id: { $eq: other.id } });
    expect(keptCopies.length).toBeGreaterThan(0);
    expect((await retrieval.getStats()).count).toBeLessThan(before);

    // A document copy (the profile) is deleted for real too, with no error.
    await rag.upsertUserProfileEmbedding('test-user', 'Made-up profile');
    await expect(rag.deleteUserProfileEmbedding('test-user')).resolves.toBeUndefined();
  });
});
