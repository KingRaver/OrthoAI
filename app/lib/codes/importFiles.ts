// R02-M6: reading the code files an operator downloads.

import type { ICD10Input } from './types';

/**
 * The ICD-10-CM "order" file that CMS publishes (`icd10cm_order_YYYY.txt`, public domain).
 * Fixed width: order number (columns 1-5), code (7-13), 1 for a billable code and 0 for a heading
 * (15), short description (17-76), long description (78 on).
 */
export function parseIcd10OrderFile(text: string): ICD10Input[] {
  const codes: ICD10Input[] = [];
  text.split(/\r?\n/).forEach((line, index) => {
    if (!line.trim()) return;
    // Most codes are a letter then a digit; the 2026 set added some that start with two letters (QA0).
    if (!/^\d{5} [A-Z][0-9A-Z]{2}[0-9A-Z ]{4} [01] /.test(line)) {
      throw new Error(`Line ${index + 1} is not in the CMS order file format. Use icd10cm_order_YYYY.txt.`);
    }
    const bare = line.slice(6, 13).trim();
    codes.push({
      // Written the usual way: M17.11, not M1711.
      code: bare.length > 3 ? `${bare.slice(0, 3)}.${bare.slice(3)}` : bare,
      short_description: line.slice(16, 76).trim(),
      long_description: line.slice(77).trim() || null,
      category: bare.slice(0, 3),
      is_billable: line[14] === '1',
    });
  });
  return codes;
}
