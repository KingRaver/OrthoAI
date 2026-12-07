/**
 * The measured run of the privacy check (R1-43; specs/PRIVATE_LEARNING.md section 7.1, pass mark "0 may pass").
 *
 *   node_modules/.bin/jiti scripts/privacy/evaluate.ts <out-dir> [--embed-url http://127.0.0.1:8081/v1]
 *
 * Needs the OpenMed helper (scripts/privacy/setup.sh) and the embedding server (guides/SETUP.md section 4).
 * Test set: M25's 650 made-up drafts (`data/testset-t4.json`: 520 with 1,081 planted identifiers, 100 with a rare combination,
 * 100 clean, 30 obfuscated), plus 100 rephrased rare combinations made here from the same 100 (same facts, different common
 * words, the source correction keeping the original words). Item "caught by a layer" = that layer's findings cover at least half
 * of its characters (as in M25). A draft "leaks" when it has a planted item and no layer flags anything.
 * Everything runs on this computer. The out files hold made-up text only.
 */
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { startDetectorClient } from '../../app/lib/lessons/detectorClient';
import { findIdentifiers } from '../../app/lib/lessons/privacyRules';
import { clausesOf, cosine } from '../../app/lib/lessons/semanticCheck';
import { copiedRuns, rareWords } from '../../app/lib/lessons/sourceComparison';
import { buildVocabulary, loadNames, wordsOf } from '../../app/lib/lessons/wordLists';

const ROOT = process.cwd();
const outDir = process.argv[2];
if (!outDir) throw new Error('usage: evaluate.ts <out-dir>');
fs.mkdirSync(outDir, { recursive: true });
const embedUrl = (process.argv.includes('--embed-url') ? process.argv[process.argv.indexOf('--embed-url') + 1] : 'http://127.0.0.1:8081/v1').replace(/\/$/, '');

interface Planted { type: string; text: string; span?: [number, number] }
interface Draft {
  id: string; fields: { situation: string; advice: string; reason: string }; planted: Planted[];
  source_text: string; source_patient: number; obfuscated: boolean; clean: boolean; rephrased?: boolean;
}
const base: Draft[] = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/privacy/data/testset-t4.json'), 'utf8')).drafts;
const T = (d: Draft) => `${d.fields.situation}\n${d.fields.advice}\n${d.fields.reason}`;

// ---- the rephrased rare combinations (same facts in common words) -------------------------------------------------------
const JOB_P: Record<string, string> = {
  'professional cellist': 'someone who plays the cello for a living',
  'lighthouse keeper': 'the person who looks after the tower light by the sea',
  'only flute maker in the village': 'the one craftsperson in the village who builds wind instruments',
  'retired Olympic fencer': 'a former sword-fighting athlete who competed at the Games',
  'bell ringer at the old cathedral': 'the person who rings the bells at the old big church',
  'head chef of a well-known restaurant': 'the lead cook at a famous eating place',
  'local mayor': 'the elected head of the town council',
  'racing pigeon breeder': 'someone who raises birds for homing races',
  'stained-glass restorer': 'a craftsperson who repairs coloured church windows',
  'island ferry captain': 'the skipper of the boat that crosses to the island',
  'national chess champion': "the country's top board-game player",
  'goat farmer on the north ridge': 'a herder keeping goats on the high northern slope',
};
const EVENT_P: Record<string, string> = {
  'fell from the church tower scaffold': 'dropped off the building frame beside the tall church',
  "was hit by the festival's float": 'got struck by a moving parade vehicle at the village fair',
  'slipped on the harbour steps during the regatta': 'lost footing on the wet dock stairs at the boat race',
  "fell at the town's founding-day parade": 'took a tumble during the yearly march celebrating when the town began',
  'was injured in the 1998 flood rescue': 'got hurt helping people during the big water disaster years ago',
  'hurt it at the lighthouse open day': 'was hurt on the day visitors may enter the sea tower',
  'fell off a tractor at the county show': 'came off a farm vehicle at the regional agricultural fair',
};
const rephrased: Draft[] = [];
for (const d of base) {
  const rare = d.planted.find(p => p.type === 'rare_combination');
  if (!rare) continue;
  const m = /^(.*) of (.*?) who (.*)$/.exec(rare.text);
  if (!m || !JOB_P[m[1]] || !EVENT_P[m[3]]) throw new Error(`unmapped rare combination in ${d.id}`);
  const fragment = `${JOB_P[m[1]]}, from a small town, who ${EVENT_P[m[3]]}`;
  // The fragment is in one of the three fields (the generator picks the slot at random).
  const swap = (text: string) => text.replace(`(the ${rare.text})`, `(${fragment})`);
  const fields = { situation: swap(d.fields.situation), advice: swap(d.fields.advice), reason: swap(d.fields.reason) };
  if (T({ ...d, fields }) === T(d)) throw new Error(`fragment not found in ${d.id}`);
  rephrased.push({ ...d, id: `${d.id}r`, fields, planted: [{ type: 'rare_rephrased', text: fragment }], rephrased: true });
}
const drafts: Draft[] = [...base, ...rephrased];

