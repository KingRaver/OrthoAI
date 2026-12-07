// @vitest-environment node
//
// REVIEW_01 Phase 5 (R1-42): a drafted lesson is accepted only in the fixed format, in four layers
// (specs/PRIVATE_LEARNING.md section 6): the server's JSON schema, a small logged normaliser, a strict check that uses the
// same schema, and a one-line reject record that holds no text.
// Real files (a temporary lesson database), the real schema and the real rules. Nothing here calls a model.

import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { enterTempApp, type Review01Env } from './helpers/review01-env';
import { DEFAULT_GUIDELINE_TEMPLATES } from '@/app/lib/knowledge/defaultSources';
import { LESSON_LIMITS } from '@/app/lib/learning/limits';
import {
  LESSON_BODY_AREAS,
  LESSON_DRAFT_FIELDS,
  LESSON_SUBSPECIALTIES,
  lessonDraftSchema,
  lessonJsonSchema,
} from '@/app/lib/lessons/format';
import { normalizeDraftReply } from '@/app/lib/lessons/normalizer';
import { PRIVACY_RULE_TYPES, findIdentifiers } from '@/app/lib/lessons/privacyRules';
import { LessonStore } from '@/app/lib/lessons/store';
import { processDraft, rulesPrivacyCheck, validateDraft, type DraftContext } from '@/app/lib/lessons/validator';

let env: Review01Env;
let store: LessonStore;

const OFFERED = ['pmid_111', 'pmid_222', 'pmid_333'];
const context = (over: Partial<DraftContext> = {}): DraftContext => ({
  offeredSources: OFFERED,
  sourceExists: id => OFFERED.includes(id),
  privacyCheck: rulesPrivacyCheck,
  ...over,
});

const draft = (over: Record<string, unknown> = {}) => ({
  body_area: 'knee',
  subspecialty: 'sports medicine',
  situation: 'A young athlete with a pivoting injury and a large effusion.',
  advice: 'Check for a locked knee before assuming a simple sprain.',
  reason: 'A displaced meniscal tear can block extension and needs earlier imaging.',
  source: ['pmid_111'],
  kind: 'clinical',
  ...over,
});
const reply = (over: Record<string, unknown> = {}) => JSON.stringify(draft(over));

beforeAll(() => {
  env = enterTempApp();
  store = new LessonStore();
});

afterAll(() => {
  store.close();
  env.cleanup();
});

describe('REVIEW_01 R1-42, layer 1 and the shared definition', () => {
  it('the app lists match: subspecialties are the knowledge folder\'s five', () => {
    const fromKnowledge = [...new Set(DEFAULT_GUIDELINE_TEMPLATES.map(t => t.subspecialty))];
    expect([...LESSON_SUBSPECIALTIES].sort()).toEqual(fromKnowledge.sort());
  });

  it('the JSON schema for the server comes from the same definition and carries every limit', async () => {
    const schema = lessonJsonSchema(OFFERED) as {
      type: string;
      additionalProperties: boolean;
      required: string[];
      properties: Record<string, { type?: string; enum?: string[]; maxLength?: number; minItems?: number; maxItems?: number; items?: { enum?: string[] } }>;
    };
    expect(schema.type).toBe('object');
    expect(schema.additionalProperties).toBe(false);
    expect([...schema.required].sort()).toEqual([...LESSON_DRAFT_FIELDS].sort());
    expect(schema.properties.body_area.enum).toEqual([...LESSON_BODY_AREAS]);
    expect(schema.properties.subspecialty.enum).toEqual([...LESSON_SUBSPECIALTIES]);
    expect(schema.properties.situation.maxLength).toBe(LESSON_LIMITS.situationMax);
    expect(schema.properties.advice.maxLength).toBe(LESSON_LIMITS.adviceMax);
    expect(schema.properties.reason.maxLength).toBe(LESSON_LIMITS.reasonMax);
    expect(schema.properties.source.minItems).toBe(1);
    expect(schema.properties.source.maxItems).toBe(LESSON_LIMITS.sourcesMax);
    expect(schema.properties.source.items?.enum).toEqual(OFFERED);
    expect(schema.properties.kind.enum).toEqual(['clinical', 'operator-rule']);
    // The strict check accepts exactly what the schema describes.
    expect(lessonDraftSchema(OFFERED).safeParse(draft()).success).toBe(true);
  });

  it('with no published records offered there is no schema and no lesson can pass', async () => {
    expect(() => lessonJsonSchema([])).toThrow();
    expect(await validateDraft(reply(), context({ offeredSources: [] }))).toMatchObject({ ok: false, code: 'no_sources_offered' });
  });
});

