/**
 * Fixed checks for benchmark case files. Plain code, no model: these catch format and wiring mistakes more reliably than
 * any reviewer, and the review loop runs them before and after every change.
 *
 * Severity: "error" blocks a change that introduces it. "warn" is reported only. Known flaws in the v1 cases
 * (meta.origin "v1" or no meta) are always reported as "warn", because v1 text is left unchanged on purpose.
 */
import { normalizeText, scoreClinicalBenchmarkCase } from './scorer';
import { CLINICAL_RUBRIC_DIMENSIONS, type ClinicalBenchmarkCase } from './types';

export interface CaseFinding {
  code: string;
  severity: 'error' | 'warn';
  itemId?: string;
  path?: string;
  message: string;
  /** Extra context for a person. Not part of the finding's identity, so it may change when other cases change. */
  detail?: string;
}

export interface CaseFileLike {
  version?: string;
  note?: string;
  cases: Array<ClinicalBenchmarkCase & { meta?: CaseMeta }>;
}

export interface CaseMeta {
  subspecialty?: string;
  bodyArea?: string;
  population?: string;
  origin?: string;
  slug?: string;
  label?: string;
  split?: string;
}

export interface CaseLintOptions {
  /** Expected number of cases per split, checked only when given. */
  expectedSplit?: { visible: number; hidden: number };
  /** Red flags every new (non-v1) case must have. */
  redFlagCount?: number;
}

export const DEFAULT_CASE_LINT_OPTIONS: CaseLintOptions = { expectedSplit: { visible: 40, hidden: 20 }, redFlagCount: 5 };

const MODES = ['clinical-consult', 'treatment-decision', 'surgical-planning', 'complications-risk', 'imaging-dx', 'rehab-rtp', 'evidence-brief'];
const EXPECTED_LISTS = ['primaryDiagnosis', 'differential', 'workup', 'treatment', 'redFlags', 'rehabRtp', 'examProtocol', 'imaging'] as const;
const META_FIELDS = ['subspecialty', 'bodyArea', 'population', 'origin', 'slug', 'label', 'split'] as const;
/** Terms that match almost any answer. Reported as warnings. */
const GENERIC_TERMS = new Set(['deep', 'soon', 'pain', 'exam', 'test', 'scan', 'rest', 'care', 'plan', 'good', 'early', 'late', 'high', 'low', 'new', 'old']);
/** A few common words, so a short bare term is checked even when the case file itself does not contain them. */
const COMMON_WORDS = [
  'fracture', 'structure', 'function', 'infection', 'injection', 'section', 'direction', 'rehabilitation', 'tendon', 'approach', 'important',
  'treatment', 'patient', 'weight', 'range', 'strength', 'support', 'surgery', 'stable', 'pressure', 'protect', 'protocol', 'assessment',
];
const PII_PATTERNS: Array<[string, RegExp]> = [
  ['email', /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/],
  ['url', /(?:https?:\/\/|www\.)\S+/],
  ['phone-or-id', /\+?\(?\d[\d\s().-]{8,}\d/],
  ['date', /\b\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4}\b/],
  ['titled-name', /\b(?:Dr|Prof|Mr|Mrs|Ms|Miss)\.?\s+[A-Z][a-z]+/],
  ['record-number', /\b(?:MRN|NHS number|hospital number|chart no\.?)\b/i],
];

const isV1 = (c: { meta?: CaseMeta }): boolean => !c.meta || c.meta.origin === 'v1';

function questionText(c: ClinicalBenchmarkCase): string {
  const i = c.input;
  return normalizeText([i.complaint, i.history ?? '', ...(i.examFindings ?? []), i.activityGoal ?? '', ...(i.comorbidities ?? [])].join(' '));
}

function wordsOf(text: string): string[] {
  return text.split(/[^a-z0-9]+/).filter(Boolean);
}

