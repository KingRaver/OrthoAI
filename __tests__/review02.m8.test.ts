// @vitest-environment node
//
// REVIEW_02 R02-M8: "`.env.example` lists every variable the code reads". This keeps it true.

import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const ROOTS = ['app', 'components', 'scripts', 'instrumentation.ts', 'proxy.ts', 'next.config.ts'];

function files(target: string): string[] {
  if (!fs.statSync(target).isDirectory()) return [target];
  return fs.readdirSync(target, { withFileTypes: true }).flatMap(entry => {
    // scripts/legacy is kept for reference and documented as outside the configuration.
    if (entry.name === 'legacy' || entry.name === '__pycache__') return [];
    const full = path.join(target, entry.name);
    if (entry.isDirectory()) return files(full);
    return /\.(ts|tsx|mjs|js|py)$/.test(entry.name) ? [full] : [];
  });
}

// `process.env.X`, `env.X`, `env['X']`, and Python's `os.getenv("X")` and `os.environ`.
const READS = [
  /(?:process\.env|\benv)\??\.([A-Z][A-Z0-9_]{2,})/g,
  /(?:process\.env|\benv)\[['"]([A-Z][A-Z0-9_]{2,})['"]\]/g,
  /os\.(?:getenv\(|environ\.get\(|environ\[)['"]([A-Z][A-Z0-9_]{2,})['"]/g,
];

describe('R02-M8: .env.example', () => {
  it('lists every environment variable the code reads', () => {
    const read = new Set<string>();
    for (const file of ROOTS.flatMap(files)) {
      const source = fs.readFileSync(file, 'utf8');
      for (const pattern of READS) {
        for (const match of source.matchAll(pattern)) read.add(match[1]);
      }
    }
    const example = fs.readFileSync('.env.example', 'utf8');
    const listed = new Set([...example.matchAll(/^# ([A-Z][A-Z0-9_]+)(?:=| \(|$)/gm)].map(match => match[1]));

    expect(read.size).toBeGreaterThan(80);
    expect([...read].filter(name => !listed.has(name)).sort()).toEqual([]);
  });

  it('sets nothing by itself, so copying it changes no behaviour', () => {
    const lines = fs.readFileSync('.env.example', 'utf8').split('\n');
    expect(lines.filter(line => line.trim() && !line.startsWith('#'))).toEqual([]);
  });
});