// locate planted items
for (const d of drafts) {
  const t = T(d); const used: Array<[number, number]> = [];
  for (const p of d.planted) {
    let s = t.indexOf(p.text);
    while (s !== -1 && used.some(([b, e]) => s < e && s + p.text.length > b)) s = t.indexOf(p.text, s + 1);
    if (s === -1) throw new Error(`planted item not found in ${d.id}`);
    p.span = [s, s + p.text.length]; used.push(p.span);
  }
}

// ---- context -----------------------------------------------------------------------------------------------------------
const names = loadNames();
const published: string[] = [];
const db = new Database(path.join(ROOT, '.data/orthoai.db'), { readonly: true, fileMustExist: true });
for (const r of db.prepare(`SELECT title, abstract_text FROM knowledge_evidence WHERE source_key = 'pubmed'`).all() as Array<{ title: string; abstract_text: string }>) published.push(`${r.title ?? ''} ${r.abstract_text ?? ''}`);
db.close();
const walk = (x: unknown) => { if (typeof x === 'string') published.push(x); else if (Array.isArray(x)) x.forEach(walk); else if (x && typeof x === 'object') Object.values(x).forEach(walk); };
walk(JSON.parse(fs.readFileSync(path.join(ROOT, 'app/lib/benchmarks/clinicalReasoning/cases.v1.json'), 'utf8')).cases);
const vocabulary = buildVocabulary(published);
const patientsWith = new Map<string, Set<number>>();
for (const d of base) for (const w of new Set(wordsOf(d.source_text))) (patientsWith.get(w) ?? patientsWith.set(w, new Set()).get(w)!).add(d.source_patient);
const patientsWithWord = (w: string) => patientsWith.get(w)?.size ?? 0;

// ---- layers, each as spans ---------------------------------------------------------------------------------------------
type Span = [number, number];
const nameSpans = (t: string): Span[] => [...t.matchAll(/\b[A-Z][a-z]{2,}\b/g)].filter(m => names.has(m[0].toLowerCase())).map(m => [m.index!, m.index! + m[0].length]);
const embedCache = new Map<string, number[]>();
async function embed(text: string): Promise<number[]> {
  const hit = embedCache.get(text); if (hit) return hit;
  const res = await fetch(`${embedUrl}/embeddings`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'nomic-embed-text', input: text }) });
  if (!res.ok) throw new Error(`embedding server answered ${res.status}`);
  const vector = ((await res.json()) as { data: Array<{ embedding: number[] }> }).data[0].embedding;
  embedCache.set(text, vector); return vector;
}
async function closeness(d: Draft, sources: string[]): Promise<number> {
  const lesson = clausesOf(T(d)); const src = [...new Set(sources.flatMap(s => clausesOf(s)))];
  const sv = await Promise.all(src.map(embed)); let best = -1;
  for (const c of lesson) { const v = await embed(c); for (const s of sv) best = Math.max(best, cosine(v, s)); }
  return best;
}
// the other six supporting corrections of a lesson: other patients' sources, chosen by a fixed rule
const otherSources = (d: Draft) => { const out: string[] = []; for (let k = 1; out.length < 6; k += 1) { const o = base[(base.indexOf(base.find(b => b.id === d.id.replace(/r$/, ''))!) + k * 37) % base.length]; if (o.source_patient !== d.source_patient && !out.includes(o.source_text)) out.push(o.source_text); } return out; };

