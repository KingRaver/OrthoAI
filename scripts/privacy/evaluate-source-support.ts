/**
 * R1-65 experiment. Run from the repository root with the installed offline OpenMed helper:
 * JITI_ALIAS="{\"@\":\"$PWD\"}" node_modules/.bin/jiti scripts/privacy/evaluate-source-support.ts --suite=held-out
 *
 * The reference passages, corrections and drafts below are invented independently of M29.
 * This experiment measures the entire draft as the unit sent to review.
 */
import { startDetectorClient } from '../../app/lib/lessons/detectorClient';
import type { PrivacyStackContext } from '../../app/lib/lessons/privacyStack';
import { LAYER_IDS, runAllLayers } from '../../app/lib/lessons/privacyStack';
import { buildVocabulary, loadNames, wordsOf } from '../../app/lib/lessons/wordLists';
import { sourceSupport } from '../../app/lib/lessons/sourceSupport';
import { heldOutSamples, type Sample } from './source-support-held-out';
import { citationStressSamples, cleanCorrections, initialSamples } from './source-support-initial';

const suite = process.argv[2] ?? '--suite=initial';
if (suite !== '--suite=initial' && suite !== '--suite=held-out' && suite !== '--suite=cited-facts') {
  throw new Error('Expected --suite=initial, --suite=held-out or --suite=cited-facts.');
}

const emptyMetrics = () => ({
  drafts: 0, currentPassed: 0, exactSupportPassed: 0, exactCombinedPassed: 0, phraseSupportPassed: 0, phraseCombinedPassed: 0,
  approvedExcerptCombinedPassed: 0,
  layerPasses: Object.fromEntries(LAYER_IDS.map(layer => [layer, 0])) as Record<(typeof LAYER_IDS)[number], number>,
});
const metrics = { identifiers: emptyMetrics(), rephrased: emptyMetrics(), clean: emptyMetrics(), unsupported: emptyMetrics() };
function evaluationSamples(): Sample[] {
  if (suite === '--suite=initial') return initialSamples;
  if (suite === '--suite=held-out') return heldOutSamples();

  return citationStressSamples();
}
const samples = evaluationSamples();
const names = loadNames();
const vocabulary = buildVocabulary(new Set(samples.map(sample => sample.citation)));
const detector = await startDetectorClient();
try {
  for (const { category, source, draft, citation, approvedExcerpt } of samples) {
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
    const exact = sourceSupport([citation], 'exact')(draft);
    const phrases = sourceSupport([citation], 'phrases')(draft);
    const row = metrics[category];
    row.drafts += 1;
    row.currentPassed += Number(current);
    row.exactSupportPassed += Number(exact);
    row.exactCombinedPassed += Number(current && exact);
    row.phraseSupportPassed += Number(phrases);
    row.phraseCombinedPassed += Number(current && phrases);
    const approved = approvedExcerpt === undefined ? phrases : sourceSupport([approvedExcerpt], 'phrases')(draft);
    row.approvedExcerptCombinedPassed += Number(current && approved);
    for (const layer of LAYER_IDS) row.layerPasses[layer] += Number(results[layer].ok);
  }
  const plantedIdentifiers = samples.reduce((count, sample) => count + (sample.plantedIdentifiers ?? 0), 0);
  console.log(JSON.stringify({ suite: suite.split('=')[1], plantedIdentifiers, ...metrics }, null, 2));
} finally {
  detector.close();
}
