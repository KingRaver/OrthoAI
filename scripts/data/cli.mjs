#!/usr/bin/env node
// R1-54 (Q26): set up, mount, unmount, check and back up the encrypted data image.
//
//   npm run data:setup            create the image, put its key in the Keychain, copy an existing .data into it
//   npm run data:mount            mount the image and point .data at it
//   npm run data:unmount          unmount it (stop the app and the vector database first)
//   npm run data:status           say whether the image is mounted and .data is on it
//   npm run data:backup -- <dir>  copy the closed image into <dir> (it stays encrypted)
//   node scripts/data/cli.mjs require   exit 1 unless .data is on the mounted image (used before the vector database starts)
//
// The key is a random passphrase kept in the login Keychain (item "orthoai-data"). It is never written to the repository,
// to .env, or to the data folder. `setup` shows it once so the operator can store it away from this computer: it is the only
// way to open a backup, or the image after the Keychain item is lost.
// Settings: ORTHOAI_DATA_IMAGE (default ~/OrthoAIData.sparsebundle), ORTHOAI_DATA_MOUNT (default ~/OrthoAIData).

import { assertEncryptedData } from '../../app/lib/system/encryptedPaths.mjs';
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  ENCRYPTED_MARKER,
  attachImage,
  compareCopy,
  copyIntoImage,
  describeCopy,
  createImage,
  detachImage,
  isMounted,
  linkDataFolder,
  prepareDataFolder,
  requireMac,
} from './encryptedImage.mjs';

// The service name can be changed only so a test can use a throw-away Keychain item.
const SERVICE = process.env.ORTHOAI_DATA_KEYCHAIN_SERVICE || 'orthoai-data';
const ACCOUNT = os.userInfo().username;
const repoDir = process.cwd();
const imagePath = path.resolve(process.env.ORTHOAI_DATA_IMAGE || path.join(os.homedir(), 'OrthoAIData.sparsebundle'));
const mountPoint = path.resolve(process.env.ORTHOAI_DATA_MOUNT || path.join(os.homedir(), 'OrthoAIData'));

function fail(message) {
  console.error(message);
  process.exit(1);
}

function keychainGet() {
  const result = spawnSync('security', ['find-generic-password', '-a', ACCOUNT, '-s', SERVICE, '-w'], { encoding: 'utf8' });
  return result.status === 0 ? result.stdout.replace(/\n$/, '') : null;
}

/** The passphrase goes to `security` on standard input, never on a command line, so it is not in the process list. */
function keychainAdd(passphrase) {
  const result = spawnSync('security', ['-i'], {
    input: `add-generic-password -a ${ACCOUNT} -s ${SERVICE} -w ${passphrase}\n`,
    encoding: 'utf8',
  });
  if (result.status !== 0 || /error|fail/i.test(result.stderr || '')) throw new Error(`The Keychain refused the key: ${(result.stderr || result.stdout).trim()}`);
}

function keychainDelete() {
  spawnSync('security', ['delete-generic-password', '-a', ACCOUNT, '-s', SERVICE], { encoding: 'utf8' });
}

/** The check the app makes too (app/lib/system/dataGuard.ts): .data resolves to a folder holding the marker, on another volume. */
function dataIsOnImage() {
  try {
    assertEncryptedData({ env: { ...process.env, ORTHOAI_REQUIRE_ENCRYPTED_DATA: 'true' } });
    return true;
  } catch {
    return false;
  }
}

