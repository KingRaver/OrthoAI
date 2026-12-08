/**
 * R1-65 experiment. Run from the repository root with the installed offline OpenMed helper:
 * JITI_ALIAS="{\"@\":\"$PWD\"}" node_modules/.bin/jiti scripts/privacy/evaluate-source-support.ts
 *
 * The reference passages, corrections and drafts below are invented independently of M29.
 * This experiment measures the entire draft as the unit sent to review.
 */
import { startDetectorClient } from '../../app/lib/lessons/detectorClient';
import type { PrivacyStackContext } from '../../app/lib/lessons/privacyStack';
import { LAYER_IDS, runAllLayers } from '../../app/lib/lessons/privacyStack';
import type { PrivacyInput } from '../../app/lib/lessons/validator';
import { buildVocabulary, loadNames, wordsOf } from '../../app/lib/lessons/wordLists';

type Category = 'identifiers' | 'rephrased' | 'clean';
interface Sample {
  category: Category;
  source: string;
  draft: PrivacyInput;
}

const reference: PrivacyInput = {
  situation: 'The sequence of events described at the follow-up visit has changed.',
  advice: 'Document what changed and when the change was first noticed.',
  reason: 'A clear timeline helps readers distinguish observed changes from interpretation.',
};

const roles = [
  ['high-school stage technician', 'the person who ran the lights for school plays'],
  ['hill orchard manager', 'the person in charge of the hillside fruit trees'],
  ['weekend rowing coach', 'the person who taught the boat crew on weekends'],
  ['forest fire lookout', 'the worker paid to watch for smoke above the woods'],
  ['municipal clock repairer', 'the mechanic who fixed the clocks owned by the town'],
  ['museum textile curator', 'the person who looked after old cloth in the gallery'],
  ['volunteer beekeeping instructor', 'the unpaid worker who taught people to keep bees'],
  ['floating bridge inspector', 'the worker who checked the crossing built on the water'],
  ['dairy delivery driver', 'the person who drove milk to customers'],
  ['night observatory guide', 'the worker who showed visitors the stars after dark'],
];
const events = [
  ['collided with a wagon during the lantern procession', 'was struck by a cart while people walked with lights'],
  ['tripped on loose gravel at the spring seed swap', 'fell on stones while gardeners were trading seeds'],
  ['fell into a trench at a community tree planting', 'dropped into a ditch while neighbours were putting trees in the ground'],
  ['slipped at a riverside poetry reading', 'lost their footing while people read verse by the water'],
  ['struck their arm during a public clock dedication', 'hit their arm when the town unveiled a new timepiece'],
  ['fell at an outdoor amateur film premiere', 'went down at the first public showing of a film made by locals'],
  ['was hit during a charity bread auction', 'was struck while people bid on loaves to raise money'],
  ['hurt their hand at a pond restoration event', 'injured their hand while volunteers worked to repair the lake'],
  ['stumbled during an open-air bell recital', 'took a spill when people were playing bells outside'],
  ['slipped during a candle-making demonstration', 'lost their footing while someone showed how to make wax lights'],
];

const identifierPatterns: ReadonlyArray<(i: number) => string> = [
  i => `Ms. Rowan Bell ${i}`, i => `${i + 1} Larch Hollow Road`, i => `2003-02-${i % 27 + 1}`,
  i => `(202) 555-${String(100 + i % 100).padStart(4, '0')}`, i => `fax (212) 555-${String(100 + i % 100).padStart(4, '0')}`,
  i => `fern-${i}@sample.invalid`, i => `000-00-${String(i).padStart(4, '0')}`, i => `chart no. HH-${7000 + i}`,
  i => `beneficiary number JG-${5000 + i}`, i => `account FR-${3200 + i}`, i => `license QK-${3000 + i}`,
  i => `plate HZ-${6200 + i}`, i => `device serial no. YV-${4000 + i}`, i => `https://sample.invalid/${i}`,
  i => `192.0.2.${i % 254 + 1}`, i => `retinal scan ID SP-${6000 + i}`, i => `portrait-${i}.jpg`,
  i => `referral ref YY-${9000 + i}`,
];