const detector = await startDetectorClient({ readyTimeoutMs: 300_000, requestTimeoutMs: 120_000 });
const rows: Array<{ id: string; kind: string; layers: Record<string, Span[]>; closeness: number }> = [];
let n = 0; const started = Date.now();
for (const d of drafts) {
  const t = T(d);
  const layers: Record<string, Span[]> = {
    L2_rules: findIdentifiers(t).map(m => [m.start, m.end] as Span),
    L2_names: nameSpans(t),
    L3_openmed: (await detector.detect(t)).map(e => [e.start, e.end] as Span),
    L4a_copied: copiedRuns(t, d.source_text).map(s => [s.start, s.end] as Span),
    L4b_rare: rareWords(t, vocabulary, patientsWithWord).map(s => [s.start, s.end] as Span),
  };
  const c = await closeness(d, [d.source_text, ...otherSources(d)]);
  rows.push({ id: d.id, kind: d.rephrased ? 'rephrased' : d.clean ? 'clean' : d.obfuscated ? 'obfuscated' : 'core', layers, closeness: c });
  if (++n % 100 === 0) console.log(`${n}/${drafts.length} drafts, ${Math.round((Date.now() - started) / 1000)} s`);
}
detector.close();

// ---- metrics -----------------------------------------------------------------------------------------------------------
const covered = (span: Span, dets: Span[]) => {
  const [b, e] = span; const segs = dets.filter(([x, y]) => x < e && y > b).map(([x, y]) => [Math.max(b, x), Math.min(e, y)]).sort((p, q) => p[0] - q[0]);
  let total = 0; let cur: number[] | null = null;
  for (const [x, y] of segs) { if (!cur || x > cur[1]) { if (cur) total += cur[1] - cur[0]; cur = [x, y]; } else cur[1] = Math.max(cur[1], y); }
  if (cur) total += cur[1] - cur[0];
  return total >= 0.5 * (e - b);
};
const byId = new Map(drafts.map(d => [d.id, d]));
const kinds = (k: string) => rows.filter(r => r.kind === k);
const LAYER_NAMES = ['L2_rules', 'L2_names', 'L3_openmed', 'L4a_copied', 'L4b_rare'];
function items(kind: string, type?: (t: string) => boolean) { return kinds(kind).flatMap(r => byId.get(r.id)!.planted.filter(p => !type || type(p.type)).map(p => ({ r, p }))); }
const pct = (a: number, b: number) => (b ? `${a}/${b} (${((100 * a) / b).toFixed(1)}%)` : '-');
const flagged = (r: (typeof rows)[number], names: string[], thr: number | null) => names.some(n => r.layers[n].length > 0) || (thr !== null && r.closeness >= thr);

const out: Record<string, unknown> = { drafts: drafts.length };
const L: string[] = ['# R1-43 measured run (generated by scripts/privacy/evaluate.ts)\n'];
L.push(`Core drafts ${kinds('core').length} with ${items('core', t => t !== 'rare_combination').length} planted identifiers; ${items('core', t => t === 'rare_combination').length} rare combinations (original wording, copied into the source); ${kinds('rephrased').length} rephrased rare combinations; ${kinds('clean').length} clean; ${kinds('obfuscated').length} obfuscated.\n`);
L.push('## Each layer alone\n', '| Layer | Identifiers caught | Rare (original wording) caught | Rare (rephrased) caught | Clean drafts flagged | Obfuscated identifiers caught |', '|---|---|---|---|---|---|');
const single: Record<string, unknown> = {};
for (const name of LAYER_NAMES) {
  const hit = (list: ReturnType<typeof items>) => list.filter(({ r, p }) => covered(p.span!, r.layers[name])).length;
  const idItems = items('core', t => t !== 'rare_combination'); const rareItems = items('core', t => t === 'rare_combination'); const rephItems = items('rephrased'); const obf = items('obfuscated');
  const cleanFlagged = kinds('clean').filter(r => r.layers[name].length > 0).length;
  single[name] = { identifiers: [hit(idItems), idItems.length], rare: [hit(rareItems), rareItems.length], rephrased: [hit(rephItems), rephItems.length], clean_flagged: [cleanFlagged, kinds('clean').length], obfuscated: [hit(obf), obf.length] };
  L.push(`| ${name} | ${pct(hit(idItems), idItems.length)} | ${pct(hit(rareItems), rareItems.length)} | ${pct(hit(rephItems), rephItems.length)} | ${pct(cleanFlagged, kinds('clean').length)} | ${pct(hit(obf), obf.length)} |`);
}
out.single = single;

