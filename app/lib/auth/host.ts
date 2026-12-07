// R1-52 / R02-C3: the app answers only to this computer's own names, and a request that changes
// something must come from the app's own pages.

const LOOPBACK_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

function extraHosts(): string[] {
  return (process.env.ORTHOAI_ALLOWED_HOSTS || '')
    .split(',')
    .map(value => value.trim().toLowerCase())
    .filter(Boolean);
}

function hostnameOf(host: string): string {
  const lower = host.toLowerCase();
  if (lower.startsWith('[')) return lower.slice(0, lower.indexOf(']') + 1);
  return lower.split(':')[0];
}

/** True when the Host header names this computer (or a name the operator added). */
export function isAllowedHost(host: string | null | undefined): boolean {
  if (!host) return false;
  const lower = host.toLowerCase();
  return LOOPBACK_HOSTNAMES.has(hostnameOf(lower)) || extraHosts().includes(lower) || extraHosts().includes(hostnameOf(lower));
}

export function requestHost(request: Request): string {
  return request.headers.get('host') || new URL(request.url).host;
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Cross-site request check for requests that change something. A browser always sends Origin on a
 * cross-site POST, so a present Origin must name this host. With no Origin (command line, tests),
 * a browser's own "cross-site" marker is still refused. SameSite=Strict on the cookie is the second layer.
 */
export function isSameOriginRequest(request: Request): boolean {
  if (SAFE_METHODS.has(request.method.toUpperCase())) return true;
  const origin = request.headers.get('origin');
  if (origin) {
    try {
      return new URL(origin).host.toLowerCase() === requestHost(request).toLowerCase();
    } catch {
      return false;
    }
  }
  return request.headers.get('sec-fetch-site') !== 'cross-site';
}
