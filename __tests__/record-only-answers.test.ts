// @vitest-environment node
//
// The writer is told to use only what the patient's record gives, and the draft is the answer.
// Until 2026-12-12 the instructions asked for decisive answers with surgical detail whatever the record held.

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { enterTempApp, type Review01Env } from './helpers/review01-env';
import { ContextBuilder } from '@/app/lib/domain/contextBuilder';
import { MODE_DEFINITIONS, type InteractionMode } from '@/app/lib/domain/modeDefinitions';

let env: Review01Env;
beforeAll(() => {
  env = enterTempApp();
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterAll(async () => {
  (await import('@/app/lib/memory')).resetMemoryManagerForTests();
  env.cleanup();
  vi.restoreAllMocks();
});

const modes = Object.keys(MODE_DEFINITIONS) as InteractionMode[];

describe('answers that keep to the record', () => {
  it.each(modes)('puts the record rules last in the instructions for %s', async mode => {
    const { buildStandingInstructions } = await import('@/app/lib/llm/chat/context');
    const { basePrompt } = await buildStandingInstructions({
      messages: [{ role: 'user', content: 'Knee pain for a week. What next?' }],
      manualModeOverride: mode,
    } as never);
    expect(basePrompt).toContain(MODE_DEFINITIONS[mode].systemPrompt);
    expect(basePrompt.trimEnd()).toMatch(/Skip any section above that these rules leave empty\.$/);
    expect(basePrompt).toContain("The patient's record is all that is known.");
  });

  // "Bridle procedure", an example in the Clinical Consult text, turned up in an answer about a hip.
  it.each(modes)('names no operation as an example in %s', mode => {
    expect(MODE_DEFINITIONS[mode].systemPrompt).not.toMatch(/e\.g\.|Bridle|FHL|FDL/);
  });

  it('no longer asks for surgical detail or for assumptions', () => {
    const prompt = ContextBuilder.build({ userInput: 'Hip pain', manualModeOverride: 'clinical-consult' }).systemPrompt;
    expect(prompt).not.toMatch(/surgical technique details|non-committal|state assumptions/i);
  });

  it('answers with a draft, and no model rewrites it', async () => {
    const { WorkflowStrategy } = await import('@/app/lib/strategy/implementations/workflowStrategy');
    const decision = await new WorkflowStrategy().decide({ userMessage: 'Hip pain', complexityScore: 70 } as never);
    expect(decision.ensembleConfig?.enabled).toBe(true);
    expect(decision.modelChain).toBeUndefined();
  });
});