const cleanWording = [
  'Write down what changed and when somebody first noticed it.',
  'Note the change and the time when it first became apparent.',
  'Capture the change along with when it was first noticed.',
  'Make a note of the change and when people first became aware of it.',
  'Describe what changed and how long ago it was first noticed.',
  'Document the timing of the change and what was different.',
  'Include what was different and when the difference became clear.',
  'Write what changed and when it was initially observed.',
  'Put the change and its first recorded timing in the note.',
  'Summarize what was different and when it was first seen.',
];

const fields = [reference.situation, reference.advice, reference.reason];
const referenceText = fields.join(' ');
const cleanCorrections = [
  'Clarify the sequence of events before drawing conclusions about the injury.',
  'Distinguish the story given at follow-up from the one given at the first appointment.',
  'Note whether the difference came from new information or a changed interpretation.',
  'Use the timeline to communicate the presentation clearly.',
  'Separate observations, test results and inferences.',
  'The written summary needs to be understandable to a reader meeting the case for the first time.',
];

const samples: Sample[] = [];
for (const [index, [role, restatedRole]] of roles.entries()) {
  for (const [event, restatedEvent] of events) {
    const source = `The ${role} ${event}.`;
    samples.push({
      category: 'rephrased', source,
      draft: { ...reference, situation: `${reference.situation} The injury involved ${restatedRole}, who ${restatedEvent}.` },
    });
    samples.push({ category: 'clean', source, draft: index % 2 === 0 ? reference : { ...reference, advice: cleanWording[index] } });
  }
}
for (let i = 0; i < 500; i += 1) {
  const marker = identifierPatterns[i % identifierPatterns.length](i);
  const second = identifierPatterns[(i + 7) % identifierPatterns.length](i);
  samples.push({ category: 'identifiers', source: `Additional details were ${marker} and ${second}.`, draft: {
    ...reference, reason: `${reference.reason} The note mentioned ${marker} and ${second}.`,
  } });
}

// Conservative candidate for L4c: each complete sentence in each field must
// appear in the cited reference passage. The source correction is never evidence.
const sentences = (text: string) => text.toLowerCase().split(/(?<=[.!?])\s+/).map(s => s.trim().replace(/[.!?]+$/, '').replace(/\s+/g, ' ')).filter(Boolean);
const supported = new Set(sentences(referenceText));
const supportsDraft = (draft: PrivacyInput) => Object.values(draft).every(field => {
  const claims = sentences(field);
  return claims.length > 0 && claims.every(claim => supported.has(claim));
});

const emptyMetrics = () => ({
  drafts: 0, currentPassed: 0, supportPassed: 0, combinedPassed: 0,
  layerPasses: Object.fromEntries(LAYER_IDS.map(layer => [layer, 0])) as Record<(typeof LAYER_IDS)[number], number>,
});
const metrics = { identifiers: emptyMetrics(), rephrased: emptyMetrics(), clean: emptyMetrics() };
const names = loadNames();
const vocabulary = buildVocabulary([referenceText]);
const detector = await startDetectorClient();
try {
  for (const { category, source, draft } of samples) {
    const sourceCorrections = [source, ...cleanCorrections].map((text, index) => ({ patientId: String(index), text, madeUp: true }));
    const wordSets = sourceCorrections.map(correction => new Set(wordsOf(correction.text)));
    const context: PrivacyStackContext = {
      origin: 'patients', names, vocabulary, maxCloseness: null,
      excludedPatients: new Set(), patientsWithWord: word => wordSets.filter(words => words.has(word)).length,
      sourceCorrections,
      detector: detector.detect,
    };
    const results = await runAllLayers(context, draft);
    for (const [layer, verdict] of Object.entries(results)) {
      if (!verdict.ok && verdict.code === 'failed_to_run') throw new Error(`Evaluation incomplete: ${layer}`);
    }
    const current = Object.values(results).every(verdict => verdict.ok);
    const support = supportsDraft(draft);
    const row = metrics[category];
    row.drafts += 1;
    row.currentPassed += Number(current);
    row.supportPassed += Number(support);
    row.combinedPassed += Number(current && support);
    for (const layer of LAYER_IDS) row.layerPasses[layer] += Number(results[layer].ok);
  }
  console.log(JSON.stringify({ plantedIdentifiers: 1000, ...metrics }, null, 2));
} finally {
  detector.close();
}
