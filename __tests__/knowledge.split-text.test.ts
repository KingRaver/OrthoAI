// @vitest-environment node
//
// Splitting a knowledge document into chunks must end. It used to repeat the last chunk forever.

import { describe, expect, it } from 'vitest';
import { chunkText } from '@/app/lib/knowledge';

const text = (length: number) => Array.from({ length }, (_, i) => String.fromCharCode(97 + (i % 26))).join('');

describe('chunkText', () => {
  it.each([
    [1, 1],
    [1199, 1],
    [1200, 1],
    [1201, 2],
    [2200, 2],
    [2201, 3],
    [10_000, 10],
  ])('splits %i characters into %i chunks that cover the whole text', (length, count) => {
    const input = text(length);
    const chunks = chunkText(input);
    expect(chunks).toHaveLength(count);
    expect(input.startsWith(chunks[0])).toBe(true);
    expect(input.endsWith(chunks[chunks.length - 1])).toBe(true);
  });

  it('repeats the overlap between neighbouring chunks', () => {
    const [first, second] = chunkText(text(2000));
    expect(second.startsWith(first.slice(-200))).toBe(true);
  });

  it('returns nothing for blank text', () => {
    expect(chunkText('   ')).toEqual([]);
  });

  it('ends even when the overlap is not smaller than the chunk', () => {
    expect(chunkText(text(50), 10, 10).length).toBeLessThanOrEqual(50);
  });
});
