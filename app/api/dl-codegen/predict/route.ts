// app/api/dl-codegen/predict/route.ts
// R1-34: off (HTTP 410) unless ENABLE_DL_CODEGEN=true.
import { requireUser } from '@/app/lib/auth/guard';
import { NextRequest, NextResponse } from 'next/server';
import { isDlCodegenEnabled } from '@/app/lib/dl-codegen/config';
import DLCodeGen from '@/app/lib/dl-codegen';
import { readJsonBody } from '@/app/lib/http/body';
import { predictRequest } from '@/app/lib/http/schemas';

export async function POST(request: NextRequest) {
  const auth = await requireUser(request, { roles: ['operator'] });
  if (!auth.ok) return auth.response;
  if (!isDlCodegenEnabled()) {
    return NextResponse.json(
      { error: 'DL codegen is disabled in OrthoAI' },
      { status: 410 }
    );
  }

  const parsed = await readJsonBody(request, predictRequest);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  const context = body.context ?? [];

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
