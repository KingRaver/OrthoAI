// @vitest-environment node
//
// Text longer than the embedding server accepts. llama-server refuses it with a 500, so a long answer
// was saved but never filed for search. The reply below is the one llama-server 1.1.0 gives.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocalEmbeddings } from '@/app/lib/memory/rag/embeddings';

const LIMIT = 100;
let sent: string[][];

/** Refuses a text over LIMIT characters. The vector is [share of "a", share of "b"]. */
function server(refusal = `input (9 tokens) is too large to process. increase the physical batch size (current batch size: 5)`) {
  return vi.fn(async (_url: unknown, init: RequestInit) => {
    const input = (JSON.parse(String(init.body)) as { input: string | string[] }).input;
    const texts = Array.isArray(input) ? input : [input];
    sent.push(texts);
    if (texts.some(text => text.length > LIMIT)) {
      return new Response(JSON.stringify({ error: { code: 500, message: refusal } }), { status: 500 });
    }
    const share = (text: string, letter: string) => text.split(letter).length - 1;
    return Response.json({ data: texts.map(text => ({ embedding: [share(text, 'a'), share(text, 'b')] })) });
  });
}

beforeEach(() => {
  sent = [];
  vi.stubEnv('EMBEDDING_REQUEST_RETRIES', '0');
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('text longer than the embedding server accepts', () => {
  it('is cut into parts that fit, with nothing left out, and gets one vector', async () => {
    vi.stubGlobal('fetch', server());
    const text = 'a '.repeat(150) + 'b '.repeat(150);
    const vector = await new LocalEmbeddings().embed(text);

    const parts = sent.flat().filter(part => part.length <= LIMIT);
    expect(parts.join('')).toBe(text);
    expect(Math.hypot(...vector)).toBeCloseTo(1);
    expect(vector[0]).toBeCloseTo(vector[1]); // as much of one letter as of the other
  });

  it('gives each part weight by its length', async () => {
    vi.stubGlobal('fetch', server());
    const vector = await new LocalEmbeddings().embed('a'.repeat(300) + 'b'.repeat(100));
    expect(vector[0] / vector[1]).toBeCloseTo(3);
  });

  it('does not stop the other texts of a batch, and keeps their order', async () => {
    vi.stubGlobal('fetch', server());
    const vectors = await new LocalEmbeddings().embedBatch(['b', 'a'.repeat(250), 'b']);
    expect(vectors).toEqual([[0, 1], [1, 0], [0, 1]]);
  });

  it('never cuts a character in half', async () => {
    vi.stubGlobal('fetch', server());
    await new LocalEmbeddings().embed('a' + '🦴'.repeat(120));
    expect(sent.flat().every(part => part.isWellFormed())).toBe(true);
  });

  it('leaves text that fits in one request', async () => {
    vi.stubGlobal('fetch', server());
    await new LocalEmbeddings().embed('a'.repeat(LIMIT));
    expect(sent).toHaveLength(1);
  });

  it('still fails on any other server error, without cutting the text', async () => {
    vi.stubGlobal('fetch', server('out of memory'));
    await expect(new LocalEmbeddings().embed('a'.repeat(300))).rejects.toThrow('Embedding failed: 500');
    expect(sent).toHaveLength(1);
  });
});
