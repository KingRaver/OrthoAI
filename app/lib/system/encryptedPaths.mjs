// Shared by the server, account/migration scripts and Chroma startup. No writes before validation.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
export const ENCRYPTED_MARKER = '.orthoai-encrypted-data';
export class EncryptedDataError extends Error {
  constructor(message) { super(message); this.name = 'EncryptedDataError'; }
}
export function encryptedDataRequired(env = process.env) { return env.ORTHOAI_REQUIRE_ENCRYPTED_DATA === 'true'; }

/** Resolve existing ancestors, including symlinks, without creating a file or directory. */
export function resolveProtectedPath(target) {
  const absolute = path.resolve(target);
  try {
    fs.lstatSync(absolute); // A dangling symlink must fail, not be treated as a new path.
    return fs.realpathSync(absolute);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    try { if (fs.lstatSync(absolute).isSymbolicLink()) throw new Error('Dangling storage symlink'); } catch (inner) { if (inner.code !== 'ENOENT') throw inner; }
    const parent = path.dirname(absolute);
    if (parent === absolute) throw error;
    return path.join(resolveProtectedPath(parent), path.basename(absolute));
  }
}
function plist(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8', timeout: 10000 });
  if (result.status !== 0) throw new Error(`${command} could not verify the encrypted image`);
  const json = spawnSync('plutil', ['-convert', 'json', '-o', '-', '--', '-'], { input: result.stdout, encoding: 'utf8' });
  if (json.status !== 0) throw new Error('Could not read disk image information');
  return JSON.parse(json.stdout);
}
export function verifyMountedImage(imagePath, mountPoint) {
  const realImage = fs.realpathSync(imagePath);
  const realMount = fs.realpathSync(mountPoint);
  const images = plist('hdiutil', ['info', '-plist']).images ?? [];
  const mounted = images.find(image => {
    try { return fs.realpathSync(image['image-path']) === realImage; } catch { return false; }
  });
  if (!mounted?.['system-entities']?.some(entity => entity['mount-point'] && fs.realpathSync(entity['mount-point']) === realMount)) {
    throw new Error('The configured encrypted image is not mounted at its intended mount point');
  }
  if (mounted['image-encrypted'] !== true) throw new Error('The configured disk image is not encrypted');
}

/** @param {{env?: NodeJS.ProcessEnv, repoDir?: string, dataDir?: string, deviceOf?: (target: string) => number, verifyImage?: (image: string, mount: string) => void}} options */
export function assertEncryptedData(options = {}) {
  const env = options.env ?? process.env;
  if (!encryptedDataRequired(env)) return;
  const repoDir = options.repoDir ?? process.cwd();
  const dataDir = options.dataDir ?? path.join(repoDir, '.data');
  const deviceOf = options.deviceOf ?? (target => fs.statSync(target).dev);
  const fix = 'Mount it with: npm run data:mount (set it up once with: npm run data:setup).';
  try {
    const real = fs.realpathSync(dataDir);
    if (!fs.existsSync(path.join(real, ENCRYPTED_MARKER))) throw new Error('The data folder is not on the encrypted disk image');
    if (deviceOf(real) === deviceOf(repoDir)) throw new Error('The data folder is on the same disk volume as the app');
    const mount = env.ORTHOAI_DATA_MOUNT || path.join(os.homedir(), 'OrthoAIData');
    const image = env.ORTHOAI_DATA_IMAGE || path.join(os.homedir(), 'OrthoAIData.sparsebundle');
    (options.verifyImage ?? verifyMountedImage)(image, mount);
    if (real !== fs.realpathSync(path.join(mount, '.data'))) throw new Error('The data folder does not point to the intended encrypted image');
  } catch (error) {
    throw new EncryptedDataError(`Encrypted data unavailable or not mounted: ${error.message}. Nothing was started. ${fix}`);
  }
}

/** Validate the actual database path and any SQLite sidecars before opening it. */
export function assertEncryptedPath(target, options = {}) {
  const env = options.env ?? process.env;
  if (!encryptedDataRequired(env)) return path.resolve(target);
  assertEncryptedData(options);
  const root = fs.realpathSync(options.dataDir ?? path.join(options.repoDir ?? process.cwd(), '.data'));
  const deviceOf = options.deviceOf ?? (file => fs.statSync(file).dev);
  const check = file => {
    const real = resolveProtectedPath(file);
    if (real !== root && !real.startsWith(root + path.sep)) throw new EncryptedDataError('The database path is outside the intended encrypted data folder. Nothing was opened.');
    let existing = real;
    while (!fs.existsSync(existing)) existing = path.dirname(existing);
    if (deviceOf(existing) !== deviceOf(root)) throw new EncryptedDataError('The database path is on a different volume. Nothing was opened.');
    return real;
  };
  const real = check(target);
  for (const suffix of ['-wal', '-shm', '-journal']) { check(target + suffix); check(real + suffix); }
  return real;
}
