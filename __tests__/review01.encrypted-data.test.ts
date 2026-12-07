// @vitest-environment node
//
// REVIEW_01 R1-54 (Q26): the app's files live on an encrypted disk image, and nothing starts without it.
// The guard is tested everywhere. The image itself uses macOS `hdiutil`, so those tests run on macOS only
// (they are skipped on the Linux CI machine, which has no hdiutil).

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertEncryptedData, EncryptedDataError, ENCRYPTED_MARKER, encryptedDataRequired } from '@/app/lib/system/dataGuard';

const onMac = process.platform === 'darwin';
const ENV_ON = { ORTHOAI_REQUIRE_ENCRYPTED_DATA: 'true' } as unknown as NodeJS.ProcessEnv;
const repo = process.cwd();
let sandbox: string;

beforeAll(() => {
  sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'orthoai-enc-'));
});

afterAll(() => {
  fs.rmSync(sandbox, { recursive: true, force: true });
});

describe('R1-54: the data guard', () => {
  const on = ENV_ON;

  it('is off unless the setting is exactly "true"', () => {
    expect(encryptedDataRequired({} as unknown as NodeJS.ProcessEnv)).toBe(false);
    expect(encryptedDataRequired({ ORTHOAI_REQUIRE_ENCRYPTED_DATA: 'false' } as unknown as NodeJS.ProcessEnv)).toBe(false);
    expect(encryptedDataRequired({ ORTHOAI_REQUIRE_ENCRYPTED_DATA: '1' } as unknown as NodeJS.ProcessEnv)).toBe(false);
    expect(encryptedDataRequired(on)).toBe(true);
    // Off: nothing is checked, even with no data folder at all.
    expect(() => assertEncryptedData({ env: {} as unknown as NodeJS.ProcessEnv, dataDir: path.join(sandbox, 'nowhere') })).not.toThrow();
  });

  it('refuses a missing data folder (the image is not mounted) and says how to fix it', () => {
    const run = () => assertEncryptedData({ env: on, repoDir: sandbox, dataDir: path.join(sandbox, 'missing') });
    expect(run).toThrow(EncryptedDataError);
    expect(run).toThrow(/npm run data:mount/);
  });

  it('refuses a dangling link to an unmounted image', () => {
    const link = path.join(sandbox, 'dangling');
    fs.symlinkSync(path.join(sandbox, 'not-mounted', '.data'), link);
    expect(() => assertEncryptedData({ env: on, repoDir: sandbox, dataDir: link })).toThrow(/not mounted/);
  });

  it('refuses a plain folder with no marker', () => {
    const plain = path.join(sandbox, 'plain');
    fs.mkdirSync(plain);
    expect(() => assertEncryptedData({ env: on, repoDir: sandbox, dataDir: plain })).toThrow(/not on the encrypted disk image/);
  });

  it('refuses a folder with the marker that is on the same volume as the app', () => {
    const fake = path.join(sandbox, 'fake');
    fs.mkdirSync(fake);
    fs.writeFileSync(path.join(fake, ENCRYPTED_MARKER), '');
    expect(() => assertEncryptedData({ env: on, repoDir: sandbox, dataDir: fake })).toThrow(/same disk volume/);
  });

  it('accepts a folder with the marker on another volume, even through a link', () => {
    const other = path.join(sandbox, 'other');
    fs.mkdirSync(other);
    fs.writeFileSync(path.join(other, ENCRYPTED_MARKER), '');
    const link = path.join(sandbox, 'linked');
    fs.symlinkSync(other, link);
    const deviceOf = (target: string) => (target.startsWith(fs.realpathSync(other)) ? 99 : 1);
    expect(() => assertEncryptedData({ env: on, repoDir: sandbox, dataDir: link, deviceOf })).not.toThrow();
  });

  it('is built into the start scripts, and the vector database script cannot run past a failed check', () => {
    const scripts = JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8')).scripts as Record<string, string>;
    expect(scripts.dev).toContain('ORTHOAI_REQUIRE_ENCRYPTED_DATA=${ORTHOAI_REQUIRE_ENCRYPTED_DATA:-true}');
    expect(scripts.start).toContain('ORTHOAI_REQUIRE_ENCRYPTED_DATA=${ORTHOAI_REQUIRE_ENCRYPTED_DATA:-true}');
    // `A && B || C` would run C when A fails; the check must wrap the whole docker command.
    expect(scripts['chroma-start']).toMatch(/^node scripts\/data\/cli\.mjs require && \(docker start chromadb \|\| docker run .*\)$/);
    expect(scripts['chroma-start']).toContain('-p 127.0.0.1:8000:8000');
    const instrumentation = fs.readFileSync(path.join(repo, 'instrumentation.ts'), 'utf8');
    expect(instrumentation.indexOf('assertEncryptedData()')).toBeGreaterThan(0);
    expect(instrumentation.indexOf('assertEncryptedData()')).toBeLessThan(instrumentation.indexOf("import('./app/lib/system/logger')"));
  });

  it('the command-line check refuses a plain folder', () => {
    const cwd = fs.mkdtempSync(path.join(sandbox, 'cwd-'));
    fs.mkdirSync(path.join(cwd, '.data'));
    const result = spawnSync(process.execPath, [path.join(repo, 'scripts/data/cli.mjs'), 'require'], { cwd, encoding: 'utf8' });
    // On macOS the check reaches the folder test; elsewhere it refuses earlier. Either way it must not pass.
    expect(result.status).not.toBe(0);
  });
});

