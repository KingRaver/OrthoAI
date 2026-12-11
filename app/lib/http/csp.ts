// R02-L1: the Content-Security-Policy. The browser loads scripts, data and media only from this app,
// so nothing shown on a page can send patient data to another address.

/**
 * `nonce` is new for every request; Next puts it on its own inline scripts, and no other inline script
 * runs. `blob:` scripts and media are the voice recorder's audio worklet and the spoken replies.
 * Inline styles are allowed because React writes them. `next dev` also needs eval.
 */
export function contentSecurityPolicy(nonce: string, development = process.env.NODE_ENV === 'development'): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' blob:${development ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    "font-src 'self'",
    "connect-src 'self'",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}
