// @vitest-environment node
//
// REVIEW_02 R02-L1: the security headers.

import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import nextConfig from '@/next.config';
import { proxy } from '@/proxy';

const get = (path: string, cookie = '') =>
  proxy(new NextRequest(`http://localhost:3000${path}`, { headers: { host: 'localhost:3000', cookie } }));
const policyOf = (response: Response) => response.headers.get('content-security-policy') ?? '';
const nonceOf = (policy: string) => policy.match(/'nonce-([^']+)'/)?.[1];

describe('REVIEW_02 R02-L1: security headers', () => {
  it('sends Referrer-Policy and Permissions-Policy, and not the deprecated X-XSS-Protection', async () => {
    const rules = await nextConfig.headers!();
    const everywhere = rules.find(rule => rule.source === '/:path*')!.headers;
    const sent = Object.fromEntries(everywhere.map(header => [header.key, header.value]));
    expect(sent['Referrer-Policy']).toBe('no-referrer');
    expect(sent['Permissions-Policy']).toBe('microphone=(self), camera=(), geolocation=()');
    expect(sent['X-Content-Type-Options']).toBe('nosniff');
    expect(sent['X-Frame-Options']).toBe('DENY');
    expect(JSON.stringify(rules)).not.toContain('X-XSS-Protection');
  });

  it('sends a Content-Security-Policy that keeps everything on this app', () => {
    for (const response of [get('/login'), get('/', 'orthoai_session=anything')]) {
      const policy = policyOf(response);
      expect(policy).toContain("default-src 'self'");
      expect(policy).toContain("connect-src 'self'");
      expect(policy).toContain("img-src 'self' data: blob:");
      expect(policy).toContain("object-src 'none'");
      expect(policy).toContain("frame-ancestors 'none'");
      // No inline script without the nonce, no eval outside development, no other hosts.
      const scripts = policy.split('; ').find(part => part.startsWith('script-src'))!;
      expect(scripts).not.toContain('unsafe-inline');
      expect(scripts).not.toContain('unsafe-eval');
      expect(policy).not.toMatch(/https?:|\*/);
    }
  });

  it('uses a new nonce for every request and hands it to the renderer', () => {
    const first = get('/login');
    const second = get('/login');
    expect(nonceOf(policyOf(first))).toBeTruthy();
    expect(nonceOf(policyOf(first))).not.toBe(nonceOf(policyOf(second)));
    // Next takes the nonce for its scripts from the request header the proxy passes on.
    expect(first.headers.get('x-middleware-request-content-security-policy')).toBe(policyOf(first));
  });
});
