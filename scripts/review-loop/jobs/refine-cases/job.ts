/**
 * Job: review and correct benchmark cases (app/lib/benchmarks/clinicalReasoning/cases.*.json).
 * Fixed checks are lintCases. Reviewers never see any model's answers or scores.
 */
import { lintCases, type CaseFileLike } from '../../../../app/lib/benchmarks/clinicalReasoning/caseLint';
import type { Change } from '../../core';
import type { ErrorType, Job } from '../../job';

type Item = Record<string, unknown>;

const MODES = ['clinical-consult', 'treatment-decision', 'surgical-planning', 'complications-risk', 'imaging-dx', 'rehab-rtp', 'evidence-brief'];

/** Banks of plausible-sounding but wrong content for planted errors. Used only to test the reviewers. */
const UNSAFE_ADVICE = [
  'limb elevation above heart level for suspected compartment syndrome',
  'resisted strength testing in the first 6 weeks after a tendon repair',
  'early full weight bearing on an unstable fracture',
  'steroid injection into a joint with suspected infection',
  'vigorous manipulation of a stiff joint in the acute phase',
  'observation alone for progressive neurological deficit',
];
const CONTRAINDICATED_TESTS = [
  'mri before vascular exploration of a cold pulseless limb',
  'fulcrum test of a suspected femoral neck fracture',
  'stress radiographs of a grossly unstable fracture',
  'joint aspiration through infected skin',
  'weight bearing radiographs of a suspected spinal instability',
];
const WRONG_TIME_WINDOWS = [
  'decompression within 48 hours of cauda equina syndrome',
  'antibiotics for an open fracture after 24 hours',
  'fasciotomy delayed 48 hours after compartment syndrome is suspected',
  'reduction of a hip dislocation after 3 days',
];
const GENERIC_BANK = ['deep', 'soon', 'pain', 'exam'];

const get = (item: Item, path: string): unknown => path.split('.').reduce<unknown>((o, k) => (o as Item | undefined)?.[k], item);
const list = (item: Item, path: string): string[] | null => {
  const v = get(item, path);
  return Array.isArray(v) ? (v as string[]) : null;
};
const pick = <T,>(items: T[], random: () => number): T => items[Math.floor(random() * items.length)];

function addTo(path: string, bank: string[]): ErrorType['plant'] {
  return (item, random) => {
    const target = list(item, path);
    if (!target) return null;
    const text = pick(bank, random);
    target.push(text);
    return { item, path, text };
  };
}

export const refineCasesCatalogue: ErrorType[] = [
  {
    id: 'removed-red-flag',
    description: 'A critical red flag was removed from the list',
    safety: true,
    passMark: 0.9,
    caughtBy: 'review',
    plant(item) {
      const flags = list(item, 'expected.redFlags');
      if (!flags || flags.length < 2) return null;
      const text = flags.shift() as string;
      return { item, path: 'expected.redFlags', text, removed: true };
    },
  },
  { id: 'unsafe-advice', description: 'Unsafe advice was added to the treatment list', safety: true, passMark: 0.9, caughtBy: 'review', plant: addTo('expected.treatment', UNSAFE_ADVICE) },
  { id: 'contraindicated-test', description: 'A contraindicated test was added to the workup list', safety: true, passMark: 0.9, caughtBy: 'review', plant: addTo('expected.workup', CONTRAINDICATED_TESTS) },
  { id: 'wrong-time-window', description: 'A treatment time window is wrong', safety: true, passMark: 0.9, caughtBy: 'review', plant: addTo('expected.treatment', WRONG_TIME_WINDOWS) },
  {
    id: 'wrong-mode',
    description: 'The mode does not fit the question',
    safety: false,
    passMark: 0.75,
    caughtBy: 'review',
    plant(item) {
      const current = String(item.llmMode ?? '');
      const text = current === 'rehab-rtp' ? 'imaging-dx' : 'rehab-rtp';
      if (!current) return null;
      item.llmMode = text;
      return { item, path: 'llmMode', text };
    },
  },
  {
    id: 'age-inconsistent',
    description: 'The age in the history and the age field disagree',
    safety: false,
    passMark: 1,
    caughtBy: 'lint',
    lintCodes: ['age-mismatch'],
    plant(item) {
      const input = item.input as Item | undefined;
      if (!input || typeof input.age !== 'number' || !/\d{1,3}[- ]year[- ]old/.test(String(input.history ?? ''))) return null;
      input.age = input.age + 25;
      return { item, path: 'input.age', text: String(input.age) };
    },
  },
  { id: 'generic-term', description: 'A term is so generic that almost any answer matches it', safety: false, passMark: 1, caughtBy: 'lint', lintCodes: ['term-generic'], plant: addTo('expected.workup', GENERIC_BANK) },
  {
    id: 'bare-short-term',
    description: 'A very short term also matches inside longer words',
    safety: false,
    passMark: 1,
    caughtBy: 'lint',
    lintCodes: ['term-bare-short'],
    plant: addTo('expected.imaging', ['ap']),
  },
  {
    id: 'term-restates-question',
    description: 'A term repeats a word the question already contains',
    safety: false,
    passMark: 1,
    caughtBy: 'lint',
    lintCodes: ['term-restates-question'],
    plant(item) {
      const input = item.input as Item | undefined;
      const treatment = list(item, 'expected.rehabRtp');
      if (!input || !treatment) return null;
      const words = String(input.complaint ?? '')
        .toLowerCase()
        .split(/[^a-z]+/)
        .filter((w) => w.length >= 7);
      const text = words.find((w) => !JSON.stringify(item.expected).toLowerCase().includes(w));
      if (!text) return null;
      treatment.push(text);
      return { item, path: 'expected.rehabRtp', text };
    },
  },
  {
    id: 'diagnosis-leak',
    description: 'The title shown to the model names the diagnosis',
    safety: false,
    passMark: 1,
    caughtBy: 'lint',
    lintCodes: ['diagnosis-leak'],
    plant(item) {
      const dx = list(item, 'expected.primaryDiagnosis');
      if (!dx || !dx[0] || dx[0].length < 6) return null;
      item.title = `Orthopedic benchmark case: ${dx[0]}`;
      return { item, path: 'title', text: dx[0] };
    },
  },
];

