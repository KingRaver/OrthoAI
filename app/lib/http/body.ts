// R02-M1: request bodies are checked before a route uses them, and large uploads are
// refused before they are read.

import { NextResponse } from 'next/server';
import type { z } from 'zod';

export type Parsed<T> = { ok: true; data: T } | { ok: false; response: NextResponse };

function refuse(status: 400 | 413, error: string, extra: Record<string, unknown> = {}) {
  return { ok: false as const, response: NextResponse.json({ error, ...extra }, { status }) };
}

/** Checks an already-read body. `extra` is added to the 400 reply. */
export function parseBody<S extends z.ZodType>(
  value: unknown,
  schema: S,
  extra: Record<string, unknown> = {}
): Parsed<z.output<S>> {
  const result = schema.safeParse(value);
  if (result.success) return { ok: true, data: result.data };
  const issue = result.error.issues[0];
  const field = issue.path.join('.');
  // The schemas write their own messages; the library's default ones need the field name.
  const message = field && issue.message.startsWith('Invalid') ? `${field}: ${issue.message}` : issue.message;
  return refuse(400, message, extra);
}

export async function readJsonBody<S extends z.ZodType>(request: Request, schema: S): Promise<Parsed<z.output<S>>> {
  let value: unknown;
  try {
    value = await request.json();
  } catch {
    return refuse(400, 'The request body must be JSON.');
  }
  return parseBody(value, schema);
}

/**
 * The body, up to `maxBytes`. A declared length over the limit is refused before a byte is read.
 * A body with no declared length is stopped as soon as it passes the limit.
 */
export async function readLimitedBody(request: Request, maxBytes: number): Promise<Parsed<Uint8Array<ArrayBuffer>>> {
  const tooLarge = () => refuse(413, `The upload is too large (max ${maxBytes} bytes).`);
  if (Number(request.headers.get('content-length')) > maxBytes) return tooLarge();

  const parts: Uint8Array[] = [];
  let total = 0;
  const reader = request.body?.getReader();
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      return tooLarge();
    }
    parts.push(value);
  }

  const data = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    data.set(part, offset);
    offset += part.byteLength;
  }
  return { ok: true, data };
}

/** A multipart body read with the same limit. */
export async function readLimitedFormData(request: Request, maxBytes: number): Promise<Parsed<FormData>> {
  const body = await readLimitedBody(request, maxBytes);
  if (!body.ok) return body;
  try {
    const type = request.headers.get('content-type') ?? '';
    return { ok: true, data: await new Response(body.data, { headers: { 'content-type': type } }).formData() };
  } catch {
    return refuse(400, 'The upload could not be read.');
  }
}
