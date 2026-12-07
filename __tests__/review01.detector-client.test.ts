// @vitest-environment node
//
// REVIEW_01 Phase 5 (R1-43, layer L3): the client for the local de-identification helper.
// The helper here is a FAKE that speaks the real line protocol (`__tests__/helpers/fake-detector-helper.mjs`), so these tests
// cover the client's behaviour: a finding, an error, a hang, a crash, a helper that never loads. They do not test OpenMed;
// the optional test at the end does, and it runs only when the real helper's environment is installed.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { defaultHelperPaths, startDetectorClient } from '@/app/lib/lessons/detectorClient';
import { makePrivacyCheck, type PrivacyStackContext } from '@/app/lib/lessons/privacyStack';
import { buildVocabulary } from '@/app/lib/lessons/wordLists';

const FAKE = fileURLToPath(new URL('./helpers/fake-detector-helper.mjs', import.meta.url));
const start = (env: Record<string, string> = {}, extra: object = {}) =>
  startDetectorClient({ python: process.execPath, script: FAKE, readyTimeoutMs: 5000, requestTimeoutMs: 800, env, ...extra });

describe('REVIEW_01 R1-43 (L3): the detector client', () => {
  it('returns what the helper finds, and nothing when it finds nothing', async () => {
    const client = await start();
    try {
      expect(await client.detect('Ask Maria about it.')).toEqual([{ label: 'PERSON', start: 4, end: 9, score: 0.99 }]);
      expect(await client.detect('A clean general sentence.')).toEqual([]);
      // Several requests at once come back to the right callers.
      const [a, b, c] = await Promise.all([client.detect('x Maria'), client.detect('none'), client.detect('Maria y')]);
      expect([a.length, b.length, c.length]).toEqual([1, 0, 1]);
    } finally {
      client.close();
    }
  });

  it('an error answer rejects, and the message holds no text', async () => {
    const client = await start();
    try {
      const error = await client.detect('BOOM with Quillfeather').catch(e => e as Error);
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).not.toContain('Quillfeather');
    } finally {
      client.close();
    }
  });

  it('a helper that does not answer in time rejects that request', async () => {
    const client = await start();
    try {
      await expect(client.detect('HANG')).rejects.toThrow(/in time/);
      expect(await client.detect('still fine')).toEqual([]); // the helper is still usable
    } finally {
      client.close();
    }
  });

  it('a helper that crashes rejects the request in flight and every later one', async () => {
    const client = await start();
    await expect(client.detect('EXIT now')).rejects.toThrow();
    await expect(client.detect('anything')).rejects.toThrow(/not running|stopped/);
    client.close();
  });

  it('a helper that cannot load its model, never becomes ready, or is not installed fails to start', async () => {
    await expect(start({ FAKE_LOAD_FAILS: '1' })).rejects.toThrow();
    await expect(start({ FAKE_NEVER_READY: '1' }, { readyTimeoutMs: 300 })).rejects.toThrow(/not ready in time/);
    await expect(startDetectorClient({ python: '/nonexistent/python', script: FAKE, readyTimeoutMs: 2000 })).rejects.toThrow();
  });

  it('inside the stack: a finding refuses the lesson; a helper that is down rejects it and never passes it', async () => {
    const client = await start();
    const patients = Array.from({ length: 7 }, (_, i) => ({ patientId: `p${i}`, text: 'Some unrelated source text about a shoulder.' }));
    const ctx = (detect: PrivacyStackContext['detector']): PrivacyStackContext => ({
      origin: 'patients',
      names: new Set(),
      vocabulary: buildVocabulary(['image the knee within days locked meniscal tear']),
      sourceCorrections: patients,
      patientsWithWord: () => 0,
      excludedPatients: new Set(),
      detector: detect,
      embed: async text => [text.length % 7 === 0 ? 1 : 0.2, 0.5],
      maxCloseness: 2,
    });
    const text = { situation: 'A locked knee.', advice: 'Image the knee within days.', reason: 'A meniscal tear can block it.' };
    const withName = { ...text, advice: 'Ask Maria about it.' };
    try {
      expect(await makePrivacyCheck(ctx(client.detect))(text)).toEqual({ ok: true });
      expect(await makePrivacyCheck(ctx(client.detect))(withName)).toMatchObject({ ok: false, layer: 'L3', code: 'detector_person' });
    } finally {
      client.close();
    }
    expect(await makePrivacyCheck(ctx(client.detect))(text)).toEqual({ ok: false, layer: 'L3_detector', code: 'failed_to_run' });
  });
});

// The real helper, only if its environment is installed (scripts/privacy/setup.sh).
const real = defaultHelperPaths();
const realInstalled = fs.existsSync(path.join(real.python)) && process.env.OPENMED_REAL === '1';
describe.skipIf(!realInstalled)('REVIEW_01 R1-43 (L3): the real OpenMed helper (opt in with OPENMED_REAL=1)', () => {
  it('finds a planted name and date, and leaves a clean general sentence alone', async () => {
    const client = await startDetectorClient({ readyTimeoutMs: 240_000, requestTimeoutMs: 120_000 });
    try {
      const planted = await client.detect('Maria Okonkwo was seen on 14 March 2024 at Riverside Clinic.');
      expect(planted.length).toBeGreaterThan(0);
      const clean = await client.detect('Image the knee within days before assuming a simple sprain.');
      expect(clean).toEqual([]);
    } finally {
      client.close();
    }
  }, 600_000);
});
