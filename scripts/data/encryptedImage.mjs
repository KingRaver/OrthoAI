// R1-54 (Q26): the app's own files live on an AES-256 encrypted macOS disk image (a sparse bundle).
// These functions wrap `hdiutil`. The passphrase is passed in; this file never reads or writes the Keychain
// (scripts/data/cli.mjs does), so a test can use a throw-away passphrase and never touch the real key.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/** The file whose presence inside the data folder says "this is the encrypted volume". */
export const ENCRYPTED_MARKER = '.orthoai-encrypted-data';

function hdiutil(args, passphrase) {
  const result = spawnSync('hdiutil', args, {
    input: passphrase === undefined ? undefined : `${passphrase}\0`,
    encoding: 'utf8',
  });
  if (result.error) throw new Error(`hdiutil could not run: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`hdiutil ${args[0]} failed: ${(result.stderr || result.stdout).trim()}`);
  return result.stdout;
}

export function requireMac() {
  if (process.platform !== 'darwin') throw new Error('The encrypted data image uses macOS disk images (hdiutil); it only runs on macOS.');
}

/** Create an empty encrypted sparse bundle. It grows as data is added, up to `sizeMb`. Refuses to overwrite one. */
export function createImage({ imagePath, passphrase, sizeMb = 20480, volumeName = 'OrthoAIData' }) {
  requireMac();
  if (fs.existsSync(imagePath) || fs.existsSync(`${imagePath}.sparsebundle`)) throw new Error(`${imagePath} already exists. Nothing was changed.`);
  hdiutil(['create', '-size', `${sizeMb}m`, '-type', 'SPARSEBUNDLE', '-fs', 'APFS', '-encryption', 'AES-256', '-stdinpass', '-volname', volumeName, imagePath], passphrase);
}

/** Mount the image at `mountPoint`, hidden from Finder. Throws if the passphrase is wrong. */
export function attachImage({ imagePath, passphrase, mountPoint }) {
  requireMac();
  fs.mkdirSync(mountPoint, { recursive: true });
  hdiutil(['attach', '-stdinpass', '-nobrowse', '-mountpoint', mountPoint, imagePath], passphrase);
}

export function detachImage({ mountPoint }) {
  requireMac();
  hdiutil(['detach', mountPoint]);
}

export function isMounted(mountPoint) {
  if (process.platform !== 'darwin') return false;
  const result = spawnSync('mount', [], { encoding: 'utf8' });
  const real = fs.existsSync(mountPoint) ? fs.realpathSync(mountPoint) : mountPoint;
  return (result.stdout || '').split('\n').some(line => line.includes(` on ${real} (`));
}

/** Make the data folder inside a mounted image, with its marker file. */
export function prepareDataFolder(mountPoint) {
  const dataDir = path.join(mountPoint, '.data');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, ENCRYPTED_MARKER), 'This folder is on the OrthoAI encrypted disk image.\n');
  return dataDir;
}

/**
 * Point `<repo>/.data` at the data folder on the image. Refuses if `.data` already exists as a real folder:
 * the operator moves it aside after checking the copy, so nothing is ever deleted by this script.
 */
export function linkDataFolder({ repoDir, dataDir }) {
  const link = path.join(repoDir, '.data');
  let existing = null;
  try {
    existing = fs.lstatSync(link);
  } catch {
    existing = null;
  }
  if (existing?.isSymbolicLink()) {
    if (fs.realpathSync.native?.(link) === fs.realpathSync(dataDir) || path.resolve(path.dirname(link), fs.readlinkSync(link)) === dataDir) return 'already linked';
    throw new Error(`${link} is a link to somewhere else (${fs.readlinkSync(link)}). Nothing was changed.`);
  }
  if (existing) {
    throw new Error(`${link} is a real folder, so it would stay unencrypted. Move it aside after checking the copy on the image (mv .data .data.unencrypted-old), then run this again. Nothing was changed.`);
  }
  fs.symlinkSync(dataDir, link, 'dir');
  return 'linked';
}

/** True when a link's target, read as text and never opened, lies outside `root`. */
function pointsOutside(root, linkPath, target) {
  const relative = path.relative(root, path.resolve(path.dirname(linkPath), target));
  return relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative);
}

/**
 * Copy (never move) an existing data folder into the image (R1-69).
 *
 * A symbolic link is copied as a link, with the same target text. The target is never opened, copied or followed, so
 * nothing outside the folder is pulled into the image (the Python venv in `.data/privacy-venv` has links to the system
 * Python). Before R1-69 every link was skipped without a word. Every link is now reported, and the ones that point
 * outside the folder or nowhere are marked, so nothing is left out silently.
 *
 * Returns `{ files, links }`; each link is `{ path, target, outside, dangling }` with `path` relative to `from`.
 */
export function copyIntoImage({ from, dataDir }) {
  const root = path.resolve(from);
  let files = 0;
  const links = [];
  const walk = (src, dst) => {
    fs.mkdirSync(dst, { recursive: true });
    for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
      const s = path.join(src, entry.name);
      const d = path.join(dst, entry.name);
      if (entry.isSymbolicLink()) {
        const target = fs.readlinkSync(s);
        fs.symlinkSync(target, d);
        links.push({ path: path.relative(root, s), target, outside: pointsOutside(root, s, target), dangling: !fs.existsSync(s) });
      } else if (entry.isDirectory()) walk(s, d);
      else {
        fs.copyFileSync(s, d);
        files += 1;
      }
    }
  };
  walk(root, dataDir);
  return { files, links };
}

/** Every file (with its size) and every link (with its target) under `root`, without following any link. */
function inventoryOf(root) {
  const files = new Map();
  const links = new Map();
  const walk = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const key = path.relative(root, full);
      if (entry.isSymbolicLink()) links.set(key, fs.readlinkSync(full));
      else if (entry.isDirectory()) walk(full);
      else files.set(key, fs.statSync(full).size);
    }
  };
  walk(root);
  return { files, links };
}

/**
 * Compare the copy with the original: the same files (name and size) and the same links (name and target text).
 * The only thing the copy may have extra is the encryption marker. File contents are not compared.
 * Returns `{ ok, problems }`.
 */
export function compareCopy({ from, dataDir }) {
  const original = inventoryOf(path.resolve(from));
  const copy = inventoryOf(dataDir);
  const problems = [];
  for (const [name, size] of original.files) {
    if (!copy.files.has(name)) problems.push(`missing file: ${name}`);
    else if (copy.files.get(name) !== size) problems.push(`size differs: ${name}`);
  }
  for (const [name, target] of original.links) {
    if (!copy.links.has(name)) problems.push(`missing link: ${name}`);
    else if (copy.links.get(name) !== target) problems.push(`link target differs: ${name}`);
  }
  for (const name of copy.files.keys()) if (!original.files.has(name) && name !== ENCRYPTED_MARKER) problems.push(`extra file: ${name}`);
  for (const name of copy.links.keys()) if (!original.links.has(name)) problems.push(`extra link: ${name}`);
  return { ok: problems.length === 0, problems };
}

/** The lines `data:setup` prints about the copy. `ok` is false when the copy does not match the original. */
export function describeCopy(copied, comparison) {
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const lines = [`Copied ${plural(copied.files, 'file')} and ${plural(copied.links.length, 'link')} from .data into the image. The original .data is still there, unencrypted.`];
  const flagged = copied.links.filter(link => link.outside || link.dangling);
  if (flagged.length > 0) {
    lines.push(`${plural(flagged.length, 'link')} point outside the data folder or nowhere. They were copied as links, and nothing they point to was copied:`);
    for (const link of flagged) lines.push(`  ${link.path} -> ${link.target}${link.dangling ? '  (points to nothing)' : ''}`);
  }
  if (comparison.ok) {
    lines.push('Compared the copy with the original: every file (name and size) and every link (target) matches.');
  } else {
    lines.push('WARNING: the copy does not match the original. Do not move the original aside:');
    for (const problem of comparison.problems.slice(0, 10)) lines.push(`  ${problem}`);
    if (comparison.problems.length > 10) lines.push(`  ... and ${comparison.problems.length - 10} more`);
  }
  return { lines, ok: comparison.ok };
}
