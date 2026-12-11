// R02-L2: five stores used to keep their own database files beside orthoai.db. Their rows are copied
// into orthoai.db once. The old files are left where they are; the one change made to them is that any
// question text still in learning_patterns.db is blanked, which the app did on every start (R1-40).

import fs from 'fs';
import path from 'path';
import type Database from 'better-sqlite3';
import { assertEncryptedPath } from '@/app/lib/system/dataGuard';

// Parents come before the tables that refer to them.
const LEGACY_STORES = [
  { file: 'strategy_analytics.db', tables: ['strategy_decisions', 'strategy_outcomes'] },
  { file: 'mode_analytics.db', tables: ['mode_interactions'] },
  { file: 'learning_patterns.db', tables: ['conversation_patterns', 'theme_feedback'] },
  { file: 'quality_predictions.db', tables: ['quality_history', 'quality_features'] },
  { file: 'parameter_tuning.db', tables: ['parameter_profiles', 'parameter_experiments'] },
];

/** What to read for a column, where it is not simply the column itself. */
const COPY_AS: Record<string, string> = {
  'theme_feedback.user_message': `''`,
  // A link to a conversation that no longer exists is dropped.
  'strategy_decisions.conversation_id': 'CASE WHEN conversation_id IN (SELECT id FROM main.conversations) THEN conversation_id END',
};

/** An outcome whose decision is gone cannot be kept. */
const ONLY: Record<string, string> = {
  strategy_outcomes: 'WHERE decision_id IN (SELECT id FROM main.strategy_decisions)',
};

function columnsOf(db: Database.Database, schema: 'main' | 'legacy', table: string): string[] {
  return (db.prepare(`PRAGMA ${schema}.table_info(${table})`).all() as Array<{ name: string }>).map(column => column.name);
}

function copyStore(db: Database.Database, tables: string[]): number {
  let copied = 0;
  for (const table of tables) {
    const old = new Set(columnsOf(db, 'legacy', table));
    // An old file may lack a newer column, or the whole table.
    const columns = columnsOf(db, 'main', table).filter(column => old.has(column));
    if (columns.length === 0) continue;
    const values = columns.map(column => COPY_AS[`${table}.${column}`] ?? column);
    copied += db.prepare(
      `INSERT OR IGNORE INTO main.${table} (${columns.join(', ')}) SELECT ${values.join(', ')} FROM legacy.${table} ${ONLY[table] ?? ''}`
    ).run().changes;
  }
  return copied;
}

/**
 * Copies every old store found in `dataDir` that has not been copied yet. A file that cannot be read is
 * reported and tried again at the next start; it does not stop the app.
 */
export function importLegacyStores(db: Database.Database, dataDir: string): void {
  for (const { file, tables } of LEGACY_STORES) {
    const source = path.join(dataDir, file);
    if (!fs.existsSync(source)) continue;
    if (db.prepare(`SELECT 1 FROM imported_stores WHERE file = ?`).get(file)) continue;
    try {
      db.prepare(`ATTACH DATABASE ? AS legacy`).run(assertEncryptedPath(source));
      try {
        const rows = db.transaction(() => {
          const copied = copyStore(db, tables);
          if (columnsOf(db, 'legacy', 'theme_feedback').includes('user_message')) {
            db.pragma('legacy.secure_delete = ON');
            db.prepare(`UPDATE legacy.theme_feedback SET user_message = '' WHERE user_message <> ''`).run();
          }
          db.prepare(`INSERT INTO imported_stores (file, imported_at, rows_copied) VALUES (?, ?, ?)`)
            .run(file, new Date().toISOString(), copied);
          return copied;
        })();
        console.log(`[SQLite] Copied ${rows} rows from ${file} into the main database. The old file is no longer used.`);
      } finally {
        db.prepare(`DETACH DATABASE legacy`).run();
      }
    } catch (error) {
      console.warn(`[SQLite] Could not copy ${file}; it will be tried again at the next start:`, error);
    }
  }
}
