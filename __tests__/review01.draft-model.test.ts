// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeDraftCaller } from '@/app/lib/learning/draftModel';

afterEach(() => vi.unstubAllEnvs());

describe('local drafting requests', () => {
  it.each([
    'https://models.example.test/v1',
    'http://127.0.0.1.example.test/v1',
    'http://models.example.test@127.0.0.1/v1',
    'ftp://127.0.0.1/v1',
  ])('does not send corrections to %s', async endpoint => {
    vi.stubEnv('LLM_BASE_URL_DRAFT', endpoint);
    const fetchImpl = vi.fn<typeof fetch>();
    await expect(makeDraftCaller('draft', fetchImpl)('recreated correction', {})).rejects.toThrow();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('pins localhost to loopback and refuses completion redirects', async () => {
    vi.stubEnv('LLM_BASE_URL_DRAFT', 'http://localhost:8080/v1');
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { content: '{}' } }] })));
    await expect(makeDraftCaller('draft', fetchImpl)('recreated correction', {})).resolves.toBe('{}');
    expect(fetchImpl).toHaveBeenCalledWith(
      new URL('http://127.0.0.1:8080/v1/chat/completions'),
      expect.objectContaining({ method: 'POST', redirect: 'error' }),
    );
  });

  it('validates the ordinary fallback endpoint too', async () => {
    vi.stubEnv('LLM_BASE_URL_DRAFT', '');
    vi.stubEnv('MODEL_ENDPOINTS', '{}');
    vi.stubEnv('LLM_BASE_URL', 'https://models.example.test/v1');
    const fetchImpl = vi.fn<typeof fetch>();
    await expect(makeDraftCaller('draft', fetchImpl)('recreated correction', {})).rejects.toThrow(/loopback/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
