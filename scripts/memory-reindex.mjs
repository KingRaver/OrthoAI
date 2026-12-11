#!/usr/bin/env node
// R02-M5: rebuild the Chroma collection from SQLite.
//
//   npm run memory:reindex
//
// Needs Chroma and the embedding server running, and the data folder mounted. Stop the app first.
// It replaces the collection, so a search made while it runs sees only what has been written so far.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import createJiti from 'jiti';
import { assertEncryptedPath } from '../app/lib/system/encryptedPaths.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);

try {
  // Same rule as the app: the database is opened only from the encrypted data folder.
  const env = { ...process.env, ORTHOAI_REQUIRE_ENCRYPTED_DATA: process.env.ORTHOAI_REQUIRE_ENCRYPTED_DATA ?? 'true' };
  assertEncryptedPath(path.resolve(process.env.MEMORY_DB_PATH || path.join(root, '.data', 'orthoai.db')), { repoDir: root, env });

  const jiti = createJiti(import.meta.url, { alias: { '@': root } });
  const { reindexMemory } = jiti(path.join(root, 'app/lib/memory/reindex.ts'));
  const report = await reindexMemory();
  console.log(
    `Rebuilt: ${report.messages} messages, ${report.summaries} summaries, ${report.profiles} profiles, ` +
      `${report.knowledgeChunks} knowledge chunks. Failed: ${report.failed}.`
  );
  process.exit(report.failed > 0 ? 1 : 0);
} catch (error) {
  console.error(`Reindex failed: ${error instanceof Error ? error.message : error}`);
  process.exit(1);
}
