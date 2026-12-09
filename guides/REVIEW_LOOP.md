# Review loop (build-time tool)

A development tool for fast, measured iteration on test material (benchmark cases, graded outputs, adversarial inputs). It is **not** the app's learning loop (`specs/PRIVATE_LEARNING.md` section 8) and never ships with the app.

Code: `scripts/review-loop/`. Run it with `npm run review-loop -- <command> --run <folder> ...`. Fixed checks for case files: `npm run benchmark:cases:lint`.

## What it does

Two independent Claude reviewers (A: Opus 5.5, B: Sonnet 5.5; set in `runners/session.ts`; never the local candidate models, never Fable, which costs extra) check every item and propose changes as JSON. The scripts, not the prompts, enforce these rules:

- Both reviewers proposed a change, or the other accepted it in a cross-check: it is applied.
- A change that only adds a red flag needs one reviewer. Removing or replacing a red flag needs both.
- Anything else without agreement is left unchanged and logged.
- A change is applied only if its old text is really there and the job's fixed checks (`caseLint`) report no NEW error afterwards.
- Every change is logged in `audit.jsonl` with the file's hash before and after, and each round saves the file first (`round-NN/before.json`).
- The audit needs exactly one verdict for each entry on the audit list. `finish` refuses an empty, incomplete, duplicate or unknown verdict set and leaves the run waiting for the audit (R1-67).
- A stopped run stays stopped. `ingest`, `cross`, `decide`, `apply`, `audit` and `prepare` all refuse it, so nothing reopens a round whose changes the stop took back (R1-67).
- Calibration credits a reviewer only for a change that applies exactly to the planted copy, introduces no new fixed-check error, and corrects the planted defect: the planted text is gone from its field, or, for a removed red flag, is back. Touching the planted path, or mentioning the planted text, earns nothing (R1-67).
- The loop writes only the files given as `--target` and its own run folder. It never commits, pushes or changes settings.
- **Point `--target` at a copy outside the repo.** What `apply` writes there are proposals; they go into the repo's test material only when the operator says so (as for the first run, M27).

## Steps (session runner)

1. `start` a run with `--target` (use a copy outside the repo) and limits.
2. **Calibrate first:** `calibrate-prepare` plants known errors into copies of different source items. Run the reviewers on the prompts, `ingest` each reply, `calibrate-score`, then `attach-calibration --from <calibration run>`. `apply` refuses without a calibration made with the same reviewer brief, and when a safety error type missed its pass mark.
3. `prepare` writes one prompt per reviewer and batch. Launch the reviewers (read-only subagents), save each reply as a file and `ingest --kind propose` it. A reply that breaks the schema is refused and logged.
4. `cross` writes cross-check prompts for changes only one reviewer proposed; `ingest --kind cross` the verdicts.
5. `decide`, then `apply`, then `audit` writes the list the operator checks: every safety, diagnosis and mode change, plus a seeded 15% sample of the rest (at least 10).
6. `finish --verdicts <file>` (one verdict per audit entry, as `{"key", "ok", "safetyError"}`): any safety error, or 2 wrong changes, reverts the round from its saved copy and stops the run.

## Adding a job

Write a `Job` (`job.ts`): how to find items, fixed checks, the decision policy (what is safety, what only adds protection), an error catalogue with pass marks written down before the first run, and the reviewer brief. Register it in `jobs/index.ts`. `refine-cases` is the first job.

## Limits

- Calibration sample sizes are small; the planted errors are easier than real ones. The operator's audit is the backstop.
- The unattended runner (`runners/unattended.ts`) is an interface only. It must not be built before there is a sandbox on a separate copy of the repo, a settings file without hooks or MCP servers (headless mode loads them without asking), network limited to the model API, and a spending cap.
- Output is Q14 tier 1 only. It is never clinician review.
