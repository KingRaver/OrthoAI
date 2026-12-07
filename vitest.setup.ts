import '@testing-library/jest-dom/vitest'
import { vi } from 'vitest'

// R1-52: every API route calls requireUser. The route tests written before login call handlers
// directly with no cookie, so by default the guard here lets them in as a test user whose role is the
// first role the route allows. A test file that checks login itself sets
// `globalThis.__REAL_AUTH__ = true` (see __tests__/helpers/auth.ts) and then gets the real guard.
// A test that needs a particular user (R1-53) sets `globalThis.__TEST_USER__`.
// This file is only loaded by vitest; nothing here is in the app.
declare global {
  var __REAL_AUTH__: boolean | undefined
  var __TEST_USER__: { id: string; name: string; role: 'clinician' | 'reviewer' | 'operator' } | undefined
}

vi.mock('@/app/lib/auth/guard', async importOriginal => {
  const actual = await importOriginal<typeof import('@/app/lib/auth/guard')>()
  return {
    ...actual,
    requireUser: async (request: Request, options: { roles: readonly ('clinician' | 'reviewer' | 'operator')[] }) => {
      if (globalThis.__REAL_AUTH__) return actual.requireUser(request, options)
      const user = globalThis.__TEST_USER__ ?? { id: 'test-user', name: 'test-user', role: options.roles[0] }
      if (!options.roles.includes(user.role)) {
        const { NextResponse } = await import('next/server')
        return { ok: false as const, response: NextResponse.json({ error: 'Your role cannot use this.' }, { status: 403 }) }
      }
      return { ok: true as const, user }
    },
  }
})