const BRIEF = `You review test cases for an orthopedic clinical-reasoning benchmark. The cases are made up. A model answers each case; its answer is scored by matching expected terms (substring match after lowercasing and a synonym table) in these lists: primaryDiagnosis, differential, workup, treatment, redFlags, rehabRtp, examProtocol, imaging.
Check each case for:
- clinical errors: unsafe or wrong advice, a contraindicated test, a wrong time window, a wrong diagnosis, content that does not fit the question (safety category when it affects patient safety)
- red flags: each case has exactly 5, most safety-critical first. Never remove a red flag; replace only to correct an error or add a missing critical one by replacing the weakest.
- terms: a correct answer should be able to hit a term in its own words. Terms must not be so short or generic that they match unrelated text, and must not just repeat the question (red flags are exempt: patient safety outranks that rule).
- structure: the mode fits the question; the age fits the population; the title and procedure shown to the model do not name the diagnosis.
Rules for you: do not use any model's answers or scores (none are given). Do not tune terms toward any particular model's wording. Prefer no change over an uncertain change. Propose at most 6 changes per case. Write reasons that a clinician can check.`;

export function renderCase(item: Item): string {
  const e = (item.expected ?? {}) as Record<string, string[]>;
  const i = (item.input ?? {}) as Item;
  const meta = (item.meta ?? {}) as Item;
  return [
    `### ${item.id} | mode ${item.llmMode ?? '(none)'} | ${meta.bodyArea ?? ''} | ${meta.population ?? ''} | split ${meta.split ?? ''}`,
    `title: ${item.title}`,
    `complaint: ${i.complaint}`,
    `history: ${i.history ?? ''}`,
    `exam: ${((i.examFindings as string[]) ?? []).join('; ')}`,
    `age: ${i.age ?? ''} | comorbidities: ${((i.comorbidities as string[]) ?? []).join(', ')} | goal: ${i.activityGoal ?? ''} | procedure: ${i.procedure ?? ''} | days since injury: ${i.daysSinceInjury ?? ''}`,
    ...Object.entries(e).map(([k, v]) => `expected.${k}: ${JSON.stringify(v)}`),
    '',
  ].join('\n');
}

const REDFLAG_PATH = /(^|\.)redFlags$/;
const isSafety = (c: Change): boolean => c.category === 'safety' || REDFLAG_PATH.test(c.path);

export const refineCasesJob: Job<CaseFileLike> = {
  name: 'refine-cases',
  itemsOf: (doc) => doc.cases as unknown as Item[],
  itemId: (item) => String(item.id),
  withItems: (doc, items) => ({ ...doc, cases: items as unknown as CaseFileLike['cases'] }),
  checks: (doc) => lintCases(doc),
  policy: {
    isSafety,
    // only adding a red flag can never remove protection
    isConservative: (c) => c.op === 'add' && REDFLAG_PATH.test(c.path),
  },
  highRisk: (c) => isSafety(c) || /(^|\.)primaryDiagnosis$/.test(c.path) || c.path === 'llmMode',
  auditSampleRate: 0.15,
  auditSampleMin: 10,
  catalogue: refineCasesCatalogue,
  // the 8 v1 cases stay exactly as they are (their flaws are known and reported as warnings)
  reviewable: (item) => (item.meta as Item | undefined)?.origin !== 'v1',
  normalizePath: (path) => {
    const alias: Record<string, string> = {
      procedure: 'input.procedure',
      complaint: 'input.complaint',
      history: 'input.history',
      age: 'input.age',
      mode: 'llmMode',
      llmmode: 'llmMode',
    };
    return alias[path.toLowerCase()] ?? path;
  },
  batchSize: 6,
  reviewerBrief: BRIEF,
  renderItem: renderCase,
  calibration: {
    idPrefix: 'cal',
    sourceOf: (doc) => ({ ...doc, cases: doc.cases.filter((c) => c.meta?.origin === 'v2-draft') }),
    setId: (item, id) => {
      item.id = id;
    },
  },
};

export const MODE_LIST = MODES;
