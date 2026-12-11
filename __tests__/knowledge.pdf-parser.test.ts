// @vitest-environment node
//
// A real PDF goes through the real parser. Every PDF upload used to fail here.

import { describe, expect, it } from 'vitest';
import { getPdfParser } from '@/app/lib/knowledge/parsers/pdfParser';

/** The smallest one-page PDF that holds a line of text. */
function pdfWith(line: string): ArrayBuffer {
  const content = `BT /F1 12 Tf 72 720 Td (${line}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((body, i) => {
    const offset = pdf.length;
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return offset;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(pdf).buffer as ArrayBuffer;
}

describe('PDF parser', () => {
  it('reads the text and page count of a PDF', async () => {
    const result = await getPdfParser().parse(pdfWith('Ankle sprain rehabilitation protocol.'));
    expect(result.text).toContain('Ankle sprain rehabilitation protocol.');
    expect(result.metadata.pageCount).toBe(1);
  });
});