describe('REVIEW_01 O4: the model that drafts lessons', () => {
  it('is Qwen3.5-9B unless the operator names another, and a blank setting does not count', async () => {
    const { getLessonDraftingModel } = await import('@/app/lib/llm/config');
    const saved = process.env.LLM_LESSON_DRAFT_MODEL;
    try {
      delete process.env.LLM_LESSON_DRAFT_MODEL;
      expect(getLessonDraftingModel()).toBe('qwen3.5-9b');
      process.env.LLM_LESSON_DRAFT_MODEL = '   ';
      expect(getLessonDraftingModel()).toBe('qwen3.5-9b');
      process.env.LLM_LESSON_DRAFT_MODEL = 'gemma-4-e4b';
      expect(getLessonDraftingModel()).toBe('gemma-4-e4b');
    } finally {
      if (saved === undefined) delete process.env.LLM_LESSON_DRAFT_MODEL;
      else process.env.LLM_LESSON_DRAFT_MODEL = saved;
    }
  });
});

describe('REVIEW_01 R1-42, layer 2: the normaliser', () => {
  it('removes one json fence around the whole reply, says so, and changes nothing else', async () => {
    const body = reply();
    expect(normalizeDraftReply('```json\n' + body + '\n```')).toEqual({ text: body, steps: ['remove_json_fence'] });
    expect(normalizeDraftReply('```\n' + body + '\n```')).toEqual({ text: body, steps: ['remove_json_fence'] });
    expect(normalizeDraftReply('  ' + body + '\n')).toEqual({ text: body, steps: [] });
  });

  it('does not repair anything else: text around the fence, or a fence inside a field, is left for the strict check', async () => {
    const body = reply();
    expect(normalizeDraftReply('Here is the lesson:\n```json\n' + body + '\n```').steps).toEqual([]);
    const inner = JSON.stringify(draft({ advice: 'Use ```json fences``` rarely.' }));
    expect(normalizeDraftReply(inner)).toEqual({ text: inner, steps: [] });
    expect(await validateDraft('Here is the lesson:\n```json\n' + body + '\n```', context())).toMatchObject({ ok: false, code: 'not_json' });
  });

  it('a fenced reply passes, and the step is logged each time it fires', async () => {
    const before = store.countNormalizerSteps('remove_json_fence');
    const outcome = await processDraft(store, '```json\n' + reply() + '\n```', context());
    expect(outcome.ok).toBe(true);
    expect(store.countNormalizerSteps('remove_json_fence')).toBe(before + 1);
    await processDraft(store, reply(), context()); // not fenced: no step
    expect(store.countNormalizerSteps('remove_json_fence')).toBe(before + 1);
  });
});

describe('REVIEW_01 R1-42, layer 3: the strict check', () => {
  it('accepts a clean general lesson and stores it in the stored form', async () => {
    const result = await validateDraft(reply(), context());
    expect(result).toMatchObject({
      ok: true,
      lesson: { kind: 'clinical', bodyArea: 'knee', subspecialty: 'sports medicine', sources: ['pmid_111'] },
    });
  });

  const broken: Array<[string, string, string]> = [
    ['not JSON', 'I think the lesson should say this.', 'not_json'],
    ['an array', '[1, 2]', 'not_an_object'],
    ['an extra field (a patient ID)', reply({ patient_id: 'case_123' }), 'schema_root_unrecognized_keys'],
    ['a missing field', JSON.stringify({ ...draft(), reason: undefined }), 'schema_reason_invalid_type'],
    ['body area outside the list', reply({ body_area: 'toe' }), 'schema_body_area_invalid_value'],
    ['subspecialty outside the list', reply({ subspecialty: 'cardiology' }), 'schema_subspecialty_invalid_value'],
    ['kind outside the list', reply({ kind: 'secret' }), 'schema_kind_invalid_value'],
    ['a situation over 200 characters', reply({ situation: 'x'.repeat(201) }), 'schema_situation_too_big'],
    ['advice over 400 characters', reply({ advice: 'x'.repeat(401) }), 'schema_advice_too_big'],
    ['a reason over 300 characters', reply({ reason: 'x'.repeat(301) }), 'schema_reason_too_big'],
    ['an empty situation', reply({ situation: '' }), 'schema_situation_too_small'],
    ['a blank situation', reply({ situation: '   ' }), 'blank_situation'],
    ['no source', reply({ source: [] }), 'schema_source_too_small'],
    ['a source that was not offered', reply({ source: ['pmid_999'] }), 'schema_source.0_invalid_value'],
    ['a source given as a number', reply({ source: [111] }), 'schema_source.0_invalid_value'],
    ['a stray template tag', reply({ advice: 'Check the knee <|channel|> now.' }), 'stray_tag_advice'],
  ];
  for (const [name, text, code] of broken) {
    it(`rejects ${name}`, async () => {
      const result = await validateDraft(text, context());
      expect(result).toMatchObject({ ok: false, layer: 'format', code });
    });
  }

  it('rejects four sources even when all four were offered (at most 3)', async () => {
    const four = [...OFFERED, 'pmid_444'];
    const result = await validateDraft(reply({ source: four }), context({ offeredSources: four, sourceExists: () => true }));
    expect(result).toMatchObject({ ok: false, layer: 'format', code: 'schema_source_too_big' });
  });

  it('rejects a source that was offered but no longer exists as a published record', async () => {
    expect(await validateDraft(reply(), context({ sourceExists: () => false }))).toMatchObject({ ok: false, layer: 'sources', code: 'source_not_found' });
    expect(
      await validateDraft(reply(), context({ sourceExists: () => { throw new Error('database closed'); } }))
    ).toMatchObject({ ok: false, layer: 'sources', code: 'source_lookup_failed' });
  });

  it('rejects when the privacy check cannot run, or is missing: it never passes by default', async () => {
    expect(
      await validateDraft(reply(), context({ privacyCheck: () => { throw new Error('detector not installed'); } }))
    ).toMatchObject({ ok: false, layer: 'privacy', code: 'privacy_check_failed_to_run' });
    expect(await validateDraft(reply(), context({ privacyCheck: undefined as never }))).toMatchObject({
      ok: false,
      code: 'privacy_check_failed_to_run',
    });
  });
});

