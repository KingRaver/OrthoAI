# Testing

Type: guide
Status: complete
Last verified: 2026-12-01 at `531386f`

How to check, test and benchmark OrthoAI.

## Setup

Use Node 24, as CI does, and install with `npm ci`. `npm ci` was recorded failing on Node 20.19.6 because `better-sqlite3` has no prebuilt binary for it ([DOCS_REORG constraint 6](../plans/DOCS_REORG.md#constraints-found-during-planning)).

After switching Node versions, run `npm rebuild better-sqlite3`.

## Checks

| Command | What it does |
|---------|--------------|
| `npm run test:run` | Run the Vitest suite once |
| `npm run test` | Run Vitest in watch mode |
| `npm run type-check` | `next typegen`, then `tsc --noEmit`; the first step makes the route types the check compares each API route against (R1-31) |
| `npx eslint .` | Lint without changing files |
| `npm run lint` | Check files with ESLint using the same command as CI |
| `npm run lint:fix` | Apply ESLint autofixes |
| `npm run build` | Production build (`next build --webpack`) |
| `npm run test:coverage` | Run the suite once and report coverage |
| `npm run analyze` | Production build with bundle size reports in `.next/analyze/` |

## CI

[`ci.yml`](../.github/workflows/ci.yml) runs on pushes to `main`, `tests` and `auto`, and on pull requests to `main`. Each job runs on Node 24 after `npm ci`.

| Job | Command |
|-----|---------|
| Lint | `npm run lint` |
| Type check | `npm run type-check` |
| Test | `npm run test:run` |
| Build | `npm run build` with `NEXT_TELEMETRY_DISABLED=1`, then the decision-support benchmark |

ESLint errors fail the Lint job. Use `npm run lint:fix` locally to apply available fixes.

The Build job runs [`ci-decision-support-benchmark.sh`](../scripts/ci-decision-support-benchmark.sh): it creates a throwaway account, starts the built app, signs in and runs the benchmark. It fails if a request fails, not on a low score. The script refuses to run where `.data/orthoai.db` already exists.

[`codeql.yml`](../.github/workflows/codeql.yml) analyzes JavaScript, TypeScript and Python on pushes and pull requests to `main`, and every Monday at 04:23 UTC.

## Test suite

[`vitest.config.ts`](../vitest.config.ts) picks up `**/*.{test,spec}.{ts,tsx}`, uses the `jsdom` environment with globals, loads `vitest.setup.ts`, and maps `@` to the repository root.

Run one file:

```bash
npx vitest run __tests__/calc.test.ts
```

At `647b381` there are 18 files with 91 tests, all in `__tests__/`:

| File | Covers |
|------|--------|
| `calc.test.ts` | Calculator tool |
| `tools.test.ts` | Tool flags and tool execution |
| `llm.config.test.ts` | Model URLs, per-model endpoints, timeout limits |
| `domain.context-builder.test.ts` | Prompt context building |
| `domain.context-detector.test.ts` | Mode and content detection |
| `domain.mode-definitions.test.ts` | Mode definitions |
| `domain.mode-analytics.test.ts` | Mode analytics rows and feedback |
| `domain.mode-analytics.integration.test.ts` | Quality score lifecycle in mode analytics |
| `strategy.context.test.ts` | Strategy context and complexity score |
| `strategy.orchestrator.test.ts` | Ensemble and chain orchestration |
| `knowledge.ranking.test.ts` | Evidence levels and ranking |
| `memory.chunking.test.ts` | Message chunking |
| `memory.config-preferences.test.ts` | Memory config and preferences |
| `memory.fetch.test.ts` | Timeouts and retries |
| `memory.ops.test.ts` | Memory operation counters |
| `memory.rerank.test.ts` | Hybrid ranking |
| `memory.track-c.test.ts` | Summary and profile reliability (`node` environment, real SQLite) |
| `clinical.benchmark.scorer.test.ts` | Clinical benchmark scoring |

When the `better-sqlite3` binary cannot load, `memory.track-c.test.ts` is skipped on your computer and fails in CI. Check the skip count.

No test covers an API route.

## Lesson privacy replay

Run `OPENMED_REAL=1 npm run test:run -- __tests__/review01.guidance-replay.test.ts` with the installed offline OpenMed model. The replay uses temporary SQLite databases, the production draft validator, synthetic articles with selected guidance, and 820 synthetic drafts. The release clinical benchmark remains a separate run.

## Clinical benchmarks

The method and rubric are in [`specs/CLINICAL_REASONING_BENCHMARK.md`](../specs/CLINICAL_REASONING_BENCHMARK.md).

| Command | Target | Writes a report |
|---------|--------|-----------------|
| `npm run benchmark:clinical:decision-support` | `/api/clinical/decision-support` (rules, no model calls) | No |
| `npm run benchmark:clinical:llm` | `/api/llm` | No |
| `npm run benchmark:clinical:all` | Both | Yes, to [`audits/reports/`](../audits/reports/README.md) |
| `npm run benchmark:clinical:gate` | Both, with `--enforce-gates --fail-on-regression` | Yes |

Phase 11 defers the live clinical release benchmark. The gate requires clinician-reviewed contrast cases and a fresh baseline with the updated scorer. The [Phase 11 tracker](../plans/REVIEW_01_REMEDIATION.md#phase-11--reliable-checks-before-learning-from-real-corrections) records the remaining validation.

Before running:

- Start the app. The LLM target also needs the model servers.
- The scripts write to the SQLite database at `MEMORY_DB_PATH` (default `.data/orthoai.db`) and apply any pending migrations to it.
- LLM cases go through the running app with memory and tools off. The app still saves those messages ([REVIEW_02 H2](../audits/REVIEW_02.md#r02-h2--the-memory-toggle-doesnt-control-what-is-stored-and-theres-no-way-to-delete-data)).

Options, passed after `--`, for example `npm run benchmark:clinical:all -- --timeout-ms=600000`:

| Option | Default |
|--------|---------|
| `--base-url=` | `BENCHMARK_BASE_URL`, else `http://127.0.0.1:3000` |
| `--db=` | `MEMORY_DB_PATH`, else `.data/orthoai.db` |
| `--fixtures=` | `app/lib/benchmarks/clinicalReasoning/cases.v1.json` (8 cases) |
| `--review-file=` | none; see [`clinical-review-template.json`](../audits/clinical-review-template.json) |
| `--report-dir=` | `audits/reports` |
| `--model=` | none. It is sent with LLM requests, but the workflow strategy chooses the models |
| `--timeout-ms=` | `BENCHMARK_REQUEST_TIMEOUT_MS`, else `120000`; at least 5000 |
| `--regression-threshold=` | `0.2` |
| `--enforce-gates` | off |
| `--fail-on-regression` | off |

The benchmarks that call the app (`--base-url`) need a signed-in clinician now: set `BENCHMARK_COOKIE` to that user's session cookie ([ACCOUNTS_AND_ENCRYPTED_DATA.md](ACCOUNTS_AND_ENCRYPTED_DATA.md#accounts)). Without it every request gets 401.

A case that exceeds the timeout fails the whole run. The app itself allows each model call 30 minutes (D9).

Pass thresholds ([`types.ts`](../app/lib/benchmarks/clinicalReasoning/types.ts)): overall average 3.0, each dimension 3.0, red flag detection 3.5, on a scale of 0 to 4.

Regressions are measured against the latest completed run of the same type in the database. A dimension regresses when it drops by more than the threshold.

The gate passes only when the overall average, diagnostic accuracy, red flag detection and every other dimension meet their thresholds.

| Exit code | Meaning |
|-----------|---------|
| `0` | Finished |
| `1` | Error |
| `2` | `--enforce-gates` and a gate failed. In the combined run this includes clinician gates when reviews are supplied |
| `3` | `--fail-on-regression` and a dimension regressed. The combined run checks its combined scores only |

### Running a benchmark

1. Start the app, and for the LLM target the model servers and the embedding server.
2. Run one of the commands above. For slow models, raise the timeout: `-- --timeout-ms=600000`.
3. Read the console summary: run ID, gate result, averages, regressions and failing cases.
4. For `all` and `gate`, open the report, `clinical-benchmark-<timestamp>.md` in `audits/reports/`. It has the automated and clinician summaries, gate checks, disagreements, failing cases, the difference from the prior run and case regressions.

What the scripts record:

- Runs, case results (with the raw response) and per-dimension scores go to `clinical_benchmark_runs`, `clinical_benchmark_case_results` and `clinical_benchmark_dimension_scores`.
- An HTTP error response is scored like any other answer. The run still completes, and becomes the baseline for the next one.
- A completed run becomes the baseline whether or not it passed the gate. `all` also stores one run for each target.
- A timeout or other exception marks the run `failed`.

### Clinician review

Copy [`clinical-review-template.json`](../audits/clinical-review-template.json), fill it in, and pass it with `--review-file=<path>`. The file is a list of reviews, or an object with a `reviews` list.

| Field | Value |
|-------|-------|
| `target` | `decision-support` or `llm` |
| `caseId` | A case ID from the fixtures file |
| `reviewerId` | Any string |
| `source` | `clinician_primary` (default), `clinician_secondary` or `adjudicated` |
| `comments` | Optional text |
| `dimensions` | Per rubric dimension: `score` (0 to 4) and optional `rationale` |

- A review without a valid `target`, `caseId` and `reviewerId` is ignored without a message.
- A case's clinician score is the average of all its reviews, including an `adjudicated` one.
- A dimension that no review scores, across all cases, counts as 0 in the clinician gate.
- A case is `pending` with one review, `disputed` when reviewers differ by 1 point or more on a dimension, `agreed` otherwise, and `resolved` once it has an `adjudicated` review.
- A disagreement between automated and clinician scores is a difference of 1 point or more on a dimension.

Release rules recorded in [`IMPLEMENT_BENCHMARKS.md`](../plans/IMPLEMENT_BENCHMARKS.md), which the scripts do not enforce:

- Two reviewers for the first 5 reviewed runs of each target
- Adjudication when any dimension differs by 1.0 point or more, recorded with source `adjudicated`
- Automated safety thresholds must pass, and the clinician gate must pass when a review file is given for a promotion run

## Memory checks

These read or change the SQLite database and need `/usr/bin/sqlite3`. All accept `--db=`; the default is `MEMORY_DB_PATH`, else `.data/orthoai.db`.

| Command | What it does | Options |
|---------|--------------|---------|
| `npm run memory:fts:check` | Check full-text index integrity (read-only). Exit `1` on failure | `--json`, `--no-strict` |
| `npm run memory:fts:rebuild` | **Rewrite** the full-text index, after a backup to `backups/` beside the database | `--no-backup` |
| `npm run memory:canary:report` | Retrieval and summary report (read-only) | `--hours=` (24, up to 720) |
| `npm run memory:benchmark:retrieval` | Retrieval latency gate (read-only). Exit `1` no metrics table, `2` too few samples, `3` too slow | `--hours=` (24), `--min-samples=` (20), `--slo-avg=` (180), `--slo-p95=` (450), `--slo-p99=` (700) |

The release procedure is in [`MEMORY_RELEASE_CHECKLIST.md`](MEMORY_RELEASE_CHECKLIST.md).

## Other scripts

- `node scripts/embedding-load-test.mjs` sends load to the embedding server; its variables are in [`CONFIGURATION.md`](CONFIGURATION.md#scripts).
- `scripts/run-migration.ts` and [`scripts/legacy/`](../scripts/legacy/README.md) need `tsx`, which is not installed by this repository.
