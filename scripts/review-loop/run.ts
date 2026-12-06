/**
 * Run folder: state, audit log, per-round copies, and the write allowlist.
 * The engine never writes a path that is not on the allowlist or inside the run folder.
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

export interface RunState {
  job: string;
  target: string;
  round: number;
  status: 'new' | 'prepared' | 'ingested' | 'decided' | 'applied' | 'audit-pending' | 'done' | 'stopped';
  agentCalls: number;
  maxRounds: number;
  maxAgentCalls: number;
  /** Replies already ingested this round, so a resumed run skips finished work. */
  repliesDone: string[];
  stoppedBecause?: string;
  /** Set by `calibrate-score`. apply refuses without it, or with a brief that changed since. `override` = run not calibrated, audit everything. */
  calibration?: { briefHash: string; notTrusted: string[]; safetyOk: boolean } | { override: true };
}

export function sha256(text: string): string {
  return crypto.createHash('sha256').update(text).digest('hex');
}

export class WriteRefused extends Error {}

export class Run {
  readonly stateFile: string;
  readonly auditFile: string;
  private readonly allowed: string[];

  constructor(
    readonly runDir: string,
    /** Absolute paths of the only files outside the run folder this run may write. */
    allowedWrites: string[],
  ) {
    fs.mkdirSync(runDir, { recursive: true });
    this.runDir = fs.realpathSync(runDir);
    this.stateFile = path.join(this.runDir, 'state.json');
    this.auditFile = path.join(this.runDir, 'audit.jsonl');
    this.allowed = allowedWrites.map((file) => this.canonical(file));
  }

  private canonical(file: string): string {
    const resolved = path.resolve(file);
    const dir = fs.existsSync(path.dirname(resolved)) ? fs.realpathSync(path.dirname(resolved)) : path.dirname(resolved);
    return path.join(dir, path.basename(resolved));
  }

  /** Throws unless the path is on the allowlist or inside the run folder, and is not a symlink. */
  assertWritable(file: string): string {
    const canonical = this.canonical(file);
    const inRun = canonical === this.runDir || canonical.startsWith(this.runDir + path.sep);
    if (!inRun && !this.allowed.includes(canonical)) {
      throw new WriteRefused(`write refused: ${canonical} is not on the allowlist`);
    }
    if (fs.existsSync(canonical) && fs.lstatSync(canonical).isSymbolicLink()) {
      throw new WriteRefused(`write refused: ${canonical} is a symlink`);
    }
    return canonical;
  }

  /** Atomic write (temp file, then rename) through the allowlist. */
  write(file: string, content: string): void {
    const canonical = this.assertWritable(file);
    fs.mkdirSync(path.dirname(canonical), { recursive: true });
    const temp = `${canonical}.tmp-${process.pid}`;
    fs.writeFileSync(temp, content);
    fs.renameSync(temp, canonical);
  }

  loadState(): RunState | null {
    return fs.existsSync(this.stateFile) ? (JSON.parse(fs.readFileSync(this.stateFile, 'utf8')) as RunState) : null;
  }

  saveState(state: RunState): void {
    this.write(this.stateFile, JSON.stringify(state, null, 2));
  }

  log(entry: Record<string, unknown>): void {
    this.assertWritable(this.auditFile);
    fs.appendFileSync(this.auditFile, `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`);
  }

  roundDir(round: number): string {
    return path.join(this.runDir, `round-${String(round).padStart(2, '0')}`);
  }

  /** Saves the target file as it is before this round changes it. */
  backupTarget(target: string, round: number): string {
    const copy = path.join(this.roundDir(round), 'before.json');
    this.write(copy, fs.readFileSync(target, 'utf8'));
    return copy;
  }

  /** Restores the target file from this round's saved copy. */
  revertTarget(target: string, round: number): void {
    const copy = path.join(this.roundDir(round), 'before.json');
    if (!fs.existsSync(copy)) throw new Error(`no saved copy for round ${round}`);
    this.write(target, fs.readFileSync(copy, 'utf8'));
  }
}