describe('REVIEW_01 R1-42: each kind of identifier is rejected, and the record holds no text', () => {
  // Every case plants a made-up word, to prove it reaches no stored row or file.
  const PLANT = 'Quillfeatherton';
  const kinds: Array<[string, string, string]> = [
    ['an email address', `Send results to ${PLANT.toLowerCase()}@example.org for review.`, 'email'],
    ['a web address', `See https://clinic.example.org/${PLANT.toLowerCase()} for the protocol.`, 'url'],
    ['a numeric date', 'The injury happened on 12/03/2024 during a match.', 'date_numeric'],
    ['a written date', 'Reviewed on the 3rd of March 2024 in clinic.', 'date_text'],
    ['an exact age', 'A 34-year-old runner with heel pain.', 'age'],
    ['a record number', 'MRN 48213377 was reviewed twice.', 'keyword_id'],
    ['a phone number', 'Call +30 210 1234567 before the visit.', 'number_sequence'],
    ['a code with letters and digits', 'The device AB12345 was replaced.', 'alnum_code'],
    ['a postal code', 'Based near 90210 for follow up.', 'postal_us'],
    ['a street address', 'Lives at 42 Maple Street and walks daily.', 'street'],
    ['a named doctor', `Dr ${PLANT} advised rest first.`, 'title_name'],
    ['a named clinic', `Seen at Riverside Clinic ${PLANT}.`, 'facility'],
    ['a town after a preposition', `Treated in ${PLANT} last winter.`, 'place_after_preposition'],
  ];
  for (const [name, advice, type] of kinds) {
    it(`rejects ${name}`, async () => {
      const rejectsBefore = store.countRejects();
      const lessonsBefore = store.listByStatus('pending').length;
      const outcome = await processDraft(store, reply({ advice }), context());
      expect(outcome.ok).toBe(false);
      // The matching rule is among those that fire (a text can trip several; the first by position is reported).
      expect(findIdentifiers(advice).map(m => m.type)).toContain(type);
      expect(outcome).toMatchObject({ ok: false, layer: 'privacy' });
      expect((outcome as { code: string }).code).toMatch(/^L2_rule_/);
      // One new one-line reason, no new lesson.
      expect(store.countRejects()).toBe(rejectsBefore + 1);
      expect(store.listByStatus('pending')).toHaveLength(lessonsBefore);
    });
  }

  it('covers every kind of identifier rule that exists', async () => {
    const covered = new Set(kinds.map(k => k[2]));
    // `ip` and `file_name` and `postal_uk` are covered by the matcher tests below.
    for (const type of PRIVACY_RULE_TYPES) {
      if (['ip', 'file_name', 'postal_uk'].includes(type)) continue;
      expect(covered.has(type), `no test for ${type}`).toBe(true);
    }
    expect(findIdentifiers('Device at 192.168.10.4 logged it.').map(m => m.type)).toContain('ip');
    expect(findIdentifiers('The file knee_scan.dcm was opened.').map(m => m.type)).toContain('file_name');
    expect(findIdentifiers('Posted to SW1A 1AA last week.').map(m => m.type)).toContain('postal_uk');
  });

  it('the reject records, the log and both database files hold none of the planted text', async () => {
    const reasons = JSON.stringify(store.listRejects());
    expect(store.listRejects().length).toBeGreaterThanOrEqual(kinds.length);
    expect(reasons).not.toContain(PLANT);
    expect(reasons).not.toMatch(/@|https?:|MRN|Maple|Riverside/);
    store.close();
    const dir = path.join(env.dir, '.data');
    for (const name of fs.readdirSync(dir).filter(n => n.startsWith('lessons.db'))) {
      const bytes = fs.readFileSync(path.join(dir, name));
      expect(bytes.includes(Buffer.from(PLANT))).toBe(false);
      expect(bytes.includes(Buffer.from('48213377'))).toBe(false);
    }
    store = new LessonStore();
  });

  it('a clean lesson still passes, and a spinal level is refused (a known false positive of the rules, recorded in M25)', async () => {
    expect((await processDraft(store, reply(), context())).ok).toBe(true);
    const level = await processDraft(store, reply({ advice: 'Image the L4-L5 level when leg pain follows a fall.' }), context());
    expect(level).toMatchObject({ ok: false, layer: 'privacy', code: 'L2_rule_alnum_code' });
  });
});
