// @vitest-environment node
//
// REVIEW_02 R02-M6: a fresh data folder gets the bundled references at start-up, and ICD-10 lookup
// returns results after an import. Real storage and routes; the vector store is off, as it may be.

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { enterTempApp, type Review01Env } from './helpers/review01-env';
import { parseIcd10OrderFile } from '@/app/lib/codes/importFiles';

let env: Review01Env;
let memoryModule: typeof import('@/app/lib/memory');
let seed: typeof import('@/app/lib/knowledge/seedBundled').seedBundledKnowledge;

const count = (table: string) =>
  (memoryModule.getStorage().getDatabase().prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;

beforeAll(async () => {
  env = enterTempApp();
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  memoryModule = await import('@/app/lib/memory');
  const { ChromaRetrieval } = await import('@/app/lib/memory/rag/retrieval');
  vi.spyOn(ChromaRetrieval.prototype, 'initialize').mockRejectedValue(new Error('Chroma is off'));
  ({ seedBundledKnowledge: seed } = await import('@/app/lib/knowledge/seedBundled'));
});

afterAll(() => {
  memoryModule.resetMemoryManagerForTests();
  env.cleanup();
  vi.restoreAllMocks();
});

describe('R02-M6: bundled knowledge', () => {
  it('fills an empty database, even with the vector store off', async () => {
    const first = await seed();
    expect(first.referencesAdded).toBeGreaterThan(0);
    expect(first.guidelinesAdded).toBeGreaterThan(0);
    expect(count('clinical_reference_items')).toBe(first.referencesAdded);
    expect(count('knowledge_documents')).toBe(first.guidelinesAdded);
    expect(count('knowledge_chunks')).toBeGreaterThanOrEqual(first.guidelinesAdded);
  });

  it('adds nothing the next time, and keeps an item the operator edited', async () => {
    const db = memoryModule.getStorage().getDatabase();
    const edited = db.prepare('SELECT id FROM clinical_reference_items LIMIT 1').get() as { id: string };
    db.prepare(`UPDATE clinical_reference_items SET summary = 'edited here' WHERE id = ?`).run(edited.id);
    const before = [count('clinical_reference_items'), count('knowledge_documents'), count('knowledge_chunks')];

    expect(await seed()).toEqual({ referencesAdded: 0, guidelinesAdded: 0 });
    expect([count('clinical_reference_items'), count('knowledge_documents'), count('knowledge_chunks')]).toEqual(before);
    expect(db.prepare('SELECT summary FROM clinical_reference_items WHERE id = ?').get(edited.id)).toEqual({
      summary: 'edited here',
    });
  });
});

// Four lines in the layout of icd10cm_order_2026.txt, with its Windows line endings.
const ORDER_FILE = [
  '00001 M17     0 Osteoarthritis of knee                                       Osteoarthritis of knee',
  '00002 M170    1 Bilateral primary osteoarthritis of knee                     Bilateral primary osteoarthritis of knee',
  '00003 M171    0 Unilateral primary osteoarthritis of knee                    Unilateral primary osteoarthritis of knee',
  '00004 M1711   1 Unilateral primary osteoarthritis, right knee                Unilateral primary osteoarthritis, right knee',
  // The 2026 file has codes whose second character is a letter.
  '00005 QA00101 1 SCN2A-related neurodevelopmental disorder                    SCN2A-related neurodevelopmental disorder',
].join('\r\n');

describe('R02-M6: ICD-10-CM import', () => {
  it('reads the CMS order file', () => {
    const codes = parseIcd10OrderFile(ORDER_FILE);
    expect(codes.map(code => code.code)).toEqual(['M17', 'M17.0', 'M17.1', 'M17.11', 'QA0.0101']);
    expect(codes[3]).toEqual({
      code: 'M17.11',
      short_description: 'Unilateral primary osteoarthritis, right knee',
      long_description: 'Unilateral primary osteoarthritis, right knee',
      category: 'M17',
      is_billable: true,
    });
    expect(codes[0].is_billable).toBe(false);
  });

  it('refuses a file in another format', () => {
    expect(() => parseIcd10OrderFile('M1711   Unilateral primary osteoarthritis, right knee')).toThrow(/Line 1/);
  });

  it('makes GET /api/codes/icd10 return results, once each even after a second import', async () => {
    const { GET } = await import('@/app/api/codes/icd10/route');
    const search = async () => {
      const response = await GET(new NextRequest('http://localhost/api/codes/icd10?q=right'));
      return ((await response.json()) as { results: Array<{ code: string }> }).results.map(result => result.code);
    };
    expect(await search()).toEqual([]);

    const { getCodeLookupManager } = await import('@/app/lib/codes');
    getCodeLookupManager().bulkAddICD10(parseIcd10OrderFile(ORDER_FILE));
    getCodeLookupManager().bulkAddICD10(parseIcd10OrderFile(ORDER_FILE));

    expect(await search()).toEqual(['M17.11']);
    expect(count('icd10_codes')).toBe(5);
    expect(count('icd10_fts')).toBe(5);
  });
});