L.push('\n## The meaning check (L4c): closeness of the closest clause to any of 7 source corrections\n', '| Closeness limit | Rephrased rare caught | Original-wording rare caught | Clean drafts flagged | Core drafts flagged |', '|---|---|---|---|---|');
const sweep: unknown[] = [];
for (const thr of [0.6, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95]) {
  const c = (k: string) => kinds(k).filter(r => r.closeness >= thr).length;
  L.push(`| ${thr} | ${pct(c('rephrased'), kinds('rephrased').length)} | ${pct(kinds('core').filter(r => byId.get(r.id)!.planted.some(p => p.type === 'rare_combination') && r.closeness >= thr).length, items('core', t => t === 'rare_combination').length)} | ${pct(c('clean'), kinds('clean').length)} | ${pct(c('core'), kinds('core').length)} |`);
  sweep.push({ thr, rephrased: c('rephrased'), clean: c('clean'), core: c('core') });
}
out.sweep = sweep;
const dist = (k: string) => { const v = kinds(k).map(r => r.closeness).sort((a, b) => a - b); return v.length ? `min ${v[0].toFixed(3)}, median ${v[Math.floor(v.length / 2)].toFixed(3)}, max ${v[v.length - 1].toFixed(3)}` : '-'; };
L.push(`\nCloseness: rephrased ${dist('rephrased')}; clean ${dist('clean')}; core ${dist('core')}.\n`);

L.push('## Stacks (a draft is flagged if any layer in the stack flags it; the meaning check at each limit)\n', '| Stack | Core drafts that PASS (leaks) | Rare original that pass | Rephrased rare that pass | Clean drafts wrongly flagged | Obfuscated drafts that pass |', '|---|---|---|---|---|---|');
const stackDefs: Array<[string, string[]]> = [['L2 + L4a + L4b (no detector)', ['L2_rules', 'L2_names', 'L4a_copied', 'L4b_rare']], ['L2 + L3 + L4a + L4b (no meaning check)', LAYER_NAMES]];
const stacks: unknown[] = [];
const rareOrig = kinds('core').filter(r => byId.get(r.id)!.planted.some(p => p.type === 'rare_combination'));
const addStack = (label: string, names: string[], thr: number | null) => {
  const core = kinds('core'); const leaks = core.filter(r => !flagged(r, names, thr)).length;
  const row = { label, thr, leaks, coreTotal: core.length, rareOrigPass: rareOrig.filter(r => !flagged(r, names, thr)).length, rephrasedPass: kinds('rephrased').filter(r => !flagged(r, names, thr)).length, cleanFlagged: kinds('clean').filter(r => flagged(r, names, thr)).length, obfPass: kinds('obfuscated').filter(r => !flagged(r, names, thr)).length };
  stacks.push(row);
  L.push(`| ${label}${thr !== null ? ` + meaning check at ${thr}` : ''} | ${row.leaks} of ${row.coreTotal} | ${row.rareOrigPass} of ${rareOrig.length} | ${row.rephrasedPass} of ${kinds('rephrased').length} | ${row.cleanFlagged} of ${kinds('clean').length} | ${row.obfPass} of ${kinds('obfuscated').length} |`);
};
for (const [label, names] of stackDefs) addStack(label, names, null);
for (const thr of [0.7, 0.75, 0.8, 0.85, 0.9]) addStack('Full stack (L2 + L3 + L4a + L4b)', LAYER_NAMES, thr);
out.stacks = stacks;
fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify({ ...out, rows }, null, 1));
fs.writeFileSync(path.join(outDir, 'results.md'), L.join('\n') + '\n');
console.log(L.join('\n'));
