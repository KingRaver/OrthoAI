// Shared setup for the REVIEW_01 tests (R1-01).
//
// The tests run real application code against real temporary SQLite databases.
// Only the AI models, the knowledge base and the vector database are replaced.
//
// The app finds its databases and migrations from the current folder, so each
// test file runs inside a temporary folder that holds a link to the real `app`
// folder (for the migrations) and its own empty `.data` folder.

import fs from 'fs';
import os from 'os';
import path from 'path';

export interface Review01Env {
  dir: string;
  cleanup: () => void;
}

export function enterTempApp(prefix = 'orthoai-review01-'): Review01Env {
  const repoRoot = process.cwd();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  fs.symlinkSync(path.join(repoRoot, 'app'), path.join(dir, 'app'), 'dir');
  process.chdir(dir);
  delete process.env.MEMORY_DB_PATH;
  return {
    dir,
    cleanup: () => {
      process.chdir(repoRoot);
      // Remove the link first, never what it points to.
      try {
        fs.unlinkSync(path.join(dir, 'app'));
      } catch {
        // already gone
      }
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** True if `needle` appears in any file under `dir` (the database files). */
export function foundInFiles(dir: string, needle: string): string[] {
  const hits: string[] = [];
  const bytes = Buffer.from(needle);
  const walk = (current: string) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isSymbolicLink()) continue; // never follow the link to the real app folder
      if (entry.isDirectory()) walk(full);
      else if (fs.readFileSync(full).includes(bytes)) hits.push(full);
    }
  };
  walk(dir);
  return hits;
}
