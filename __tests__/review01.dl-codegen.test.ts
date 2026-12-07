// R1-34: dl-codegen trains on real answers, is scored on files it never saw, and sits behind ENABLE_DL_CODEGEN.
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { NextRequest } from 'next/server';
import { isDlCodegenEnabled } from '@/app/lib/dl-codegen/config';
import {
  OTHER_TOKEN,
  VOCAB_SIZE,
  buildSourceDataset,
  buildVocabulary,
  encodeTargets,
  examplesFromSource,
  majorityBaseline,
  tokenize,
} from '@/app/lib/dl-codegen/dataset';
import { trainModel } from '@/app/lib/dl-codegen/train';
import type { DLConfig } from '@/app/lib/dl-codegen/types';

const trainMock = vi.fn();
const predictMock = vi.fn();
vi.mock('@/app/lib/dl-codegen', () => ({
  default: { getInstance: () => ({ train: trainMock, predict: predictMock }) },
}));

import { POST as trainRoute } from '@/app/api/dl-codegen/train/route';
import { POST as predictRoute } from '@/app/api/dl-codegen/predict/route';

const config: DLConfig = { hiddenLayers: [8], dropout: 0.1, lr: 0.01, epochs: 1, batchSize: 4, embeddingDim: 384 };

function predictRequest(body: string): NextRequest {
  return new NextRequest('http://localhost/api/dl-codegen/predict', { method: 'POST', body });
}

afterEach(() => {
  delete process.env.ENABLE_DL_CODEGEN;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  trainMock.mockReset();
  predictMock.mockReset();
});

describe('ENABLE_DL_CODEGEN', () => {
  it('is off unless set to true', () => {
    expect(isDlCodegenEnabled()).toBe(false);
    for (const value of ['', 'false', '0', 'yes', 'on']) {
      process.env.ENABLE_DL_CODEGEN = value;
      expect(isDlCodegenEnabled()).toBe(false);
    }
    process.env.ENABLE_DL_CODEGEN = 'true';
    expect(isDlCodegenEnabled()).toBe(true);
    process.env.ENABLE_DL_CODEGEN = ' TRUE ';
    expect(isDlCodegenEnabled()).toBe(true);
  });

  it('keeps both routes at 410 while off, without touching the module', async () => {
    const train = await trainRoute(new Request('http://localhost/api/dl-codegen/train', { method: 'POST' }));
    const predict = await predictRoute(predictRequest(JSON.stringify({ prompt: 'import' })));
    expect(train.status).toBe(410);
    expect(predict.status).toBe(410);
    expect(trainMock).not.toHaveBeenCalled();
    expect(predictMock).not.toHaveBeenCalled();
  });

  it('runs training and prediction while on', async () => {
    process.env.ENABLE_DL_CODEGEN = 'true';
    trainMock.mockResolvedValue({ testAccuracy: 0.4, baselineAccuracy: 0.27, beatsBaseline: true });
    predictMock.mockResolvedValue({ completion: 'await', confidence: 0.9, features: new Float32Array(544) });

    const train = await trainRoute(new Request('http://localhost/api/dl-codegen/train', { method: 'POST' }));
    expect(train.status).toBe(200);
    expect((await train.json()).beatsBaseline).toBe(true);

    const predict = await predictRoute(predictRequest(JSON.stringify({ prompt: 'const x =', context: ['a'] })));
    expect(predict.status).toBe(200);
    expect(await predict.json()).toEqual({ completion: 'await', confidence: 0.9 });
    expect(predictMock).toHaveBeenCalledWith('const x =', ['a']);
  });

  it('turns back off when the setting is removed', async () => {
    process.env.ENABLE_DL_CODEGEN = 'true';
    trainMock.mockResolvedValue({});
    expect((await trainRoute(new Request('http://localhost/api/dl-codegen/train', { method: 'POST' }))).status).toBe(200);
    delete process.env.ENABLE_DL_CODEGEN;
    expect((await trainRoute(new Request('http://localhost/api/dl-codegen/train', { method: 'POST' }))).status).toBe(410);
  });

  it('rejects a prediction request with no prompt, and reports a module failure as 502', async () => {
    process.env.ENABLE_DL_CODEGEN = 'true';
    expect((await predictRoute(predictRequest('not json'))).status).toBe(400);
    expect((await predictRoute(predictRequest(JSON.stringify({ prompt: '  ' })))).status).toBe(400);

    predictMock.mockRejectedValue(new Error('Prediction failed: 404 NOT FOUND'));
    const failed = await predictRoute(predictRequest(JSON.stringify({ prompt: 'import' })));
    expect(failed.status).toBe(502);
    trainMock.mockRejectedValue(new Error('Embedding failed'));
    expect((await trainRoute(new Request('http://localhost/api/dl-codegen/train', { method: 'POST' }))).status).toBe(502);
  });
});

