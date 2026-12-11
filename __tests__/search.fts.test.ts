// @vitest-environment node
//
// REVIEW_02 R02-M10: the shared full-text query builder. That each search accepts its output is
// checked against SQLite in review02.sqlite.test.ts.

import { describe, expect, it } from 'vitest';
import { buildFtsQuery } from '@/app/lib/search/fts';

describe('buildFtsQuery', () => {
  it('quotes each word and joins them with OR', () => {
    expect(buildFtsQuery('knee pain')).toBe('"knee" OR "pain"');
  });

  it('treats the words FTS reads as operators as plain words', () => {
    expect(buildFtsQuery('flexion OR NOT extension AND NEAR')).toBe(
      '"flexion" OR "OR" OR "NOT" OR "extension" OR "AND" OR "NEAR"'
    );
  });

  it('drops punctuation, so quotes, brackets and wildcards cannot change the query', () => {
    expect(buildFtsQuery('"ACL" (tear)* col:value -x^')).toBe('"ACL" OR "tear" OR "col" OR "value"');
  });

  it('drops single characters and repeats', () => {
    expect(buildFtsQuery('a knee b knee')).toBe('"knee"');
  });

  it.each(['', '   ', '?!', 'a b c'])('returns nothing to search for in %j', input => {
    expect(buildFtsQuery(input)).toBe('');
  });
});
