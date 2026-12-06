/** Calibration commands, kept out of cli.mjs so they can be tested. */
import fs from 'fs';
import path from 'path';
import { buildCalibrationSet, scoreCalibration, type CalibrationReport, type PlantRecord } from './calibrate';
import { ReplySchema, type Change } from './core';
import { prepare, readDoc, serializeDoc, startRun } from './engine';
import type { Job } from './job';
import { Run, sha256 } from './run';

export interface CalibrateOptions {
  seed: number;
  plantsPerType: number;
  cleanCount: number;
}

/** Builds the calibration copy inside the run folder and writes the reviewer prompts for it. The real target is only read. */
export function calibratePrepare<Doc>(job: Job<Doc>, sourceFile: string, run: Run, options: CalibrateOptions) {
  const source = job.calibration.sourceOf(readDoc<Doc>(sourceFile));
  const set = buildCalibrationSet(source, job, { ...options, idPrefix: job.calibration.idPrefix, setId: job.calibration.setId });
  const docFile = path.join(run.runDir, 'calibration-doc.json');
  run.write(docFile, serializeDoc(set.doc));
  run.write(path.join(run.runDir, 'plants.json'), JSON.stringify({ plants: set.plants, cleanIds: set.cleanIds }, null, 2));
  run.write(path.join(run.runDir, 'calibration-original.json'), serializeDoc(set.originalDoc));
  const ctx = { run, job, targetFile: docFile, auditSeed: options.seed };
  startRun(ctx, { maxRounds: 1, maxAgentCalls: 500 });
  const prompts = prepare(ctx);
  return { docFile, plants: set.plants.length, clean: set.cleanIds.length, prompts: prompts.files.length };
}

/** Scores every reply ingested into the calibration run. Writes calibration-report.json next to it. */
export function calibrateScore<Doc>(job: Job<Doc>, run: Run): CalibrationReport & { briefHash: string; safetyOk: boolean } {
  const docFile = path.join(run.runDir, 'calibration-doc.json');
  const meta = JSON.parse(fs.readFileSync(path.join(run.runDir, 'plants.json'), 'utf8')) as { plants: PlantRecord[]; cleanIds: string[] };
  const doc = readDoc<Doc>(docFile);
  const originalDoc = readDoc<Doc>(path.join(run.runDir, 'calibration-original.json'));
  const replyDir = path.join(run.roundDir(1), 'replies');
  const proposals: Change[] = fs.existsSync(replyDir)
    ? fs
        .readdirSync(replyDir)
        .filter((n) => n.endsWith('-propose.json'))
        .flatMap((n) => ReplySchema.parse(JSON.parse(fs.readFileSync(path.join(replyDir, n), 'utf8'))).changes)
    : [];
  const report = scoreCalibration({ doc, originalDoc, plants: meta.plants, cleanIds: meta.cleanIds }, job, proposals);
  const safetyTypes = new Set(job.catalogue.filter((t) => t.safety).map((t) => t.id));
  const safetyOk = report.perType.filter((t) => safetyTypes.has(t.typeId)).every((t) => t.passed);
  const full = { ...report, briefHash: sha256(job.reviewerBrief), safetyOk };
  run.write(path.join(run.runDir, 'calibration-report.json'), JSON.stringify(full, null, 2));
  return full;
}

/** Copies a passing calibration into the real run's state, so apply is allowed. */
export function attachCalibration(run: Run, report: { briefHash: string; notTrusted: string[]; safetyOk: boolean }, override = false): void {
  const state = run.loadState();
  if (!state) throw new Error('run not started');
  state.calibration = override ? { override: true } : { briefHash: report.briefHash, notTrusted: report.notTrusted, safetyOk: report.safetyOk };
  run.saveState(state);
  run.log({ event: override ? 'calibration-override' : 'calibration-attached', notTrusted: report.notTrusted, safetyOk: report.safetyOk });
}
