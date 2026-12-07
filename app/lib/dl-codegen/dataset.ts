// app/lib/dl-codegen/dataset.ts
// R1-34: real training data for the code-completion model, built from this project's own source files.
// Each example is "the code before a point" and the next token. Files are split into a training set and a
// held-out set by file name, so the held-out examples come from files the model never trained on.
import { createHash } from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import type { CodeDataset } from './types';

/** Index of the answer for every token outside the vocabulary. */
export const OTHER_TOKEN = '<other>';
export const VOCAB_SIZE = 100; // 99 tokens + OTHER_TOKEN; matches the network's output size

const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.py', '.mjs']);
const SKIPPED_DIRS = new Set(['node_modules', '.next', '.git', '.data', '__pycache__', 'legacy']);
const TOKEN_PATTERN = /\w+|[^\s\w]/gu; // "u": an emoji stays one token instead of two broken halves

/** About one file in five, chosen by file name, is held out. */
function isHeldOutFile(relativePath: string): boolean {
  const digest = createHash('sha256').update(relativePath).digest();
  return digest[0] % 5 === 0;
}

function hashNumber(text: string): number {
  return createHash('sha256').update(text).digest().readUInt32BE(0);
}

export function tokenize(text: string): string[] {
  return text.match(TOKEN_PATTERN) ?? [];
}

/**
 * Examples from one file's text. For each line of at least two tokens, the input is the previous line plus the
 * first k tokens of this line, and the answer is token k+1 (k is fixed by a hash of the file name and line number).
 */
export function examplesFromSource(relativePath: string, source: string): CodeDataset {
  const lines = source.split('\n');
  const inputs: string[] = [];
  const targets: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const tokens = tokenize(lines[i]);
    if (tokens.length < 2) continue;
    const k = 1 + (hashNumber(`${relativePath}:${i}`) % Math.min(tokens.length - 1, 4));
    const previous = i > 0 ? lines[i - 1].trim() : '';
    inputs.push(`${previous}\n${tokens.slice(0, k).join(' ')}`);
    targets.push(tokens[k]);
  }
  return { inputs, targets };
}

async function listSourceFiles(root: string, dir: string, found: string[]): Promise<void> {
  const entries = await fs.readdir(path.join(root, dir), { withFileTypes: true });
  for (const entry of entries) {
    const relative = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRS.has(entry.name)) await listSourceFiles(root, relative, found);
    } else if (SOURCE_EXTENSIONS.has(path.extname(entry.name))) {
      found.push(relative);
    }
  }
}

export interface SourceDatasetOptions {
  root?: string;
  directories?: string[];
  /** Most training examples kept, chosen by a fixed hash so a run can be repeated. */
  maxTrainExamples?: number;
  /** Most held-out examples kept, chosen the same way. */
  maxTestExamples?: number;
}

/** Keep at most `max` examples, picked by hash so the same files give the same sample. */
function sample(set: CodeDataset, max: number): CodeDataset {
  if (set.inputs.length <= max) return set;
  const order = set.inputs
    .map((input, i) => ({ i, rank: hashNumber(`${i}:${input}`) }))
    .sort((a, b) => a.rank - b.rank)
    .slice(0, max)
    .map((entry) => entry.i)
    .sort((a, b) => a - b);
  return { inputs: order.map((i) => set.inputs[i]), targets: order.map((i) => set.targets[i]) };
}

export async function buildSourceDataset(
  options: SourceDatasetOptions = {}
): Promise<{ train: CodeDataset; test: CodeDataset }> {
  const root = options.root ?? process.cwd();
  const directories = options.directories ?? ['app', 'components', 'scripts', '__tests__'];
  const maxTrain = options.maxTrainExamples ?? 12000;
  const maxTest = options.maxTestExamples ?? 3000;

  const files: string[] = [];
  for (const directory of directories) {
    try {
      await listSourceFiles(root, directory, files);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  files.sort();

  const train: CodeDataset = { inputs: [], targets: [] };
  const test: CodeDataset = { inputs: [], targets: [] };
  for (const file of files) {
    const examples = examplesFromSource(file, await fs.readFile(path.join(root, file), 'utf-8'));
    const into = isHeldOutFile(file) ? test : train;
    into.inputs.push(...examples.inputs);
    into.targets.push(...examples.targets);
  }
  return { train: sample(train, maxTrain), test: sample(test, maxTest) };
}

/** The 99 most common answers in the training set, then OTHER_TOKEN. Ties go to the token that sorts first. */
export function buildVocabulary(trainTargets: string[]): string[] {
  const counts = new Map<string, number>();
  for (const target of trainTargets) counts.set(target, (counts.get(target) ?? 0) + 1);
  const common = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .slice(0, VOCAB_SIZE - 1)
    .map(([token]) => token);
  return [...common, OTHER_TOKEN];
}

export function encodeTargets(targets: string[], vocab: string[]): number[] {
  const index = new Map(vocab.map((token, i) => [token, i]));
  const other = vocab.length - 1;
  return targets.map((target) => index.get(target) ?? other);
}

/** Accuracy on the held-out set of always giving the most common training answer. */
export function majorityBaseline(trainIndices: number[], testIndices: number[]): number {
  if (trainIndices.length === 0 || testIndices.length === 0) return 0;
  const counts = new Map<number, number>();
  for (const i of trainIndices) counts.set(i, (counts.get(i) ?? 0) + 1);
  let best = -1;
  let bestCount = -1;
  for (const [i, count] of counts) {
    if (count > bestCount || (count === bestCount && i < best)) {
      best = i;
      bestCount = count;
    }
  }
  return testIndices.filter((i) => i === best).length / testIndices.length;
}
