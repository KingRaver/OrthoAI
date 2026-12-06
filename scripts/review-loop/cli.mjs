#!/usr/bin/env node
/**
 * review-loop CLI. Loads the TypeScript through jiti, like the benchmark scripts.
 * It never calls git, a model or the network. See guides/REVIEW_LOOP.md.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import createJiti from 'jiti';

const here = path.dirname(fileURLToPath(import.meta.url));
const jiti = createJiti(import.meta.url);
const load = (rel) => jiti(path.join(here, rel));

const args = process.argv.slice(2);
const command = args[0];
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] !== undefined && !args[i + 1].startsWith('--') ? args[i + 1] : fallback;
};
const has = (name) => args.includes(`--${name}`);
const need = (name) => {
  const v = flag(name);
  if (v === undefined) {
    console.error(`missing --${name}`);
    process.exit(2);
  }
  return v;
};
const out = (value) => console.log(typeof value === 'string' ? value : JSON.stringify(value, null, 2));

async function main() {
  const { JOBS } = load('jobs/index.ts');
  const { Run } = load('run.ts');
  const engine = load('engine.ts');
  const commands = load('commands.ts');
  const { pendingPrompts, REVIEWER_MODELS } = load('runners/session.ts');
  const jobName = flag('job', 'refine-cases');
  const job = JOBS[jobName];
  if (!job) throw new Error(`unknown job ${jobName}; known: ${Object.keys(JOBS).join(', ')}`);

  if (command === 'lint') {
    const file = flag('file', path.join(here, '../../app/lib/benchmarks/clinicalReasoning/cases.v2.draft.json'));
    const findings = job.checks(JSON.parse(fs.readFileSync(file, 'utf8')));
    const errors = findings.filter((f) => f.severity === 'error');
    out({ errors: errors.length, warnings: findings.length - errors.length });
    for (const f of errors) console.log(`error ${f.itemId ?? '-'} ${f.code}: ${f.message}`);
    process.exit(errors.length > 0 ? 1 : 0);
  }

  const runDir = need('run');
  const target = flag('target') ? path.resolve(flag('target')) : undefined;
  const run = new Run(runDir, target ? [target] : []);
  const ctx = () => {
    const state = run.loadState();
    if (!state) throw new Error('run not started: use `start` first');
    return { run, job, targetFile: state.target, auditSeed: Number(flag('seed', '1')) };
  };

  switch (command) {
    case 'start': {
      if (!target) throw new Error('--target required');
      const state = engine.startRun({ run, job, targetFile: target, auditSeed: 1 }, { maxRounds: Number(flag('max-rounds', '3')), maxAgentCalls: Number(flag('max-calls', '200')) });
      if (has('uncalibrated')) commands.attachCalibration(run, { briefHash: '', notTrusted: [], safetyOk: false }, true);
      out(state);
      break;
    }
    case 'calibrate-prepare':
      out(commands.calibratePrepare(job, path.resolve(need('source')), run, { seed: Number(flag('seed', '1')), plantsPerType: Number(flag('plants', '3')), cleanCount: Number(flag('clean', '12')) }));
      break;
    case 'calibrate-score': {
      const report = commands.calibrateScore(job, run);
      out(report);
      break;
    }
    case 'attach-calibration': {
      const report = JSON.parse(fs.readFileSync(path.join(path.resolve(need('from')), 'calibration-report.json'), 'utf8'));
      commands.attachCalibration(run, report);
      out('attached');
      break;
    }
    case 'prepare':
      out(engine.prepare(ctx()));
      break;
    case 'pending':
      out({ models: REVIEWER_MODELS, pending: pendingPrompts(run, run.loadState().round) });
      break;
    case 'ingest':
      out(engine.ingest(ctx(), need('kind'), fs.readFileSync(path.resolve(need('reply')), 'utf8')));
      break;
    case 'cross':
      out(engine.writeCrossChecks(ctx()));
      break;
    case 'decide':
      out(engine.decideRound(ctx()).map((d) => ({ key: d.key, outcome: d.outcome, reason: d.reason })));
      break;
    case 'apply': {
      const result = engine.applyRound(ctx());
      out({ applied: result.applied, skipped: result.skipped });
      break;
    }
    case 'audit':
      out(engine.writeAudit(ctx()));
      break;
    case 'finish':
      out(engine.finishAudit(ctx(), JSON.parse(fs.readFileSync(path.resolve(need('verdicts')), 'utf8'))));
      break;
    case 'status':
      out(run.loadState());
      break;
    default:
      console.error('commands: lint, start, calibrate-prepare, calibrate-score, attach-calibration, prepare, pending, ingest, cross, decide, apply, audit, finish, status');
      process.exit(2);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
