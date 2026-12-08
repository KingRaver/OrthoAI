// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CHROMA_IMAGE, startChroma, validateChromaContainer } from '../scripts/data/chroma.mjs';
import { attachImage, createImage, detachImage, isMounted, linkDataFolder, prepareDataFolder } from '../scripts/data/encryptedImage.mjs';
let sandbox: string;
beforeAll(() => { sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'orthoai-chroma9-')); });
afterAll(() => { fs.rmSync(sandbox, { recursive: true, force: true }); });
function fixture(source: string) {
  return {
    Config: { Image: CHROMA_IMAGE, Env: ['CHROMA_PERSIST_PATH=/data'] },
    HostConfig: { NetworkMode: 'bridge', Privileged: false, PublishAllPorts: false, PortBindings: { '8000/tcp': [{ HostIp: '127.0.0.1', HostPort: '8000' }] } },
    Mounts: [{ Type: 'bind', Source: source, Destination: '/data', RW: true }],
    State: { Running: false }, NetworkSettings: { Ports: { '8000/tcp': [{ HostIp: '127.0.0.1', HostPort: '8000' }] } },
  };
}
it('accepts the exact mount, persistence path and loopback port, and refuses configuration drift', () => {
  const source = path.join(sandbox, 'source'); fs.mkdirSync(source);
  expect(() => validateChromaContainer(fixture(source), source)).not.toThrow();
  const bad = [
    (c: ReturnType<typeof fixture>) => { c.Mounts[0].Source = sandbox; },
    (c: ReturnType<typeof fixture>) => { c.Mounts[0].Destination = '/chroma/chroma'; },
    (c: ReturnType<typeof fixture>) => { c.Mounts[0].RW = false; },
    (c: ReturnType<typeof fixture>) => { c.Config.Env = ['CHROMA_PERSIST_PATH=/elsewhere']; },
    (c: ReturnType<typeof fixture>) => { c.HostConfig.PortBindings['8000/tcp'][0].HostIp = '0.0.0.0'; },
    (c: ReturnType<typeof fixture>) => { c.HostConfig.NetworkMode = 'host'; },
    (c: ReturnType<typeof fixture>) => { c.HostConfig.PublishAllPorts = true; },
    (c: ReturnType<typeof fixture>) => { c.State.Running = true; c.NetworkSettings.Ports['8000/tcp'][0].HostIp = '::'; },
  ];
  for (const change of bad) { const c = fixture(source); change(c); expect(() => validateChromaContainer(c, source)).toThrow(/not started/); }
});

// Explicit opt-in: temporary containers only; never stops or reconfigures the user's chromadb.
describe.skipIf(process.env.PHASE9_CHROMA_LIVE !== '1' || process.platform !== 'darwin')('Chroma on a throwaway encrypted image', () => {
  it('refuses unsafe stopped containers, persists through restart, and restores a synthetic collection from backup', async () => {
    const name = `orthoai-phase9-${process.pid}`;
    const mount = path.join(sandbox, 'mount'); const image = path.join(sandbox, 'Chroma.sparsebundle');
    const repoDir = path.join(sandbox, 'repo'); fs.mkdirSync(repoDir);
    const env = { ...process.env, ORTHOAI_REQUIRE_ENCRYPTED_DATA: 'true', ORTHOAI_DATA_IMAGE: image, ORTHOAI_DATA_MOUNT: mount };
    const port = '18969';
    const docker = (...args: string[]) => {
      const r = spawnSync('docker', args, { encoding: 'utf8', timeout: 90000 });
      if (r.status !== 0) throw new Error(r.stderr || r.error?.message || 'Docker failed');
      return r.stdout.trim();
    };
    const remove = () => { spawnSync('docker', ['rm', '-f', name], { encoding: 'utf8' }); };
    const ready = async () => {
      for (let i = 0; i < 80; i++) {
        try { if ((await fetch(`http://127.0.0.1:${port}/api/v2/heartbeat`, { signal: AbortSignal.timeout(1000) })).ok) return; } catch { /* booting */ }
        await new Promise(resolve => setTimeout(resolve, 250));
      }
      throw new Error('Temporary Chroma did not become ready');
    };
    try {
      createImage({ imagePath: image, passphrase: 'synthetic-only-test-key', sizeMb: 128 });
      attachImage({ imagePath: image, passphrase: 'synthetic-only-test-key', mountPoint: mount });
      const data = prepareDataFolder(mount); linkDataFolder({ repoDir, dataDir: data });
      const source = path.join(data, 'chroma'); fs.mkdirSync(source);
      docker('pull', CHROMA_IMAGE);
      const wrong = [
        { source: sandbox, target: '/data', ip: '127.0.0.1' },
        { source, target: '/chroma/chroma', ip: '127.0.0.1' },
        { source, target: '/data', ip: '0.0.0.0' },
      ];
      for (const spec of wrong) {
        docker('create', '--name', name, '-p', `${spec.ip}:${port}:8000`, '--mount', `type=bind,src=${spec.source},dst=${spec.target}`, '-e', 'CHROMA_PERSIST_PATH=/data', CHROMA_IMAGE);
        expect(() => startChroma({ name, port, repoDir, env })).toThrow(/not started/);
        expect(JSON.parse(docker('inspect', name))[0].State.Running).toBe(false); remove();
      }
      const id = startChroma({ name, port, repoDir, env }); await ready();
      const { ChromaClient } = await import('chromadb');
      const client = new ChromaClient({ host: '127.0.0.1', port: Number(port), ssl: false });
      const collection = await client.createCollection({ name: 'phase9-synthetic', embeddingFunction: null });
      await collection.add({ ids: ['invented'], embeddings: [[0.1, 0.2, 0.3]], documents: ['Synthetic persistence record'] });
      docker('stop', name);
      expect(startChroma({ name, port, repoDir, env })).toBe(id); await ready();
      expect((await collection.get({ ids: ['invented'] })).documents).toEqual(['Synthetic persistence record']);
      expect(docker('port', name, '8000/tcp')).toBe(`127.0.0.1:${port}`);
      docker('stop', name);
      const backup = path.join(data, 'chroma-backup'); fs.cpSync(source, backup, { recursive: true });
      remove(); fs.renameSync(source, path.join(data, 'chroma-original')); fs.cpSync(backup, source, { recursive: true });
      startChroma({ name, port, repoDir, env }); await ready();
      const restored = await client.getCollection({ name: 'phase9-synthetic', embeddingFunction: undefined });
      expect((await restored.get({ ids: ['invented'] })).documents).toEqual(['Synthetic persistence record']);
    } finally {
      remove(); if (isMounted(mount)) detachImage({ mountPoint: mount });
    }
  }, 180000);
});
