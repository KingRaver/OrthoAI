// @vitest-environment node
//
// REVIEW_02 R02-L5: ensemble agreement is about the diagnosis and the plan, not how alike the text reads.
// The real ensemble runs. The models are a small HTTP server inside this test; the "judge" reply is
// whatever each test gives it, so these tests cover what the app asks and does with the answer, not
// how well a real model judges.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { EnsembleWorkflow } from '@/app/lib/strategy/workflows/ensemble';
import { readJudgement } from '@/app/lib/strategy/workflows/judge';
import { resetContextSizeCacheForTests } from '@/app/lib/llm/contextSize';
import type { EnsembleConfig } from '@/app/lib/strategy/types';

// Nearly the same words, opposite plans.
const OPERATE = 'Assessment: complete ACL tear of the right knee. Plan: operate with ACL reconstruction.';
const DO_NOT = 'Assessment: complete ACL tear of the right knee. Plan: do not operate; no ACL reconstruction.';

const PRIMARY = 'gemma-4-e4b';
const SECOND = 'second-model';

type Body = { model: string; messages: Array<{ content: string }>; response_format?: { type: string } };

let server: http.Server;
let requests: Body[];
let judgeReply: string;
let judgeStatus: number;
let contextSize: number;
/** Added to the end of each draft. */
let padding: string;

const comparison = (diagnosis: string, plan: string) => JSON.stringify({
  drafts: [{ diagnosis: 'ACL tear', plan: 'reconstruct' }, { diagnosis: 'ACL tear', plan: 'rehab' }],
  comparisons: [{ first: 1, second: 2, diagnosis, plan }],
});

const config: EnsembleConfig = {
  enabled: true,
  models: [PRIMARY, SECOND],
  votingStrategy: 'weighted',
  weights: { [PRIMARY]: 1, [SECOND]: 0.8 },
  minConsensusThreshold: 0.7,
};

const run = () => EnsembleWorkflow.executeEnsemble(config, [{ role: 'user', content: 'ACL question' }], 'ACL question');
const judgeRequests = () => requests.filter(request => request.response_format);

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      if (req.url?.endsWith('/props')) return res.end(JSON.stringify({ default_generation_settings: { n_ctx: contextSize } }));
      if (!req.url?.endsWith('/chat/completions')) {
        res.statusCode = 404;
        return res.end('{}');
      }
      const body = JSON.parse(Buffer.concat(chunks).toString()) as Body;
      requests.push(body);
      if (body.response_format) res.statusCode = judgeStatus;
      const content = body.response_format ? judgeReply : (body.model === PRIMARY ? OPERATE : DO_NOT) + padding;
      res.end(JSON.stringify({ choices: [{ message: { content } }], usage: { total_tokens: 5 } }));
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  process.env.LLM_BASE_URL = url;
  process.env.LLM_BASE_URL_SECOND_MODEL = url;
  process.env.LLM_DEFAULT_MODEL = PRIMARY;
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterAll(async () => {
  delete process.env.LLM_BASE_URL;
  delete process.env.LLM_BASE_URL_SECOND_MODEL;
  delete process.env.LLM_DEFAULT_MODEL;
  await new Promise(resolve => server.close(resolve));
  vi.restoreAllMocks();
});

beforeEach(() => {
  requests = [];
  judgeStatus = 200;
  contextSize = 16384;
  padding = '';
  judgeReply = comparison('same', 'same');
  resetContextSizeCacheForTests();
});

describe('REVIEW_02 R02-L5: comparing diagnosis and plan', () => {
  it('flags opposite plans even though the answers read almost the same', async () => {
    judgeReply = comparison('same', 'different');

    const result = await run();

    expect(result.modelAgreement).toBe(0.5);
    expect(result.voteBreakdown).toMatchObject({ lowConsensus: true, comparisonFailed: false });
  });

  it('asks the main model once, giving it the question and both drafts', async () => {
    await run();
    expect(judgeRequests()).toHaveLength(1);
    const [judge] = judgeRequests();
    expect(judge.model).toBe(PRIMARY);
    expect(judge.messages[0].content).toContain('ACL question');
    expect(judge.messages[0].content).toContain(OPERATE);
    expect(judge.messages[0].content).toContain(DO_NOT);
  });

  it('reports agreement when diagnosis and plan match', async () => {
    const result = await run();
    expect(result.modelAgreement).toBe(1);
    expect(result.voteBreakdown.lowConsensus).toBe(false);
    // Equal support, so the heavier model's answer is used.
    expect(result.response).toBe(OPERATE);
  });

  const unknown = { modelAgreement: null, confidence: null, voteBreakdown: { lowConsensus: true, comparisonFailed: true } };

  it.each([
    ['the reply is not JSON', () => { judgeReply = 'They look similar to me.'; }],
    ['the reply leaves the comparison out', () => { judgeReply = JSON.stringify({ drafts: [], comparisons: [] }); }],
    ['the judge call fails', () => { judgeStatus = 500; }],
  ])('says agreement is unknown, never agreed, when %s', async (_name, arrange) => {
    arrange();
    const result = await run();
    expect(result).toMatchObject(unknown);
    expect(result.response).toBe(OPERATE);
  });

  it('does not judge cut-off drafts: too long for the judge means unknown', async () => {
    contextSize = 4096;
    padding = ' More detail.'.repeat(600); // each draft is about 2,600 tokens; both cannot fit
    const result = await run();
    expect(result).toMatchObject(unknown);
    expect(judgeRequests()).toHaveLength(0);
  });

  it('reads a comparison only when it covers every pair', () => {
    expect(readJudgement(comparison('different', 'different'), 2)).toEqual([{ first: 0, second: 1, agreement: 0 }]);
    expect(readJudgement('```json\n' + comparison('same', 'not_stated') + '\n```', 2)).toEqual([{ first: 0, second: 1, agreement: 1 }]);
    expect(readJudgement(comparison('not_stated', 'not_stated'), 2)).toBeNull();
    expect(readJudgement(comparison('same', 'same'), 3)).toBeNull();
    expect(readJudgement(comparison('yes', 'same'), 2)).toBeNull();
  });

  // Qwen3.5-9B does this for some drafts (live run, 2026-12-12).
  it('reads a comparison that counts the drafts from 0', () => {
    const compare = (...pairs: Array<[number, number, string]>) => JSON.stringify({
      drafts: [],
      comparisons: pairs.map(([first, second, plan]) => ({ first, second, diagnosis: 'same', plan })),
    });
    expect(readJudgement(compare([0, 1, 'different']), 2)).toEqual([{ first: 0, second: 1, agreement: 0.5 }]);
    expect(readJudgement(compare([0, 1, 'same'], [0, 2, 'different'], [1, 2, 'same']), 3)).toEqual([
      { first: 0, second: 1, agreement: 1 },
      { first: 0, second: 2, agreement: 0.5 },
      { first: 1, second: 2, agreement: 1 },
    ]);
    // Counting from 0 does not excuse a missing pair.
    expect(readJudgement(compare([0, 1, 'same'], [1, 2, 'same']), 3)).toBeNull();
  });
});