const imageExists = () => fs.existsSync(imagePath);

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  requireMac();

  if (command === 'setup') {
    if (imageExists()) fail(`${imagePath} already exists. Nothing was changed. Use data:mount.`);
    if (keychainGet()) fail(`The Keychain already holds a key named ${SERVICE}. Nothing was changed. Remove that item first if it is a leftover.`);
    const sizeFlag = rest.indexOf('--size-gb');
    const sizeMb = sizeFlag >= 0 ? Number(rest[sizeFlag + 1]) * 1024 : 20 * 1024;
    if (!Number.isFinite(sizeMb) || sizeMb < 1) fail('--size-gb must be a number.');
    const passphrase = randomBytes(32).toString('base64url');
    keychainAdd(passphrase);
    try {
      createImage({ imagePath, passphrase, sizeMb });
    } catch (error) {
      keychainDelete();
      throw error;
    }
    attachImage({ imagePath, passphrase, mountPoint });
    const dataDir = prepareDataFolder(mountPoint);
    const existing = path.join(repoDir, '.data');
    let copied = null;
    const hasRealFolder = fs.existsSync(existing) && !fs.lstatSync(existing).isSymbolicLink();
    if (hasRealFolder) copied = copyIntoImage({ from: existing, dataDir });
    console.log(`Created ${imagePath} (AES-256, grows up to ${sizeMb / 1024} GB) and mounted it at ${mountPoint}.`);
    if (hasRealFolder) {
      const report = describeCopy(copied, compareCopy({ from: existing, dataDir }));
      for (const line of report.lines) console.log(line);
      if (report.ok) {
        console.log('Check the copy, then move the original aside and run data:mount, and delete the old folder when you are sure:');
        console.log('  mv .data .data.unencrypted-old && npm run data:mount');
      } else {
        process.exitCode = 1; // the key below is still printed: the image exists and its key must not be lost
      }
    } else {
      console.log(`Linked .data -> ${linkDataFolder({ repoDir, dataDir })}`);
    }
    console.log(`\nKEY (shown once). It is in your login Keychain as "${SERVICE}". Store a copy away from this computer:`);
    console.log(`  ${passphrase}`);
    console.log('Without it, a backup of the image, or the image after the Keychain item is lost, cannot be opened by anyone.');
    return;
  }

  if (command === 'mount') {
    if (!imageExists()) fail(`There is no image at ${imagePath}. Run: npm run data:setup`);
    const passphrase = keychainGet();
    if (!passphrase) fail(`The Keychain has no key named ${SERVICE}. Without it the image cannot be opened. Restore it from your stored copy.`);
    if (!isMounted(mountPoint)) attachImage({ imagePath, passphrase, mountPoint });
    const dataDir = path.join(mountPoint, '.data');
    if (!fs.existsSync(path.join(dataDir, ENCRYPTED_MARKER))) fail(`${dataDir} does not look like the OrthoAI data folder (no marker file). Nothing was linked.`);
    console.log(`Mounted at ${mountPoint}. .data: ${linkDataFolder({ repoDir, dataDir })}.`);
    return;
  }

  if (command === 'unmount') {
    if (!isMounted(mountPoint)) fail('The image is not mounted.');
    detachImage({ mountPoint });
    console.log('Unmounted. The app and the vector database will refuse to start until you run data:mount.');
    return;
  }

  if (command === 'status') {
    console.log(`image:   ${imagePath} (${imageExists() ? 'exists' : 'missing'})`);
    console.log(`key:     ${keychainGet() ? 'in the Keychain' : 'NOT in the Keychain'}`);
    console.log(`mounted: ${isMounted(mountPoint) ? 'yes' : 'no'} (${mountPoint})`);
    console.log(`.data:   ${dataIsOnImage() ? 'on the encrypted image' : 'NOT on the encrypted image'}`);
    return;
  }

  if (command === 'backup') {
    const destination = rest[0];
    if (!destination) fail('Usage: npm run data:backup -- <folder>');
    if (!imageExists()) fail(`There is no image at ${imagePath}.`);
    if (isMounted(mountPoint)) fail('Unmount the image first (npm run data:unmount): a copy taken while it is in use can be inconsistent.');
    fs.mkdirSync(destination, { recursive: true });
    const target = path.join(destination, `${path.basename(imagePath, '.sparsebundle')}-${new Date().toISOString().replace(/[:.]/g, '-')}.sparsebundle`);
    fs.cpSync(imagePath, target, { recursive: true });
    console.log(`Backed up to ${target}. It stays encrypted: opening it needs the key you stored when you ran data:setup.`);
    return;
  }

  if (command === 'require') {
    if (!dataIsOnImage()) fail('.data is not on the mounted encrypted image, so nothing was started. Run: npm run data:mount (once: npm run data:setup)');
    return;
  }

  fail('Usage: node scripts/data/cli.mjs setup|mount|unmount|status|backup|require');
}

main().catch(error => fail(error instanceof Error ? error.message : String(error)));
