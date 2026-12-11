// app/api/stt/route.ts
import { requireUser } from '@/app/lib/auth/guard';
import { NextRequest, NextResponse } from 'next/server';
import { getSttService } from '@/app/lib/voice/server/sttService';
import { beginTrackedRequest, isShuttingDown } from '@/app/lib/system/shutdownRegistry';
import { logger } from '@/app/lib/system/logger';
import { readLimitedBody, readLimitedFormData, type Parsed } from '@/app/lib/http/body';
import { maxAudioBytes, MULTIPART_OVERHEAD_BYTES } from '@/app/lib/http/limits.mjs';

export const runtime = 'nodejs';

const DEBUG_METRICS = process.env.DEBUG_METRICS === 'true';
const MAX_AUDIO_BYTES = maxAudioBytes();

// R02-M1: the size limit is applied while the body is read, not after it is all in memory.
async function extractAudioBuffer(req: NextRequest): Promise<Parsed<Buffer>> {
  const contentType = req.headers.get('content-type') || '';

  if (contentType.includes('multipart/form-data')) {
    const form = await readLimitedFormData(req, MAX_AUDIO_BYTES + MULTIPART_OVERHEAD_BYTES);
    if (!form.ok) return form;
    const audioFile = form.data.get('audio');

    if (!(audioFile instanceof Blob)) {
      throw new Error('No audio file provided');
    }

    const arrayBuffer = await audioFile.arrayBuffer();
    return { ok: true, data: Buffer.from(arrayBuffer) };
  }

  const body = await readLimitedBody(req, MAX_AUDIO_BYTES);
  if (!body.ok) return body;
  return { ok: true, data: Buffer.from(body.data) };
}

function classifySttError(errorMessage: string): { status: number; message: string } {
  if (errorMessage.toLowerCase().includes('timeout')) {
    return { status: 408, message: 'Transcription timeout - audio may be too long' };
  }
  if (errorMessage.toLowerCase().includes('no audio')) {
    return { status: 400, message: 'No audio provided' };
  }
  if (
    errorMessage.toLowerCase().includes('whisper.cpp server required') ||
    errorMessage.toLowerCase().includes('whisper server')
  ) {
    return { status: 503, message: errorMessage };
  }
  return { status: 500, message: errorMessage };
}

export async function POST(req: NextRequest) {
  const auth = await requireUser(req, { roles: ['clinician'] });
  if (!auth.ok) return auth.response;
  const completeRequest = beginTrackedRequest();
  const requestStart = Date.now();

  try {
    if (isShuttingDown()) {
      return NextResponse.json(
        { error: 'STT service is shutting down. Please retry shortly.' },
        { status: 503 }
      );
    }

    const audio = await extractAudioBuffer(req);
    if (!audio.ok) return audio.response;
    const audioBuffer = audio.data;

    if (audioBuffer.length === 0) {
      return NextResponse.json(
        { error: 'Audio payload is empty' },
        { status: 400 }
      );
    }

    if (audioBuffer.length > MAX_AUDIO_BYTES) {
      return NextResponse.json(
        { error: `Audio payload too large (max ${MAX_AUDIO_BYTES} bytes)` },
        { status: 413 }
      );
    }

    const result = await getSttService().transcribe(audioBuffer);
    const totalDurationMs = Date.now() - requestStart;

    if (DEBUG_METRICS) {
      logger.info(
        `[Metrics] STT ${result.backend} duration: ${result.durationMs}ms (total ${totalDurationMs}ms, bytes ${audioBuffer.length})`
      );
    }

    return NextResponse.json({
      success: true,
      text: result.text,
      language: result.language,
      confidence: result.confidence,
      segments: result.segments,
      duration: result.durationMs,
      totalDurationMs,
      backend: result.backend,
      message: result.text.length === 0 ? 'No speech detected in audio' : undefined
    });
  } catch (error: unknown) {
    const errorMessage = error instanceof Error ? error.message : 'Unknown STT error';
    logger.error('STT request failed', { error: errorMessage }, 'api-stt');

    const classified = classifySttError(errorMessage);
    return NextResponse.json(
      { error: classified.message },
      { status: classified.status }
    );
  } finally {
    completeRequest();
  }
}
