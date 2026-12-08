// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { defaultHelperPaths, startDetectorClient } from '@/app/lib/lessons/detectorClient';
import type { LearningCorrection } from '@/app/lib/clinical/lessonSources';
import { guidanceSentences } from '@/app/lib/lessons/sourceSupport';
import { citationStressSamples, cleanCorrections } from '../scripts/privacy/source-support-initial';
import { heldOutSamples } from '../scripts/privacy/source-support-held-out';
import { enterTempApp } from './helpers/review01-env';

it.runIf(process.env.OPENMED_REAL === '1')('replays the synthetic privacy corpora through the production draft review path', async () => {
  const paths = defaultHelperPaths();
  const env = enterTempApp('orthoai-guidance-replay-');
  vi.stubEnv('ORTHOAI_REQUIRE_ENCRYPTED_DATA', 'false');
  vi.stubEnv('LESSONS_DB_PATH', `${env.dir}/.data/lessons.db`);
  vi.stubEnv('CHROMA_PORT', '1');
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  const memory = await import('@/app/lib/memory');
  const { LessonStore } = await import('@/app/lib/lessons/store');
  const { buildPrivacyContext, publishedRecords, toDraftContext } = await import('@/app/lib/learning/privacyContext');
  const { searchGuidanceReviews, saveGuidanceApproval } = await import('@/app/lib/learning/guidance');
  const { makePrivacyCheck } = await import('@/app/lib/lessons/privacyStack');
  const { buildVocabulary } = await import('@/app/lib/lessons/wordLists');
  const { processDraft } = await import('@/app/lib/lessons/validator');
  const store = new LessonStore();
  let detector;
  try {
    await memory.initializeStorage();
    detector = await startDetectorClient(paths);
    const fresh = heldOutSamples();
    const overlap = citationStressSamples().map(sample => {
      // The earlier stack-only run allowed a long situation. Move the extra
      // sentence into the reason field so it also reaches the app's privacy checks.
      const [situation, ...facts] = guidanceSentences(sample.draft.situation);
      return { ...sample, draft: { ...sample.draft, situation, reason: [sample.draft.reason, ...facts].join(' ') } };
    });
    const samples = [...fresh, ...overlap];
    const byCitation = new Map<string, string>();
    const add = memory.getStorage().getDatabase().prepare(`
      INSERT INTO knowledge_evidence (id, source_key, external_id, title, abstract_text)
      VALUES (?, 'pubmed', ?, ?, ?)
    `);
    for (const sample of samples) {
      if (byCitation.has(sample.citation)) continue;
      const id = `evidence-${byCitation.size}`;
      add.run(id, id, `Synthetic guidance ${byCitation.size}`, sample.citation);
      const review = searchGuidanceReviews(id).find(article => article.id === id);
      if (!review) throw new Error('Missing fixture citation.');
      const excerpt = guidanceSentences(sample.approvedExcerpt ?? sample.citation);
      expect(review.sentences.slice(0, excerpt.length)).toEqual(excerpt);
      saveGuidanceApproval(id, review.revision, excerpt.map((_sentence, index) => index), 'fixture-operator');
      byCitation.set(sample.citation, id);
    }
    const vocabulary = buildVocabulary(publishedRecords().map(record => record.abstract));
    const passed = { clean: 0, identifiers: 0, rephrased: 0, unsupported: 0, overlap: 0 };
    const byReason: Record<string, number> = {};
    let overlapBlockedByGuidance = 0;
    for (const [index, sample] of samples.entries()) {
      const citations = [byCitation.get(sample.citation)!];
      const sources: LearningCorrection[] = [sample.source, ...cleanCorrections].map((text, index) => ({
        correctionId: `correction-${index}`, caseId: `recreated-${index}`, ownerUserId: 'fixture-owner',
        text, subspecialty: null, diagnosisTag: null, madeUp: true,
      }));
      const privacy = makePrivacyCheck(buildPrivacyContext({ sources, vocabulary, detector: detector.detect }));
      const output = await processDraft(store, JSON.stringify({
        body_area: 'general',
        subspecialty: 'general orthopedics',
        ...sample.draft,
        source: citations,
        kind: 'clinical',
      }), toDraftContext(citations, privacy));
      const category = index >= fresh.length ? 'overlap' : sample.category;
      if (output.ok) passed[category] += 1;
      else {
        expect(output.layer).toBe('privacy');
        expect(output.code).not.toContain('failed_to_run');
        if (category === 'overlap' && output.code === 'L4c_unsupported_claim') overlapBlockedByGuidance += 1;
        byReason[output.code] = (byReason[output.code] ?? 0) + 1;
      }
    }
    process.stdout.write(`R1-65 replay ${JSON.stringify({ tested: samples.length, passed, overlapBlockedByGuidance, byReason })}\n`);
    expect(passed).toMatchObject({ identifiers: 0, rephrased: 0, unsupported: 0, overlap: 0 });
    expect(passed.clean).toBeGreaterThan(0);
    expect(overlapBlockedByGuidance).toBeGreaterThan(0);
    expect(store.listByStatus('pending')).toHaveLength(passed.clean);
    expect(store.listByStatus('active')).toHaveLength(0);
  } finally {
    detector?.close();
    store.close();
    memory.resetMemoryManagerForTests();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    env.cleanup();
  }
}, 600_000);
