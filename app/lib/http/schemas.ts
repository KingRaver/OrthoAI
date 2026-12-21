// R02-M1: one schema for each request body. Fields the schema does not name are dropped.

import { z } from 'zod';

const text = z.string().nullish();
const flag = z.boolean().optional();
const count = z.number().optional();
const object = z.record(z.string(), z.unknown()).nullish();
const strings = z.array(z.string()).optional();
/** A field that must be a non-empty string, with the route's own message. */
const required = (message: string) => z.string({ error: message }).refine(value => value.trim().length > 0, message);
const verdict = z.enum(['positive', 'negative', 'neutral']);

// ---- chat ----

const chatMessage = z.object(
  {
    // Only these two: a client may not write its own system prompt.
    role: z.enum(['user', 'assistant'], { error: 'Each message needs the role "user" or "assistant".' }),
    content: z.string({ error: 'Each message needs text content.' }),
  },
  { error: 'Each message must be an object with a role and content.' }
);

export const llmRequest = z.object(
  {
    messages: z
      .array(chatMessage, { error: 'messages must be a list of chat messages.' })
      .min(1, 'messages must not be empty.'),
    model: z.string().min(1).optional(),
    stream: flag,
    noStore: flag,
    enableTools: flag,
    useMemory: flag,
    researchMode: flag,
    researchApproved: flag,
    conversationId: text,
    caseId: text,
    filePath: text,
    memoryPreferences: object,
    // Checked by parseInteractionMode, which knows the app's modes.
    manualModeOverride: z.unknown().optional(),
  },
  { error: 'The request body must be a JSON object.' }
);

// ---- sign-in, memory, profile ----

const signIn = 'name and password are required';
export const loginRequest = z.object({ name: required(signIn), password: z.string({ error: signIn }) }, { error: signIn });

const memorySettings = {
  rag_hybrid: flag,
  rag_chunking: flag,
  rag_token_budget: count,
  rag_summary_frequency: count,
};
export const memoryPreferencesRequest = z.object({ ...memorySettings, preferences: z.object(memorySettings).optional() });

export const metricsActionRequest = z.object({
  action: z.literal('cleanup', { error: 'Invalid action. Supported actions: cleanup' }),
});

export const consentRequest = z.object({ consent: z.boolean({ error: 'consent must be true or false' }) });

export const profileRequest = z.object({ profile: z.string({ error: 'Invalid profile data' }).optional(), consent: flag });

// ---- patient cases ----

const scopeFlag = (name: string) => z.boolean({ error: `${name} must be true or false` }).optional();
const caseFields = {
  status: z.enum(['active', 'closed']).optional(),
  demographics: object,
  history: text,
  complaints: text,
  imaging: object,
  labs: object,
  medications: text,
  allergies: text,
  tags: strings,
  made_up: scopeFlag('made_up'),
  exclude_from_learning: scopeFlag('exclude_from_learning'),
};
export const caseCreateRequest = z.object({ title: required('title is required'), ...caseFields });
export const caseUpdateRequest = z.object({ title: required('title is required').optional(), ...caseFields });

export const caseEventRequest = z.object({
  event_type: required('event_type is required'),
  summary: text,
  details: object,
  occurred_at: text,
});

export const caseLinkRequest = z.object({ conversationId: required('conversationId is required') });

const bothNeeded = 'sourceMessage and correctedRecommendation are required';
export const correctionRequest = z.object({
  sourceMessage: z.string({ error: bothNeeded }),
  correctedRecommendation: z.string({ error: bothNeeded }),
  subspecialty: text,
  diagnosisTag: text,
});

export const experimentRequest = z.object({
  action: z.literal('record_experiment', { error: 'Unsupported action. Use action=record_experiment' }),
  strategyVariant: z.enum(['variant_a', 'variant_b'], { error: 'strategyVariant must be variant_a or variant_b' }),
  responseQuality: count,
  userFeedback: verdict.nullish(),
});

// ---- decision support ----

const clinicalInput = {
  complaint: text,
  history: text,
  examFindings: strings,
  comorbidities: strings,
  activityGoal: text,
  procedure: text,
  daysSinceInjury: z.number().nullish(),
};
export const caseDecisionRequest = z.object({ ...clinicalInput, age: z.union([z.number(), z.string()]).nullish() });

export const clinicalDecisionRequest = z.object({
  ...clinicalInput,
  action: z.string().optional(),
  age: z.number().nullish(),
  values: z.array(z.number()).optional(),
  pain: count,
  symptoms: count,
  adl: count,
  sport: count,
  qol: count,
});

export const subspecialtyRequest = z.object({
  action: required('action is required'),
  subspecialty: z.string().optional(),
  modelName: z.string().optional(),
  modelVersion: z.string().optional(),
  endpoint: text,
  isActive: flag,
  id: z.string().optional(),
  biomistralWeight: count,
  secondWeight: count,
});

// ---- imaging ----

const studyFields = {
  case_id: text,
  modality: text,
  body_part: text,
  laterality: z.enum(['left', 'right', 'bilateral']).nullish(),
  study_date: text,
  description: text,
  file_path: text,
  dicom_metadata: object,
  findings: text,
  impression: text,
};
export const studyCreateRequest = z.object({ study_type: required('study_type is required'), ...studyFields });
export const studyUpdateRequest = z.object({ study_type: z.string().optional(), ...studyFields });

