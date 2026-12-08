// @vitest-environment node
// R1-69: `data:setup` copies a data folder onto the encrypted image. Symbolic links are copied as links
// (target text unchanged, target never opened), every link is counted and the unusual ones listed, and the copy
// is compared with the original. These tests use plain folders only: no disk image, no Docker, no real data.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ENCRYPTED_MARKER, compareCopy, copyIntoImage, describeCopy } from '../scripts/data/encryptedImage.mjs';

let sandbox: string;
let from: string;
let dest: string;

beforeEach(() => {
  sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'orthoai-copy-'));
  from = path.join(sandbox, 'original');
  dest = path.join(sandbox, 'image-data');
  fs.mkdirSync(path.join(from, 'venv', 'bin'), { recursive: true });
  fs.mkdirSync(path.join(from, 'real-dir'));
  fs.writeFileSync(path.join(from, 'orthoai.db'), 'synthetic database bytes');
  fs.writeFileSync(path.join(from, 'real-dir', 'note.txt'), 'inside');
});

afterEach(() => {
  fs.rmSync(sandbox, { recursive: true, force: true });
});

const copy = () => {
  const copied = copyIntoImage({ from, dataDir: dest });
  fs.writeFileSync(path.join(dest, ENCRYPTED_MARKER), 'marker'); // what prepareDataFolder adds
  return copied;
};
const linkAt = (root: string, name: string) => ({ lstat: fs.lstatSync(path.join(root, name)), target: fs.readlinkSync(path.join(root, name)) });

describe('R1-69: links are copied as links', () => {
  it('recreates a link that stays inside the folder, with the same target text, and does not copy what it points to', () => {
    fs.symlinkSync('python3.11', path.join(from, 'venv', 'bin', 'python'));
    fs.writeFileSync(path.join(from, 'venv', 'bin', 'python3.11'), 'interpreter');
    fs.symlinkSync('real-dir', path.join(from, 'dir-link')); // a link to a folder
    const copied = copy();

    const file = linkAt(dest, path.join('venv', 'bin', 'python'));
    expect(file.lstat.isSymbolicLink()).toBe(true);
    expect(file.target).toBe('python3.11');
    const dir = linkAt(dest, 'dir-link');
    expect(dir.lstat.isSymbolicLink()).toBe(true);
    expect(dir.target).toBe('real-dir');
    expect(copied.links.map(link => link.path).sort()).toEqual(['dir-link', path.join('venv', 'bin', 'python')]);
    expect(copied.links.every(link => !link.outside && !link.dangling)).toBe(true);
    // the folder behind the link was copied once, as itself, not a second time through the link
    expect(copied.files).toBe(3);
  });

  it('recreates and reports a link that points outside the folder, without opening or copying the target', () => {
    const outside = path.join(sandbox, 'outside-secret.txt');
    fs.writeFileSync(outside, 'must not be copied');
    fs.symlinkSync(outside, path.join(from, 'abs-link'));
    fs.symlinkSync(path.join('..', 'outside-secret.txt'), path.join(from, 'rel-escape'));
    const copied = copy();

    expect(linkAt(dest, 'abs-link').target).toBe(outside);
    expect(linkAt(dest, 'rel-escape').target).toBe(path.join('..', 'outside-secret.txt'));
    const flagged = Object.fromEntries(copied.links.map(link => [link.path, link]));
    expect(flagged['abs-link'].outside).toBe(true);
    expect(flagged['rel-escape'].outside).toBe(true);
    expect(fs.readdirSync(dest).filter(name => name.endsWith('.txt'))).toEqual([]); // no copy of the target's content
    expect(fs.existsSync(path.join(dest, 'outside-secret.txt'))).toBe(false);
  });

  it('recreates and reports a link that points to nothing', () => {
    fs.symlinkSync('does-not-exist', path.join(from, 'dangling'));
    const copied = copy();
    expect(linkAt(dest, 'dangling').target).toBe('does-not-exist');
    expect(copied.links).toHaveLength(1);
    expect(copied.links[0]).toMatchObject({ path: 'dangling', dangling: true, outside: false });
  });

  it('counts files and links separately', () => {
    fs.symlinkSync('orthoai.db', path.join(from, 'a'));
    fs.symlinkSync('orthoai.db', path.join(from, 'b'));
    const copied = copy();
    expect(copied.files).toBe(2); // orthoai.db and real-dir/note.txt
    expect(copied.links).toHaveLength(2);
  });
});

