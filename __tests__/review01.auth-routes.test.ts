// @vitest-environment node
//
// REVIEW_01 R1-52: a request with no valid session gets 401 on every route, and a role cannot use
// a route outside its permissions. The test reads every route file, so a new route that forgets
// the guard fails here. It uses the real guard, real storage and real migrations.

import fs from 'fs';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { enterTempApp, type Review01Env } from './helpers/review01-env';
import { makeAccount, request, enableRealAuth, type TestAccount } from './helpers/auth';
import { ROLES, type Role } from '@/app/lib/auth/constants';

enableRealAuth();

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
/** Routes that need no session. Every other route must call requireUser. */
const PUBLIC_ROUTES = new Set(['health/route.ts', 'auth/login/route.ts']);

const apiRoot = path.join(process.cwd(), 'app', 'api');

function routeFiles(dir = apiRoot, found: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) routeFiles(full, found);
    else if (entry.name === 'route.ts') found.push(path.relative(apiRoot, full));
  }
  return found.sort();
}

interface Handler {
  file: string;
  method: Method;
  roles: Role[];
}

/** Every exported handler and the roles its source lists, read from the source text. */
function handlersOf(file: string): { handlers: Handler[]; unguarded: string[] } {
  const source = fs.readFileSync(path.join(apiRoot, file), 'utf8');
  const handlers: Handler[] = [];
  const unguarded: string[] = [];
  const starts = [...source.matchAll(/^export (?:async )?function (GET|POST|PUT|PATCH|DELETE)\b/gm)];
  starts.forEach((match, index) => {
    const method = match[1] as Handler['method'];
    const body = source.slice(match.index!, starts[index + 1]?.index ?? source.length);
    const guard = body.match(/await requireUser\(\s*\w+,\s*\{\s*roles:\s*\[([^\]]*)\]/);
    if (!guard) {
      unguarded.push(`${file} ${method}`);
      return;
    }
    // The guard must come before anything else happens: it is the first statement of the handler.
    const afterOpen = body.slice(body.indexOf('{', body.indexOf(')')) + 1).trimStart();
    if (!afterOpen.startsWith('const auth = await requireUser(')) unguarded.push(`${file} ${method} (guard not first)`);
    const roles = [...guard[1].matchAll(/'(\w+)'/g)].map(r => r[1] as Role);
    handlers.push({ file, method, roles });
  });
  if (starts.length === 0) unguarded.push(`${file} (no handler found)`);
  return { handlers, unguarded };
}

const files = routeFiles();
const guardedFiles = files.filter(file => !PUBLIC_ROUTES.has(file));

let env: Review01Env;
const accounts = {} as Record<Role, TestAccount>;

beforeAll(async () => {
  env = enterTempApp('orthoai-auth-routes-');
  const memory = await import('@/app/lib/memory');
  await memory.initializeStorage();
  for (const role of ROLES) accounts[role] = makeAccount(`user-${role}`, role);
});

afterAll(async () => {
  const memory = await import('@/app/lib/memory');
  memory.closeStorage();
  env.cleanup();
});

describe('R1-52: every route is guarded', () => {
  it('finds the routes (guards against the test going blind)', () => {
    expect(files.length).toBeGreaterThanOrEqual(45);
    expect(files).toContain('llm/route.ts');
    expect(files).toContain('cases/[id]/route.ts');
    for (const route of PUBLIC_ROUTES) expect(files).toContain(route);
  });

  it('every handler outside the public list calls requireUser first, with a roles list', () => {
    const unguarded = guardedFiles.flatMap(file => handlersOf(file).unguarded);
    expect(unguarded).toEqual([]);
  });

  it('the only routes with no guard are the public ones', () => {
    const noGuard = files.filter(file => !fs.readFileSync(path.join(apiRoot, file), 'utf8').includes('requireUser('));
    expect(noGuard.sort()).toEqual([...PUBLIC_ROUTES].sort());
  });

  it('the health route tells a visitor with no session only the status and the time', async () => {
    const health = await import('@/app/api/health/route');
    const anonymous = await health.GET(request('/api/health'));
    const body = (await anonymous.json()) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(['status', 'timestamp']);
    // A bad cookie is the same as none.
    const bad = (await (await health.GET(request('/api/health', { cookie: 'orthoai_session=nope' }))).json()) as Record<string, unknown>;
    expect(Object.keys(bad).sort()).toEqual(['status', 'timestamp']);
    // A signed-in user gets the full snapshot.
    const full = (await (await health.GET(request('/api/health', { cookie: accounts.reviewer.cookie }))).json()) as Record<string, unknown>;
    expect(Object.keys(full)).toContain('subsystems');
  });

  const everyHandler = guardedFiles.flatMap(file => handlersOf(file).handlers);

  it.each(everyHandler.map(h => [`${h.method} ${h.file}`, h] as const))(
    '%s: no cookie gives 401, a bad cookie gives 401, a role that is not listed gives 403',
    async (_name, handler) => {
      const mod = (await import(`@/app/api/${handler.file.replace(/\.ts$/, '')}`)) as Record<
        string,
        (req: Request, ctx?: unknown) => Promise<Response>
      >;
      const run = mod[handler.method];
      const url = '/api/' + handler.file.replace(/\/?route\.ts$/, '').replace(/\[(\w+)\]/g, 'x');
      const context = { params: Promise.resolve({ id: 'x' }) };
      const call = (cookie: string | null) =>
        run(request(url, { method: handler.method, cookie, body: handler.method === 'GET' ? undefined : {} }), context);

      expect((await call(null)).status).toBe(401);
      expect((await call('orthoai_session=not-a-real-token')).status).toBe(401);
      for (const role of ROLES.filter(r => !handler.roles.includes(r))) {
        const response = await call(accounts[role].cookie);
        expect(response.status, `${role} on ${handler.method} ${handler.file}`).toBe(403);
      }
    }
  );
});

describe('R1-52: the role map', () => {
  const rolesOf = (method: string, file: string) =>
    handlersOf(file).handlers.find(h => h.method === method)!.roles;

  it('lets only the operator approve lessons or run the learning round', () => {
    expect(rolesOf('POST', 'lessons/route.ts')).toEqual(['operator']);
    expect(rolesOf('POST', 'lessons/run/route.ts')).toEqual(['operator']);
    expect(rolesOf('GET', 'lessons/route.ts').sort()).toEqual(['operator', 'reviewer']);
  });

  it('keeps the reviewer out of every patient, chat, imaging and knowledge route (Q14, R1-53)', () => {
    for (const file of guardedFiles) {
      if (file.startsWith('lessons/') || file.startsWith('auth/')) continue;
      for (const handler of handlersOf(file).handlers) {
        expect(handler.roles, `${handler.method} ${file}`).not.toContain('reviewer');
      }
    }
  });

  it('keeps the dl-codegen routes operator-only', () => {
    expect(rolesOf('POST', 'dl-codegen/train/route.ts')).toEqual(['operator']);
    expect(rolesOf('POST', 'dl-codegen/predict/route.ts')).toEqual(['operator']);
  });
});
