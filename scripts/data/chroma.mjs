#!/usr/bin/env node
// R1-60: never reuse an unchecked container, and never turn a failed start into a new database.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { assertEncryptedPath } from '../../app/lib/system/encryptedPaths.mjs';
export const CHROMA_IMAGE = 'chromadb/chroma:1.4.1';
const TARGET = '/data';
const fix = 'Container was not started. Follow guides/ACCOUNTS_AND_ENCRYPTED_DATA.md (Chroma migration and restore) before replacing it.';
const refuse = message => { throw new Error(`${message}. ${fix}`); };
function docker(args) {
  const result = spawnSync('docker', args, { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`Docker ${args[0]} failed: ${(result.stderr || result.error?.message || '').trim()}. ${fix}`);
  return result.stdout.trim();
}

export function validateChromaContainer(container, source, port = '8000', image = CHROMA_IMAGE) {
  const host = container.HostConfig ?? {};
  if (container.Config?.Image !== image) refuse('Chroma image differs from the configured pinned version');
  if (host.NetworkMode === 'host' || host.Privileged || host.PublishAllPorts) refuse('Unsafe Docker host configuration');
  const mounts = container.Mounts ?? [];
  if (mounts.length !== 1 || mounts[0].Type !== 'bind' || mounts[0].Destination !== TARGET || mounts[0].RW !== true) refuse('Chroma must have one writable bind mount at /data');
  let actual;
  try { actual = fs.realpathSync(mounts[0].Source); } catch { refuse('Chroma data mount is unavailable'); }
  if (actual !== fs.realpathSync(source)) refuse('Chroma is bound to the wrong data folder');
  const env = new Map((container.Config.Env ?? []).map(item => { const i = item.indexOf('='); return [item.slice(0, i), item.slice(i + 1)]; }));
  if (env.get('CHROMA_PERSIST_PATH') !== TARGET || (env.has('PERSIST_DIRECTORY') && env.get('PERSIST_DIRECTORY') !== TARGET)) refuse('Chroma persistence path is not /data');
  const validPorts = ports => Object.keys(ports ?? {}).length === 1 && ports['8000/tcp']?.length === 1 && ports['8000/tcp'][0].HostIp === '127.0.0.1' && ports['8000/tcp'][0].HostPort === String(port);
  if (!validPorts(host.PortBindings)) refuse('Chroma port must be published only on 127.0.0.1');
  if (container.State?.Running && !validPorts(container.NetworkSettings?.Ports)) refuse('Chroma effective listener differs from loopback configuration');
}

export function startChroma({ name = 'chromadb', port = '8000', repoDir = process.cwd(), env = process.env } = {}) {
  const guard = { repoDir, env: { ...env, ORTHOAI_REQUIRE_ENCRYPTED_DATA: env.ORTHOAI_REQUIRE_ENCRYPTED_DATA ?? 'true' } };
  const source = assertEncryptedPath(path.join(repoDir, '.data', 'chroma'), guard);
  const names = docker(['container', 'ls', '-a', '--format', '{{.Names}}']).split('\n');
  let id;
  if (names.includes(name)) {
    id = JSON.parse(docker(['container', 'inspect', name]))[0].Id;
  } else {
    fs.mkdirSync(source, { recursive: true });
    id = docker(['create', '--name', name, '-p', `127.0.0.1:${port}:8000`, '--mount', `type=bind,src=${source},dst=${TARGET}`, '-e', `CHROMA_PERSIST_PATH=${TARGET}`, CHROMA_IMAGE]);
  }
  const container = JSON.parse(docker(['container', 'inspect', id]))[0];
  validateChromaContainer(container, source, port);
  const image = JSON.parse(docker(['image', 'inspect', container.Image]))[0];
  if (JSON.stringify(container.Config.Cmd) !== JSON.stringify(image.Config.Cmd) || JSON.stringify(container.Config.Entrypoint) !== JSON.stringify(image.Config.Entrypoint)) refuse('Chroma has an unverified command or entrypoint override');
  docker(['start', id]);
  validateChromaContainer(JSON.parse(docker(['container', 'inspect', id]))[0], source, port);
  return id;
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try { console.log(startChroma()); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
