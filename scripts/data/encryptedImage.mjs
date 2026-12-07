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

/** Copy (never move) an existing data folder into the image. Returns the number of files copied. */
export function copyIntoImage({ from, dataDir }) {
  let count = 0;
  const walk = (src, dst) => {
    fs.mkdirSync(dst, { recursive: true });
    for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
      const s = path.join(src, entry.name);
      const d = path.join(dst, entry.name);
      if (entry.isSymbolicLink()) continue; // never follow a link out of the folder
      if (entry.isDirectory()) walk(s, d);
      else {
        fs.copyFileSync(s, d);
        count += 1;
      }
    }
  };
  walk(from, dataDir);
  return count;
}