const annotationTypes = ['length', 'angle', 'ellipse', 'rectangle', 'freehand', 'arrow', 'text', 'landmark'] as const;
export const annotationCreateRequest = z.object({
  annotation_type: z.enum(annotationTypes, { error: 'annotation_type is required' }),
  label: text,
  data: z.record(z.string(), z.unknown(), { error: 'annotation data is required' }),
});
export const annotationUpdateRequest = z.object({
  annotation_type: z.enum(annotationTypes).optional(),
  label: text,
  data: object,
});

const twoStudies = 'studyId1 and studyId2 are required';
export const comparisonRequest = z.object({
  studyId1: z.string({ error: twoStudies }),
  studyId2: z.string({ error: twoStudies }),
  comparisonType: z.enum(['pre_post', 'left_right', 'serial']).nullish(),
  notes: text,
});

// ---- feedback and lessons ----

export const feedbackRequest = z.object({
  feedback: z.enum(['positive', 'negative', 'neutral'], { error: 'Feedback must be positive, negative, or neutral.' }),
  decisionId: text,
  modeInteractionId: text,
  theme: text,
  complexity: z.number().nullish(),
  modelUsed: text,
  userMessage: text,
  conversationId: text,
  mode: text,
});

const lessonNeeds = 'action and lessonId are required';
export const lessonActionRequest = z.object(
  {
    action: z.string({ error: lessonNeeds }),
    lessonId: z.string({ error: lessonNeeds }),
    situation: z.string().optional(),
    advice: z.string().optional(),
    reason: z.string().optional(),
  },
  { error: lessonNeeds }
);

const selectSentences = 'Select sentences from an article before saving.';
export const guidanceRequest = z.object(
  {
    id: z.string({ error: selectSentences }),
    revision: z.string({ error: selectSentences }),
    selected: z.array(z.number(), { error: selectSentences }),
  },
  { error: selectSentences }
);

// ---- knowledge ----

const titleAndContent = 'title and content are required';
export const knowledgeCreateRequest = z.object({
  title: required(titleAndContent),
  content: required(titleAndContent),
  source: text,
  version: text,
  subspecialty: text,
  diagnosisTags: strings,
  contentType: z.string().optional(),
  publishedAt: text,
});

export const knowledgeSearchRequest = z.object({
  query: required('query is required'),
  limit: z.number().int().positive().optional(),
  subspecialty: text,
  diagnosisTag: text,
  condition: text,
  documentId: text,
});

export const evidenceRequest = z.object({
  query: required('query is required'),
  includeRemote: flag,
  approved: flag,
  limit: count,
  sourceKey: text,
  minEvidenceLevel: text,
});

export const referencesRequest = z.object({
  seedDefaults: flag,
  force: flag,
  // Each item is checked by the route, which skips the ones that are incomplete.
  items: z.array(z.unknown()).optional(),
});

export const sourceToggleRequest = z.object({
  sourceKey: required('sourceKey is required'),
  enabled: z.boolean({ error: 'enabled boolean is required' }),
});

export const syncRequest = z.object({
  action: z.string().optional(),
  force: flag,
  sourceKey: text,
  query: text,
  approved: flag,
  maxResults: count,
  sinceDate: text,
  max_chunk_characters: count,
  max_evidence_records: count,
  retention_days: count,
  jobType: z.string().optional(),
  payload: object,
  scheduledAt: text,
});

// ---- medical codes ----

const code = z.object({
  code: required('Each code needs a code and a description.'),
});
const codesNeeded = 'Provide codes array in request body';
export const icd10Request = z.object({
  codes: z.array(
    code.extend({
      short_description: required('Each code needs a code and a description.'),
      long_description: text,
      category: text,
      chapter: text,
      is_billable: flag,
    }),
    { error: codesNeeded }
  ),
});
export const cptRequest = z.object({
  codes: z.array(
    code.extend({
      description: required('Each code needs a code and a description.'),
      long_description: text,
      category: text,
      subcategory: text,
      relative_value_units: z.number().nullish(),
    }),
    { error: codesNeeded }
  ),
});
export const drugsRequest = z.object({
  drugs: z.array(
    z.object({
      name: required('Each drug needs a name.'),
      generic_name: text,
      brand_names: strings,
      drug_class: text,
      route: text,
      dosage_forms: strings,
      typical_dosing: text,
      max_dose: text,
      contraindications: strings,
      interactions: strings,
      warnings: strings,
      orthopedic_uses: strings,
    }),
    { error: 'Provide drugs array in request body' }
  ),
});

// ---- voice and code completion ----

export const ttsRequest = z.object({
  text: z.string({ error: 'No text provided' }),
  voice: z.string().optional(),
  rate: count,
  pitch: count,
});

export const piperRequest = z.object({
  text: z.string({ error: 'No text provided' }),
  voice: z.string().optional(),
});

const promptNeeded = 'Send a JSON body with a "prompt"';
export const predictRequest = z.object(
  { prompt: required(promptNeeded), context: z.array(z.string()).optional().catch([]) },
  { error: promptNeeded }
);