describe('dataset', () => {
  it('keeps an emoji whole, so the embedding server never gets half a character', () => {
    const tokens = tokenize('x = "🧠"');
    expect(tokens).toContain('🧠');
    for (const token of tokens) expect(token).toBe(token.toWellFormed());
  });

  it('makes one example per line: the previous line plus the first tokens, and the next token as the answer', () => {
    const lines = ['import fs from "fs";', 'const a = 1;'];
    const { inputs, targets } = examplesFromSource('a.ts', `${lines.join('\n')}\n\nx`);
    expect(inputs.length).toBe(2); // the blank line and the one-token line give none
    expect(targets.length).toBe(2);
    inputs.forEach((input, i) => {
      const [previous, start] = input.split('\n');
      expect(previous).toBe(i === 0 ? '' : lines[0]);
      const lineTokens = tokenize(lines[i]);
      const given = start.split(' ');
      expect(given).toEqual(lineTokens.slice(0, given.length));
      expect(targets[i]).toBe(lineTokens[given.length]); // the answer is the very next token
    });
  });

  it('gives the same examples for the same file every time', () => {
    const source = 'function a() {\n  return 1;\n}\n';
    expect(examplesFromSource('f.ts', source)).toEqual(examplesFromSource('f.ts', source));
  });

  it('puts every file wholly in training or wholly in the held-out set', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dl-dataset-'));
    try {
      await fs.mkdir(path.join(root, 'app'));
      await fs.mkdir(path.join(root, 'app', 'node_modules'));
      await fs.writeFile(path.join(root, 'app', 'node_modules', 'skip.ts'), 'const skipped = 1;\n');
      const names: string[] = [];
      for (let i = 0; i < 40; i++) {
        const name = `file${i}.ts`;
        names.push(name);
        // Every file has a token ("marker<i>") that appears in no other file.
        await fs.writeFile(path.join(root, 'app', name), `const marker${i} = ${i};\nlet other${i} = marker${i};\n`);
      }
      const { train, test } = await buildSourceDataset({ root, directories: ['app', 'missing'] });
      expect(train.inputs.length).toBeGreaterThan(0);
      expect(test.inputs.length).toBeGreaterThan(0);

      const markers = (set: { inputs: string[]; targets: string[] }) =>
        new Set(set.inputs.concat(set.targets).flatMap((t) => t.match(/marker\d+/g) ?? []));
      const inTrain = markers(train);
      const inTest = markers(test);
      for (const marker of inTest) expect(inTrain.has(marker)).toBe(false);
      expect([...inTrain, ...inTest].some((m) => m.includes('skipped'))).toBe(false);
      expect(JSON.stringify(train)).not.toContain('skipped');
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it('caps each set with the same sample every time', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dl-dataset-'));
    try {
      await fs.mkdir(path.join(root, 'app'));
      for (let i = 0; i < 30; i++) {
        await fs.writeFile(path.join(root, 'app', `f${i}.ts`), 'const a = 1;\n'.repeat(20));
      }
      const options = { root, directories: ['app'], maxTrainExamples: 25, maxTestExamples: 7 };
      const first = await buildSourceDataset(options);
      const second = await buildSourceDataset(options);
      expect(first.train.inputs.length).toBe(25);
      expect(first.test.inputs.length).toBe(7);
      expect(second).toEqual(first);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});

describe('vocabulary, encoding and baseline', () => {
  it('keeps the 99 most common answers from the training set, then an "other" entry', () => {
    const targets: string[] = [];
    for (let i = 0; i < 150; i++) for (let n = 0; n <= 150 - i; n++) targets.push(`t${String(i).padStart(3, '0')}`);
    const vocab = buildVocabulary(targets);
    expect(vocab.length).toBe(VOCAB_SIZE);
    expect(vocab[0]).toBe('t000');
    expect(vocab[VOCAB_SIZE - 1]).toBe(OTHER_TOKEN);
    expect(vocab).not.toContain('t149');
  });

  it('breaks ties the same way every time', () => {
    expect(buildVocabulary(['b', 'a', 'b', 'a'])).toEqual(['a', 'b', OTHER_TOKEN]);
  });

  it('maps unknown answers to "other"', () => {
    const vocab = ['a', 'b', OTHER_TOKEN];
    expect(encodeTargets(['b', 'zzz', 'a'], vocab)).toEqual([1, 2, 0]);
  });

  it('scores the baseline as always answering the most common training answer', () => {
    expect(majorityBaseline([1, 1, 2, 3], [1, 2, 1, 1])).toBe(0.75);
    expect(majorityBaseline([], [1])).toBe(0);
    expect(majorityBaseline([1], [])).toBe(0);
  });
});

describe('trainModel', () => {
  const features = (n: number) => Array.from({ length: n }, () => new Float32Array(3));

  it('sends the correct answers and the held-out set, and reports the baseline', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        loss: 0.5, accuracy: 0.8, testLoss: 2, testAccuracy: 0.4, trainExamples: 4, testExamples: 2,
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await trainModel(
      { features: features(4), targets: [1, 1, 2, 3] },
      { features: features(2), targets: [1, 2] },
      4,
      '/tmp/m.pt',
      config
    );

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.targets).toEqual([1, 1, 2, 3]);
    expect(body.testTargets).toEqual([1, 2]);
    expect(body.vocabSize).toBe(4);
    expect(body.dataset.length).toBe(4);
    expect(body.testDataset.length).toBe(2);
    expect(result.baselineAccuracy).toBe(0.5);
    expect(result.testAccuracy).toBe(0.4);
    expect(result.beatsBaseline).toBe(false);
  });

  it('says it beats the baseline only when held-out accuracy is above it', async () => {
    const respond = (testAccuracy: number) =>
      vi.fn().mockResolvedValue({ ok: true, json: async () => ({ loss: 0, accuracy: 1, testLoss: 0, testAccuracy, trainExamples: 4, testExamples: 2 }) });
    const set = { features: features(2), targets: [1, 2] };
    const train = { features: features(4), targets: [1, 1, 2, 3] };
    vi.stubGlobal('fetch', respond(0.75));
    expect((await trainModel(train, set, 4, '/tmp/m.pt', config)).beatsBaseline).toBe(true);
    vi.stubGlobal('fetch', respond(0.5)); // equal to the baseline is not beating it
    expect((await trainModel(train, set, 4, '/tmp/m.pt', config)).beatsBaseline).toBe(false);
  });

  it('refuses examples without exactly one answer each, before any request', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(
      trainModel({ features: features(3), targets: [1, 2] }, { features: features(1), targets: [1] }, 4, '/tmp/m.pt', config)
    ).rejects.toThrow(/exactly one correct answer/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('surfaces a failure from the trainer', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 400, statusText: 'BAD REQUEST', text: async () => "Missing 'targets'" }));
    await expect(
      trainModel({ features: features(1), targets: [1] }, { features: features(1), targets: [1] }, 4, '/tmp/m.pt', config)
    ).rejects.toThrow(/400 BAD REQUEST - Missing 'targets'/);
  });
});
