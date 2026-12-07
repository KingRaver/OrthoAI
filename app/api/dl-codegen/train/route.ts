// app/api/dl-codegen/train/route.ts
// R1-34: off (HTTP 410) unless ENABLE_DL_CODEGEN=true. When on, trains on this project's own source files
// and reports accuracy on held-out files next to a plain baseline.
import { requireUser } from '@/app/lib/auth/guard';
import { NextResponse } from 'next/server';
import { isDlCodegenEnabled } from '@/app/lib/dl-codegen/config';
import DLCodeGen from '@/app/lib/dl-codegen';

export async function POST(request: Request) {
  const auth = await requireUser(request, { roles: ['operator'] });
  if (!auth.ok) return auth.response;
  if (!isDlCodegenEnabled()) {
    return NextResponse.json(
      { error: 'DL codegen is disabled in OrthoAI' },
      { status: 410 }
    );
  }

  try {
    const result = await DLCodeGen.getInstance().train();
    return NextResponse.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Training failed';
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
