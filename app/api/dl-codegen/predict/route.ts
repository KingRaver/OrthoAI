// app/api/dl-codegen/predict/route.ts
// R1-34: off (HTTP 410) unless ENABLE_DL_CODEGEN=true.
import { requireUser } from '@/app/lib/auth/guard';
import { NextRequest, NextResponse } from 'next/server';
import { isDlCodegenEnabled } from '@/app/lib/dl-codegen/config';
import DLCodeGen from '@/app/lib/dl-codegen';

export async function POST(request: NextRequest) {
  const auth = await requireUser(request, { roles: ['operator'] });
  if (!auth.ok) return auth.response;
  if (!isDlCodegenEnabled()) {
    return NextResponse.json(
      { error: 'DL codegen is disabled in OrthoAI' },
      { status: 410 }
    );
  }

  let body: { prompt?: unknown; context?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Send a JSON body with a "prompt"' }, { status: 400 });
  }
  if (typeof body.prompt !== 'string' || body.prompt.trim() === '') {
    return NextResponse.json({ error: 'Send a JSON body with a "prompt"' }, { status: 400 });
  }
  const context =
    Array.isArray(body.context) && body.context.every((item) => typeof item === 'string')
      ? (body.context as string[])
      : [];

  try {
    const prediction = await DLCodeGen.getInstance().predict(body.prompt, context);
    return NextResponse.json({
      completion: prediction.completion,
      confidence: prediction.confidence,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Prediction failed';
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
