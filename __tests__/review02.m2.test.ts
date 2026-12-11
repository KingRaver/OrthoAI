// @vitest-environment node
//
// REVIEW_02 R02-M2: "no request-handling code under app/ assigns to process.env".

import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

// `process.env.X =`, `process.env[name] =`, compound assignment, delete and Object.assign.
const WRITES = /process\.env(\.\w+|\[[^\]]*\])\s*(\|\||&&|\?\?|\+)?=(?!=)|delete\s+process\.env|Object\.assign\(\s*process\.env/;

function sources(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sources(full);
    return /\.(ts|tsx|mjs|js)$/.test(entry.name) ? [full] : [];
  });
}

describe('R02-M2: requests do not rewrite server-wide settings', () => {
  it('nothing under app/ writes to process.env', () => {
    const files = sources(path.join(process.cwd(), 'app'));
    expect(files.length).toBeGreaterThan(50);
    expect(files.filter(file => WRITES.test(fs.readFileSync(file, 'utf8')))).toEqual([]);
  });

  it('the pattern would catch a write', () => {
    expect(WRITES.test('process.env.RAG_HYBRID = String(value);')).toBe(true);
    expect(WRITES.test("process.env['X'] ??= '1'")).toBe(true);
    expect(WRITES.test("if (process.env.X === 'true')")).toBe(false);
  });
});
