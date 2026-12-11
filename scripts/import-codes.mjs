#!/usr/bin/env node
// R02-M6: load medical codes into the local database.
//
//   npm run codes:import -- icd10 <icd10cm_order_YYYY.txt>   from CMS (public domain)
//   npm run codes:import -- cpt <codes.json>                 your own licensed CPT data
//   npm run codes:import -- drugs <drugs.json>               your own formulary
//
// Running it again replaces the codes it has already loaded; a drug whose name is already there is skipped.
// guides/SETUP.md, "Medical codes", says where to get each file and what the JSON looks like.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import createJiti from 'jiti';
import { assertEncryptedPath } from '../app/lib/system/encryptedPaths.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [kind, file] = process.argv.slice(2);

if (!['icd10', 'cpt', 'drugs'].includes(kind) || !file) {
  console.error('Usage: npm run codes:import -- icd10|cpt|drugs <file>');
  process.exit(2);
}

try {
  const text = fs.readFileSync(path.resolve(file), 'utf8');
  process.chdir(root);
  const env = { ...process.env, ORTHOAI_REQUIRE_ENCRYPTED_DATA: process.env.ORTHOAI_REQUIRE_ENCRYPTED_DATA ?? 'true' };
  assertEncryptedPath(path.resolve(process.env.MEMORY_DB_PATH || path.join(root, '.data', 'orthoai.db')), { repoDir: root, env });

  const jiti = createJiti(import.meta.url, { alias: { '@': root } });
  const load = file => jiti(path.join(root, file));
  await load('app/lib/memory/storage/index.ts').initializeStorage();
  const codes = load('app/lib/codes/index.ts').getCodeLookupManager();
  const schemas = load('app/lib/http/schemas.ts');

  /** The JSON files hold a plain list; it is checked the same way as an API request. */
  const list = (schema, key) => {
    const result = schema.safeParse({ [key]: JSON.parse(text) });
    if (result.success) return result.data[key];
    const issue = result.error.issues[0];
    throw new Error(`${issue.path.join('.')}: ${issue.message}`);
  };

  if (kind === 'icd10') {
    const parsed = load('app/lib/codes/importFiles.ts').parseIcd10OrderFile(text);
    console.log(`Imported ${codes.bulkAddICD10(parsed)} ICD-10-CM codes.`);
  } else if (kind === 'cpt') {
    console.log(`Imported ${codes.bulkAddCPT(list(schemas.cptRequest, 'codes'))} CPT codes.`);
  } else {
    const drugs = list(schemas.drugsRequest, 'drugs');
    const fresh = drugs.filter(drug => !codes.getDrugByName(drug.name));
    console.log(`Imported ${codes.bulkAddDrugs(fresh)} drugs. Skipped ${drugs.length - fresh.length} already there.`);
  }
} catch (error) {
  console.error(`Import failed: ${error instanceof Error ? error.message : error}`);
  process.exit(1);
}