describe.skipIf(!onMac)('R1-54: the encrypted disk image (macOS)', () => {
  const PASSPHRASE = 'throw-away test passphrase, not a real key';
  const SECRET = 'PLATYPUS-SECRET-PATIENT-TEXT-0042';
  let imageModule: typeof import('../scripts/data/encryptedImage.mjs');
  let image: string;
  let mount: string;

  beforeAll(async () => {
    imageModule = await import('../scripts/data/encryptedImage.mjs');
    image = path.join(sandbox, 'Test.sparsebundle');
    mount = path.join(sandbox, 'mnt');
  });

  afterAll(() => {
    if (imageModule.isMounted(mount)) spawnSync('hdiutil', ['detach', '-force', mount]);
  });

  it('creates an encrypted image, and the files on it cannot be read from the image file without the key', () => {
    imageModule.createImage({ imagePath: image, passphrase: PASSPHRASE, sizeMb: 32 });
    imageModule.attachImage({ imagePath: image, passphrase: PASSPHRASE, mountPoint: mount });
    const dataDir = imageModule.prepareDataFolder(mount);
    fs.writeFileSync(path.join(dataDir, 'patients.db'), `${SECRET}\n`.repeat(2000));
    expect(fs.readFileSync(path.join(dataDir, 'patients.db'), 'utf8')).toContain(SECRET);
    expect(fs.existsSync(path.join(dataDir, ENCRYPTED_MARKER))).toBe(true);

    // With the image mounted, the guard accepts it: marker present, on another volume.
    expect(() => assertEncryptedData({ env: ENV_ON, repoDir: sandbox, dataDir })).not.toThrow();

    imageModule.detachImage({ mountPoint: mount });
    expect(imageModule.isMounted(mount)).toBe(false);
    // The guard refuses again once it is closed.
    expect(() => assertEncryptedData({ env: ENV_ON, repoDir: sandbox, dataDir: path.join(mount, '.data') })).toThrow(EncryptedDataError);

    // The copied file is every byte of the closed image: the secret is nowhere in it.
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (fs.readFileSync(full).includes(Buffer.from(SECRET))) hits.push(full);
      }
    };
    walk(image);
    expect(hits).toEqual([]);
  });

  it('refuses the wrong key and opens with the right one, with the data intact', () => {
    expect(() => imageModule.attachImage({ imagePath: image, passphrase: 'the wrong passphrase', mountPoint: mount })).toThrow(/failed/);
    expect(imageModule.isMounted(mount)).toBe(false);
    imageModule.attachImage({ imagePath: image, passphrase: PASSPHRASE, mountPoint: mount });
    expect(fs.readFileSync(path.join(mount, '.data', 'patients.db'), 'utf8')).toContain(SECRET);
    imageModule.detachImage({ mountPoint: mount });
  });

  it('refuses to overwrite an existing image', () => {
    expect(() => imageModule.createImage({ imagePath: image, passphrase: 'another one', sizeMb: 32 })).toThrow(/already exists/);
  });

  it('a backup is a copy of the closed image that still needs the key', () => {
    const backup = path.join(sandbox, 'backup.sparsebundle');
    fs.cpSync(image, backup, { recursive: true });
    expect(() => imageModule.attachImage({ imagePath: backup, passphrase: 'wrong', mountPoint: path.join(sandbox, 'mnt2') })).toThrow();
    imageModule.attachImage({ imagePath: backup, passphrase: PASSPHRASE, mountPoint: path.join(sandbox, 'mnt3') });
    expect(fs.existsSync(path.join(sandbox, 'mnt3', '.data', ENCRYPTED_MARKER))).toBe(true);
    imageModule.detachImage({ mountPoint: path.join(sandbox, 'mnt3') });
  });

  it('links .data to the image, and refuses to touch a real .data folder', () => {
    const repoLike = fs.mkdtempSync(path.join(sandbox, 'repo-'));
    const dataDir = path.join(sandbox, 'somewhere', '.data');
    fs.mkdirSync(dataDir, { recursive: true });
    expect(imageModule.linkDataFolder({ repoDir: repoLike, dataDir })).toBe('linked');
    expect(imageModule.linkDataFolder({ repoDir: repoLike, dataDir })).toBe('already linked');
    const other = fs.mkdtempSync(path.join(sandbox, 'repo-'));
    fs.mkdirSync(path.join(other, '.data'));
    expect(() => imageModule.linkDataFolder({ repoDir: other, dataDir })).toThrow(/real folder/);
    expect(fs.existsSync(path.join(other, '.data'))).toBe(true);
  });
});