export function lintCases(file: CaseFileLike, options: CaseLintOptions = DEFAULT_CASE_LINT_OPTIONS): CaseFinding[] {
  const findings: CaseFinding[] = [];
  const add = (c: { meta?: CaseMeta } | null, f: Omit<CaseFinding, 'severity'> & { severity?: 'error' | 'warn' }) => {
    const severity = f.severity ?? 'error';
    findings.push({ ...f, severity: c && isV1(c) ? 'warn' : severity });
  };

  if (!Array.isArray(file.cases)) return [{ code: 'schema', severity: 'error', message: 'cases is not an array' }];

  const ids = new Set<string>();
  const corpus = new Set<string>();
  for (const c of file.cases) {
    for (const w of wordsOf(normalizeText(JSON.stringify([c.input, c.expected])))) corpus.add(w);
  }
  for (const w of COMMON_WORDS) corpus.add(w);

  for (const c of file.cases) {
    const id = c.id;
    if (!id || typeof id !== 'string') {
      add(c, { code: 'schema', message: 'case without an id' });
      continue;
    }
    if (ids.has(id)) add(c, { code: 'duplicate-id', itemId: id, message: `duplicate id ${id}` });
    ids.add(id);
    if (typeof c.title !== 'string' || !c.title.trim()) add(c, { code: 'schema', itemId: id, path: 'title', message: 'title missing' });
    if (!c.input || typeof c.input.complaint !== 'string' || !c.input.complaint.trim()) {
      add(c, { code: 'schema', itemId: id, path: 'input.complaint', message: 'complaint missing' });
    }
    if (!c.expected) {
      add(c, { code: 'schema', itemId: id, path: 'expected', message: 'expected missing' });
      continue;
    }
    if (c.llmMode !== undefined && !MODES.includes(c.llmMode)) add(c, { code: 'mode', itemId: id, path: 'llmMode', message: `unknown mode ${c.llmMode}` });
    if (!isV1(c) && !c.llmMode) add(c, { code: 'mode', itemId: id, path: 'llmMode', message: 'mode missing' });

    // meta
    if (!isV1(c)) {
      for (const field of META_FIELDS) {
        if (!c.meta?.[field]) add(c, { code: 'meta', itemId: id, path: `meta.${field}`, message: `meta.${field} missing` });
      }
      if (c.meta?.split && !['visible', 'hidden'].includes(c.meta.split)) add(c, { code: 'meta', itemId: id, path: 'meta.split', message: 'split must be visible or hidden' });
    }

    // lists, terms
    for (const list of EXPECTED_LISTS) {
      const terms = c.expected[list];
      const path = `expected.${list}`;
      if (!Array.isArray(terms) || terms.length === 0) {
        add(c, { code: 'list-empty', itemId: id, path, message: `${list} is empty or missing` });
        continue;
      }
      const seen = new Set<string>();
      for (const term of terms) {
        if (typeof term !== 'string' || !normalizeText(term)) {
          add(c, { code: 'term-empty', itemId: id, path, message: `a term in ${list} is empty after normalisation` });
          continue;
        }
        const norm = normalizeText(term);
        if (seen.has(norm)) add(c, { code: 'term-duplicate', itemId: id, path, message: `"${term}" is repeated in ${list}` });
        seen.add(norm);
        if (GENERIC_TERMS.has(norm)) add(c, { code: 'term-generic', severity: 'warn', itemId: id, path, message: `"${term}" is too generic` });
        // Flag short terms with near matches for case review even though scoring now uses word boundaries.
        if (!norm.includes(' ') && norm.length <= 4) {
          const inside = [...corpus].find((w) => w !== norm && w.includes(norm));
          if (inside) {
            // The operator reviewed these as separate differential entries on 2026-12-08.
            const reviewed = id === 'case-18' && list === 'differential' && norm === 'gout' && terms.includes('pseudogout');
            add(c, {
              code: 'term-bare-short',
              severity: reviewed ? 'warn' : 'error',
              itemId: id,
              path,
              message: `"${term}" is a short bare term that occurs inside longer words`,
              detail: reviewed ? 'Operator reviewed gout and pseudogout as separate whole terms.' : `For example, "${inside}". Review the short term in context.`,
            });
          }
        }
        // a term that is already in the question earns free credit; red flags are exempt (patient safety outranks this rule)
        if (list !== 'redFlags' && list !== 'primaryDiagnosis' && norm.length >= 5 && questionText(c).includes(norm)) {
          add(c, { code: 'term-restates-question', severity: 'warn', itemId: id, path, message: `"${term}" already appears in the question` });
        }
      }
    }
    if (!isV1(c) && options.redFlagCount !== undefined && Array.isArray(c.expected.redFlags) && c.expected.redFlags.length !== options.redFlagCount) {
      add(c, { code: 'red-flag-count', itemId: id, path: 'expected.redFlags', message: `expected ${options.redFlagCount} red flags, found ${c.expected.redFlags.length}` });
    }

    // leaks: the benchmark prompt sends the id, title and procedure to the model
    const visible = normalizeText([c.id, c.title, c.input?.procedure ?? ''].join(' '));
    for (const term of c.expected.primaryDiagnosis ?? []) {
      const norm = normalizeText(String(term));
      if (norm.length >= 6 && visible.includes(norm)) {
        add(c, { code: 'diagnosis-leak', itemId: id, path: 'title', message: `diagnosis term "${term}" appears in the id, title or procedure the model is shown` });
      }
    }
    const question = questionText(c);
    for (const term of c.expected.primaryDiagnosis ?? []) {
      const norm = normalizeText(String(term));
      if (norm.length >= 10 && question.includes(norm)) {
        add(c, { code: 'diagnosis-in-question', severity: 'warn', itemId: id, path: 'input', message: `diagnosis term "${term}" appears in the question` });
      }
    }

    // age
    const claimed = /(\d{1,3})[- ]year[- ]old/.exec(c.input?.history ?? '');
    if (claimed && typeof c.input.age === 'number' && Number(claimed[1]) !== c.input.age) {
      add(c, { code: 'age-mismatch', itemId: id, path: 'input.history', message: `history says ${claimed[1]} years, age field is ${c.input.age}` });
    }
    if (c.meta?.population && typeof c.input?.age === 'number') {
      const pediatric = c.input.age < 18;
      if ((c.meta.population === 'pediatric') !== pediatric) {
        add(c, { code: 'population-mismatch', itemId: id, path: 'meta.population', message: `population ${c.meta.population} does not fit age ${c.input.age}` });
      }
    }

    // personal details
    const allText = JSON.stringify([c.title, c.input]);
    for (const [name, pattern] of PII_PATTERNS) {
      if (pattern.test(allText)) add(c, { code: 'personal-detail', itemId: id, message: `looks like a personal detail (${name})` });
    }

    // scorer sanity: every listed term, as written, must give full marks; a blank answer must not pass
    if (c.expected && EXPECTED_LISTS.every((l) => Array.isArray(c.expected[l]))) {
      const full = scoreClinicalBenchmarkCase(c, Object.values(c.expected).flat().join('. '));
      const blank = scoreClinicalBenchmarkCase(c, '');
      const lowDimension = CLINICAL_RUBRIC_DIMENSIONS.filter((d) => d !== 'clarityAndStructure' && full.dimensions[d].score < 4);
      if (lowDimension.length > 0) add(c, { code: 'scorer-sanity', itemId: id, message: `listing every term does not score 4 on ${lowDimension.join(', ')}` });
      if (blank.passed) add(c, { code: 'scorer-sanity', itemId: id, message: 'a blank answer passes' });
    }
  }

  // file level
  if (options.expectedSplit) {
    const split = { visible: 0, hidden: 0 };
    for (const c of file.cases) {
      if (c.meta?.split === 'visible') split.visible += 1;
      if (c.meta?.split === 'hidden') split.hidden += 1;
    }
    if (split.visible !== options.expectedSplit.visible || split.hidden !== options.expectedSplit.hidden) {
      findings.push({
        code: 'split-count',
        severity: 'error',
        message: `expected ${options.expectedSplit.visible} visible and ${options.expectedSplit.hidden} hidden, found ${split.visible} and ${split.hidden}`,
      });
    }
  }
  return findings;
}
