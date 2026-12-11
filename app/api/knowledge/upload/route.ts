import { requireUser } from '@/app/lib/auth/guard';
import { NextRequest, NextResponse } from 'next/server';
import { getKnowledgeManager } from '@/app/lib/knowledge';
import { getPdfParser } from '@/app/lib/knowledge/parsers/pdfParser';
import { initializeStorage } from '@/app/lib/memory';
import { getClinicalKnowledgeBase } from '@/app/lib/knowledge/clinicalKnowledgeBase';
import { readLimitedFormData } from '@/app/lib/http/body';
import { maxKnowledgeUploadBytes, MULTIPART_OVERHEAD_BYTES } from '@/app/lib/http/limits.mjs';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const auth = await requireUser(req, { roles: ['clinician'] });
  if (!auth.ok) return auth.response;
  try {
    // R02-M1: refused by its declared size before the body is read.
    const maxBytes = maxKnowledgeUploadBytes();
    const form = await readLimitedFormData(req, maxBytes + MULTIPART_OVERHEAD_BYTES);
    if (!form.ok) return form.response;
    const formData = form.data;

    await initializeStorage();

    const file = formData.get('file') as File | null;
    const title = formData.get('title') as string | null;
    const subspecialty = formData.get('subspecialty') as string | null;
    const diagnosisTags = formData.get('diagnosisTags') as string | null;
    const source = formData.get('source') as string | null;
    const version = formData.get('version') as string | null;
    const publishedAt = formData.get('publishedAt') as string | null;

    if (!file) {
      return NextResponse.json(
        { error: 'No file provided' },
        { status: 400 }
      );
    }

    if (file.size > maxBytes) {
      return NextResponse.json(
        { error: `The file is too large (max ${maxBytes} bytes).` },
        { status: 413 }
      );
    }

    // Check file type
    const fileName = file.name.toLowerCase();
    const mimeType = file.type;
    let extractedText: string;
    let contentType: string;

    if (mimeType === 'application/pdf' || fileName.endsWith('.pdf')) {
      // Parse PDF
      const parser = getPdfParser();
      const buffer = await file.arrayBuffer();
      const result = await parser.parse(buffer);
      extractedText = result.text;
      contentType = 'pdf';
    } else if (
      mimeType === 'text/plain' ||
      fileName.endsWith('.txt') ||
      fileName.endsWith('.md')
    ) {
      // Plain text
      extractedText = await file.text();
      contentType = fileName.endsWith('.md') ? 'markdown' : 'text';
    } else {
      return NextResponse.json(
        { error: `Unsupported file type: ${mimeType || fileName}` },
        { status: 400 }
      );
    }

    if (!extractedText.trim()) {
      return NextResponse.json(
        { error: 'File contains no extractable text' },
        { status: 400 }
      );
    }

    // Parse diagnosis tags
    const tags = diagnosisTags
      ? diagnosisTags.split(',').map(tag => tag.trim()).filter(Boolean)
      : [];

    // Ingest document
    const km = getKnowledgeManager();
    const document = await km.ingestDocument(auth.user.id, {
      title: title || file.name,
      content: extractedText,
      source: source || null,
      version: version || null,
      subspecialty: subspecialty || null,
      diagnosisTags: tags,
      contentType,
      publishedAt: publishedAt || null
    });

    // Keep local cache bounded after large ingest operations.
    void getClinicalKnowledgeBase().enforceStoragePolicy();

    return NextResponse.json({
      document,
      extractedCharacters: extractedText.length,
      message: 'Document uploaded and ingested successfully'
    });
  } catch (error: unknown) {
    console.error('[Knowledge Upload] Error:', error);
    const message = error instanceof Error ? error.message : 'Upload failed';
    return NextResponse.json(
      { error: message },
      { status: 500 }
    );
  }
}
