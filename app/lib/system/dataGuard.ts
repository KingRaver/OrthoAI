// R1-54 (Q26): the app and the vector database may use only the encrypted data folder.
// `.data` must be the folder on the mounted encrypted disk image (scripts/data/encryptedImage.mjs),
// so a forgotten mount can never make the app quietly start a second, unencrypted copy.
// The npm start scripts switch the check on (ORTHOAI_REQUIRE_ENCRYPTED_DATA=true); vitest leaves it off.

import fs from 'fs';
import path from 'path';

/** The file whose presence inside the data folder says "this is the encrypted volume". Same name as the scripts use. */
export const ENCRYPTED_MARKER = '.orthoai-encrypted-data';

export class EncryptedDataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EncryptedDataError';
  }
}

export function encryptedDataRequired(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ORTHOAI_REQUIRE_ENCRYPTED_DATA === 'true';
}

export interface DataGuardOptions {
  env?: NodeJS.ProcessEnv;
  repoDir?: string;
  dataDir?: string;
  /** For tests: which volume a path is on. */
  deviceOf?: (target: string) => number;
}

/** Throws unless the data folder is on the mounted encrypted image. Does nothing when the check is off. */
export function assertEncryptedData(options: DataGuardOptions = {}): void {
  const env = options.env ?? process.env;
  if (!encryptedDataRequired(env)) return;
  const repoDir = options.repoDir ?? process.cwd();
  const dataDir = options.dataDir ?? path.join(repoDir, '.data');
  const deviceOf = options.deviceOf ?? ((target: string) => fs.statSync(target).dev);
  const fix = 'Mount it with: npm run data:mount (set it up once with: npm run data:setup).';

  let real: string;
  try {
    real = fs.realpathSync(dataDir);
  } catch {
    throw new EncryptedDataError(`The data folder ${dataDir} is missing, or points at an encrypted image that is not mounted. ${fix}`);
  }
  if (!fs.existsSync(path.join(real, ENCRYPTED_MARKER))) {
    throw new EncryptedDataError(`The data folder ${real} is not on the encrypted disk image, so nothing was started. ${fix}`);
  }
  if (deviceOf(real) === deviceOf(repoDir)) {
    throw new EncryptedDataError(`The data folder ${real} is on the same disk volume as the app, not on a mounted image, so nothing was started. ${fix}`);
  }
}