describe('R1-69: the copy is compared with the original', () => {
  it('matches after a normal copy, and the encryption marker is the only thing the copy may add', () => {
    fs.symlinkSync('orthoai.db', path.join(from, 'link'));
    copy();
    expect(compareCopy({ from, dataDir: dest })).toEqual({ ok: true, problems: [] });
  });

  it('reports a missing file, a changed size, a missing link, a changed link target and extras', () => {
    fs.symlinkSync('orthoai.db', path.join(from, 'link-a'));
    fs.symlinkSync('orthoai.db', path.join(from, 'link-b'));
    copy();
    fs.rmSync(path.join(dest, 'real-dir', 'note.txt'));
    fs.writeFileSync(path.join(dest, 'orthoai.db'), 'different length of bytes!!');
    fs.rmSync(path.join(dest, 'link-a'));
    fs.rmSync(path.join(dest, 'link-b'));
    fs.symlinkSync('elsewhere', path.join(dest, 'link-b'));
    fs.writeFileSync(path.join(dest, 'stray.txt'), 'x');
    fs.symlinkSync('x', path.join(dest, 'stray-link'));

    const result = compareCopy({ from, dataDir: dest });
    expect(result.ok).toBe(false);
    expect(result.problems.sort()).toEqual(
      [
        `missing file: ${path.join('real-dir', 'note.txt')}`,
        'size differs: orthoai.db',
        'missing link: link-a',
        'link target differs: link-b',
        'extra file: stray.txt',
        'extra link: stray-link',
      ].sort()
    );
  });
});

describe('R1-69: what data:setup prints', () => {
  it('says how many files and links were copied and that the copy matches', () => {
    fs.symlinkSync('orthoai.db', path.join(from, 'link'));
    const copied = copy();
    const report = describeCopy(copied, compareCopy({ from, dataDir: dest }));
    expect(report.ok).toBe(true);
    expect(report.lines[0]).toBe('Copied 2 files and 1 link from .data into the image. The original .data is still there, unencrypted.');
    expect(report.lines.join('\n')).toContain('every file (name and size) and every link (target) matches');
    expect(report.lines.join('\n')).not.toContain('point outside');
  });

  it('lists each link that points outside or nowhere, with its target', () => {
    fs.symlinkSync('/Library/Frameworks/Python.framework/Versions/3.11/bin/python3.11', path.join(from, 'venv', 'bin', 'python3.11'));
    fs.symlinkSync('gone', path.join(from, 'dangling'));
    const copied = copy();
    const text = describeCopy(copied, compareCopy({ from, dataDir: dest })).lines.join('\n');
    expect(text).toContain('2 links point outside the data folder or nowhere');
    expect(text).toContain(`${path.join('venv', 'bin', 'python3.11')} -> /Library/Frameworks/Python.framework/Versions/3.11/bin/python3.11`);
    expect(text).toContain('dangling -> gone  (points to nothing)');
  });

  it('warns not to move the original aside when the copy does not match', () => {
    const copied = copy();
    fs.rmSync(path.join(dest, 'orthoai.db'));
    const report = describeCopy(copied, compareCopy({ from, dataDir: dest }));
    expect(report.ok).toBe(false);
    expect(report.lines.join('\n')).toContain('Do not move the original aside');
    expect(report.lines.join('\n')).toContain('missing file: orthoai.db');
  });
});
