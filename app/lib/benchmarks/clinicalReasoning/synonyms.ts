/**
 * Terminology the benchmark scorer treats as the same thing (operator, 2026-12-05: "must accept more synonyms
 * for terminology in testing"; the list will keep growing as the project moves through its stages).
 *
 * How it works: the scorer normalises the answer AND every expected term (lowercase, punctuation to spaces), then runs
 * both through `applySynonyms`. Each rule rewrites every spelling of a concept to one fixed form, so any spelling in an
 * answer matches any spelling in a term. Only the normalised text is changed; nothing is ever shown to a user.
 *
 * Rules for adding to the list:
 * - Rewrite each variant to ONE canonical form, and pick a canonical form that keeps the stems used in the case files
 *   working (for example "non-weight bearing" keeps the stem "non-weight"). For abbreviations, canonicalise to the LONG form
 *   ("orif" becomes "open reduction internal fixation"), so a term such as "internal fixation" still matches either spelling.
 * - The patterns run on normalised text (lowercase; letters, digits, space, "/" and "-" only) and must respect word
 *   edges, so "ct" never matches inside "fracture".
 * - Add only true synonyms or spelling variants of the same thing. A rule may widen what counts as a match; it may never
 *   be used to remove a term or lower a threshold. Red-flag handling is not touched here.
 * - Add a test for each new family in __tests__/clinical.benchmark.scorer.test.ts.
 */

const WB = '(?<![a-z0-9])'; // word edge before
const WA = '(?![a-z0-9])'; // word edge after

type Rule = readonly [RegExp, string];

const rule = (pattern: string, canonical: string): Rule => [new RegExp(`${WB}(?:${pattern})${WA}`, 'g'), canonical];

export const SYNONYM_RULES: ReadonlyArray<Rule> = [
  // ---- imaging and tests ----
  rule('x-?rays?|xrays?|x rays?|plain films?|plain radiographs?|radiographs?', 'radiograph'),
  rule('ct scans?|cat scans?|computed tomography(?: scans?)?|ct', 'ct scan'),
  rule('magnetic resonance imaging|mr imaging|mri scans?', 'mri'),
  rule('ultrasonography|sonography|ultrasound scans?', 'ultrasound'),
  rule('dxa|dexa scans?|bone density scans?|bone mineral density (?:scan|test)', 'dexa'),
  rule('electromyography|emg', 'emg'),
  rule('electrocardiograms?|ekg|ecg', 'ecg'),
  rule('erythrocyte sedimentation rate|esr', 'esr'),
  rule('c-reactive protein|crp', 'crp'),
  rule('complete blood count|cbc', 'cbc'),
  rule('glycated hemoglobin|glycated haemoglobin|haemoglobin a1c|hemoglobin a1c|hba1c|a1c', 'hba1c'),

  // ---- treatment and rehabilitation ----
  rule('physiotherapists?|physical therapists?', 'physical therapist'),
  rule('physiotherapy|physical therapy|physio', 'physical therapy'),
  rule('non[- ]?steroidal anti[- ]?inflammator(?:y|ies)(?: drugs?)?|nsaids?', 'nsaids'),
  rule('platelet[- ]rich plasma|prp', 'prp'),
  rule('extracorporeal shock ?wave therapy|shock ?wave therapy|eswt', 'extracorporeal shockwave therapy'),
  rule('non[- ]?weight[- ]?bearing|nwb', 'non-weight bearing'),
  rule('weight[- ]?bearing', 'weight bearing'),
  rule('rom', 'range of motion'),
  rule('return to play|return to sport', 'return to sport'),
  rule('open reduction (?:and |with )?internal fixation|orif', 'open reduction internal fixation'),
  rule('deep vein thrombosis|dvt', 'deep vein thrombosis'),
  rule('venous thromboembolism|vte', 'venous thromboembolism'),

  // ---- anatomy abbreviations ----
  rule('anterior cruciate ligament|acl', 'anterior cruciate ligament'),
  rule('posterior cruciate ligament|pcl', 'posterior cruciate ligament'),
  rule('medial collateral ligament|mcl', 'medial collateral ligament'),
  rule('lateral collateral ligament|lcl', 'lateral collateral ligament'),
  rule('ulnar collateral ligament|ucl', 'ulnar collateral ligament'),
  rule('medial patellofemoral ligament|mpfl', 'medial patellofemoral ligament'),
  rule('carpometacarpal|cmc', 'carpometacarpal'),
  rule('metacarpophalangeal|mcp', 'metacarpophalangeal'),
  rule('proximal interphalangeal|pip', 'proximal interphalangeal'),
  rule('distal interphalangeal|dip', 'distal interphalangeal'),

  // ---- British / American spelling (applied to both sides, so only agreement matters) ----
  [/haem/g, 'hem'],
  [/oedema/g, 'edema'],
  [/anaesth/g, 'anesth'],
  [/orthopaed/g, 'orthoped'],
  [/paediatric/g, 'pediatric'],
  [/ischaem/g, 'ischem'],
  [/tumour/g, 'tumor'],
  [/centre/g, 'center'],
  [/metre/g, 'meter'],
  [/litre/g, 'liter'],
  [/foetal/g, 'fetal'],
  [/fibre/g, 'fiber'],
  [/colour/g, 'color'],
  [/behaviour/g, 'behavior'],
  [/programme/g, 'program'],
  [/aesth/g, 'esth'],

  // ---- hyphenation variants ----
  [/non-operative/g, 'nonoperative'],
  [/non-union/g, 'nonunion'],
  [/(?<![a-z0-9])re-(tear|rupture|fracture|dislocation|injury)/g, 're$1'],
  [/(?<![a-z0-9])(pre|post|peri|intra)-(operative|operatively)/g, '$1$2'],
  [/isation/g, 'ization'],
  [/(?<=[a-z])is(?=e(?:d|s)?(?![a-z0-9]))/g, 'iz'],
  [/(?<=[a-z])is(?=ing(?![a-z0-9]))/g, 'iz'],
];

/** Rewrites every listed spelling or abbreviation in already-normalised text to its canonical form. */
export function applySynonyms(normalised: string): string {
  let out = normalised;
  for (const [pattern, canonical] of SYNONYM_RULES) out = out.replace(pattern, canonical);
  return out;
}
