# DOCS_REORG — Documentation Organization Plan

Type: plan
Status: open
Last verified: 2026-12-01 at `531386f`
Source audit: audits/2026-12-01_DOCS_AUDIT.md

**Goal:** make every document's job obvious from where it lives and what its header says.

**Scope:** the location, labeling, and accuracy of documentation. Code, config, and operator-action findings are listed under "Needs its own plan". The one code edit this plan allows is a path constant that must follow a moved folder (constraint 1).

---

## Rules (adopted at R0)

- Nothing is deleted or archived. Every tracked doc is labeled or listed as "stays".
- Status is shown by a label header, not by sub-folders.
- Each plan owns its own progress. Dependencies are links, not copied summaries.
- Guides, specs and root docs are corrected in place. Plans and audits keep their recorded text; a correction is a dated note citing the finding ID.
- One phase per commit and PR.

## Agreed decisions (operator, 2026-12-01)

| # | Decision |
|---|----------|
| A1 | (Q1) `plans/`, `audits/`, `guides/`, `specs/` and `incidents/` are top-level folders. Private git-ignored files stay in `docs/`. |
| A2 | (Q2) The benchmark reports folder and the clinical review template move to `audits/`, with the one path constant changed in R3. |
| A3 | (Q3) The six non-README docs under `app/lib/` move into the folders. Module `README.md` files stay beside the code. |
| A4 | (Q4) REVIEW_02 progress is tracked in `plans/REVIEW_02_REMEDIATION.md`. The audit keeps its recorded text and gets a pointer. |
| A5 | (Q5) Nothing outside the repository links to files under `docs/` or `app/lib/*.md`. No stubs or redirects are left behind. |
| A6 | The file mapping is approved, and with it the proposed rules below. |
| A7 | `feature/updates` will be deleted and its code is not kept. Its contents are recorded in `research/FEATURE_UPDATES_BRANCH.md`, and `research/` is added to the folders. |

## Folder purposes

| Folder | Holds | Question it answers |
|--------|-------|---------------------|
| `plans/` | Plans, open or closed | What is being built, and what was |
| `audits/` | Audit reports: scope, method, findings with evidence | What was found wrong, and when |
| `guides/` | Setup, operation, runbooks, configuration | How do I run, test, or operate it |
| `specs/` | Normative descriptions of system behavior | What is the system and how must it behave |
| `incidents/` | What went wrong, how it was found, what fixed it | What has gone wrong before |
| `research/` | Reference notes, external studies, idea pools | What did we look at, and what might we use |

Each folder has a `README.md` index. `decisions/` is not created because no tracked doc belongs in it.

## Label header

Goes directly under the H1 title of every labeled file.

```
Type: plan | audit | guide | spec | decision | research | incident
Status: open | complete | complete-with-open-items (<items, or the plan that carries them>) | superseded-by <path>
Last verified: <YYYY-MM-DD> at `<short sha>`
```

Optional: `Source audit:` (plan), `Remediation plan:` (audit), `Completed:` (closed plan or audit).

Files without an H1: in `docs/audits/COMPLIANCE_AUDIT.md` the header goes under the `**Compliance Audit**` line. In `app/lib/memory/INTEGRATION_GUIDE.md` it goes under the first `#` heading, which is on line 2.

---

## Constraints found during planning

Each was verified against `ebc50d8`.

1. **Code writes to a doc folder.** `scripts/lib/clinical-benchmark-core.mjs:27` sets the report directory to `docs/audits/reports`. Moving that folder requires changing the constant in the same commit.
2. **Files that tools and links load by path.** `DISCLAIMER.md` is linked from `.github/ISSUE_TEMPLATE/config.yml:4` and `bug_report.yml:10`; `README.md`, `CHANGELOG.md`, `LICENSE.md` and the PR template stay where they are.
3. **Private docs inside `docs/`.** `docs/STARTUP.md` and `docs/build/` are git-ignored (`.gitignore:77-79`) and the repository is public. They are never moved or added by this plan. Moving them without changing `.gitignore` would make them committable. `docs/` therefore remains on disk.
4. **A local branch edits docs this plan moves.** `git diff --stat main...feature/updates` lists 14 Markdown files, including `docs/TOOLBAR.md`, `docs/MODE_VOTING.md` and `docs/audits/REVIEW_01.md`. REVIEW_02 H1 plans to port from that branch. This plan does not touch the branch; under A7 the operator deletes it, so it does not constrain R3.
5. **Relative links break on a move.** Moved files with links to repoint include `REVIEW_02.md` (the large majority), `OPTIMIZATION_AUDIT.md` (22, already broken), the four voice and memory docs, and `dl-codegen/INTEGRATION.md`.
6. **Test gate.** At baseline `npm run build` and `npx eslint .` fail, and REVIEW_02 C1 records CI as disabled. The gate for each phase is `npm run test:run` (91/91 at baseline) and `npm run type-check`, run locally on Node 20. Do not run `npm run lint`: it rewrites files.
   > **Note 2026-12-01 (operator):** run the gate on Node 24, as CI does since PR #35. At `8353f6d`, `npm ci` fails on Node 20.19.6: `better-sqlite3` has no prebuilt binary for it, and the source build fails.
7. **No immutable code citers.** `git grep` found no doc paths in migrations, hashed content or governed config. Past `CHANGELOG.md` entries cite old paths and stay as written.
8. **Runtime config.** No phase edits runtime config.
9. **Branch base.** `origin/main` is at `96d3f04` with the same tree as the baseline. Local `main` is behind; start phase branches from `origin/main`.

---

## File mapping

`Action`: **label** = add the header in place; **move** = `git mv` to the new path, then label; **new** = written in R4; **stays** = no header. Statuses are those at labeling time; R5 changes `complete-with-open-items (C-xx)` to `complete` when the task closes.

### Root

| File | Action |
|------|--------|
| `README.md` | stays |
| `CHANGELOG.md` | stays |
| `LICENSE.md` | stays |
| `DISCLAIMER.md` | stays |
| `.github/PULL_REQUEST_TEMPLATE.md` | stays |

### Moves (22 Markdown files and 1 JSON template)

| Current | New path | Type | Status |
|---------|----------|------|--------|
| `docs/SETUP.md` | `guides/SETUP.md` | guide | complete-with-open-items (C-02) |
| `docs/TOOLBAR.md` | `guides/TOOLBAR.md` | guide | complete-with-open-items (C-03) |
| `docs/MODE_VOTING.md` | `guides/MODE_VOTING.md` | guide | complete-with-open-items (C-04) |
| `docs/UNDICI_TIMEOUT_FIX.md` | `incidents/UNDICI_TIMEOUT_FIX.md` | incident | complete |
| `docs/audits/MEMORY_RELEASE_CHECKLIST.md` | `guides/MEMORY_RELEASE_CHECKLIST.md` | guide | complete-with-open-items (C-06) |
| `docs/audits/CLINICAL_REASONING_BENCHMARK.md` | `specs/CLINICAL_REASONING_BENCHMARK.md` | spec | complete |
| `docs/audits/ROADMAP.md` | `plans/ROADMAP.md` | plan | open |
| `docs/audits/IMPLEMENT_BENCHMARKS.md` | `plans/IMPLEMENT_BENCHMARKS.md` | plan | complete |
| `docs/audits/IMPROVEMENTS.md` | `plans/IMPROVEMENTS.md` | plan | complete |
| `docs/audits/COMPLIANCE_AUDIT.md` | `audits/COMPLIANCE_AUDIT.md` | audit | complete |
| `docs/audits/OPTIMIZATION_AUDIT.md` | `audits/OPTIMIZATION_AUDIT.md` | audit | complete |
| `docs/audits/REVIEW_01.md` | `audits/REVIEW_01.md` | audit | complete-with-open-items (carried by REVIEW_02 H1) |
| `docs/audits/REVIEW_02.md` | `audits/REVIEW_02.md` | audit | complete-with-open-items (R02-C1 to R02-L7; carried by `plans/REVIEW_02_REMEDIATION.md` from R4) |
| `docs/audits/ROADMAP_VERIFICATION.md` | `audits/ROADMAP_VERIFICATION.md` | audit | complete |
| `docs/audits/YAML.md` | `audits/YAML.md` | audit | complete-with-open-items (its three action items) |
| `docs/audits/reports/README.md` | `audits/reports/README.md` | guide | complete |
| `docs/audits/clinical-review-template.json` | `audits/clinical-review-template.json` | — | no header (JSON) |
| `app/lib/memory/INTEGRATION_GUIDE.md` | `guides/MEMORY_INTEGRATION_GUIDE.md` | guide | superseded-by app/lib/memory/README.md |
| `app/lib/memory/FILE_MANIFEST.md` | `guides/MEMORY_FILE_MANIFEST.md` | guide | superseded-by app/lib/memory/README.md |
| `app/lib/voice/QUICK_TEST.md` | `guides/VOICE_QUICK_TEST.md` | guide | superseded-by app/lib/voice/README.md |
| `app/lib/voice/VOICE_OPTIMIZATION.md` | `incidents/VOICE_OPTIMIZATION.md` | incident | superseded-by app/lib/voice/README.md |
| `app/lib/voice/SPEECH_DETECTION_FIX.md` | `incidents/SPEECH_DETECTION_FIX.md` | incident | complete |
| `app/lib/dl-codegen/INTEGRATION.md` | `guides/DL_CODEGEN_INTEGRATION.md` | guide | superseded-by app/lib/dl-codegen/README.md |

After these moves no tracked file remains in `docs/`.

### Docs that stay in place and are labeled (listed in their folder's index)

| File | Type | Status | Listed in |
|------|------|--------|-----------|
| `app/lib/memory/README.md` | spec | complete-with-open-items (C-05) | `specs/README.md` |
| `app/lib/strategy/README.md` | spec | complete-with-open-items (C-08) | `specs/README.md` |
| `app/lib/learning/README.md` | spec | complete-with-open-items (C-09) | `specs/README.md` |
| `app/lib/domain/README.md` | spec | complete-with-open-items (C-10) | `specs/README.md` |
| `app/lib/voice/README.md` | spec | complete-with-open-items (C-11) | `specs/README.md` |
| `app/lib/dl-codegen/README.md` | spec | complete-with-open-items (C-12) | `specs/README.md` |
| `scripts/legacy/README.md` | guide | complete | `guides/README.md` |

### Added after R0, labeled when written

| File | Type | Status | Listed in |
|------|------|--------|-----------|
| `research/FEATURE_UPDATES_BRANCH.md` (A7) | research | complete | `research/README.md` |

Its link to `docs/audits/REVIEW_02.md` is repointed in R3.

### Not documentation or not tracked, untouched

- `app/lib/dl-codegen/requirements.txt`, `public/codesnippets.json`.
- `docs/STARTUP.md`, `docs/build/` (private, constraint 3).

### New files (written in R4)

| Path | Built from |
|------|-----------|
| `guides/CONFIGURATION.md` | Direct inspection of every environment variable read in code; `README.md` §Configuration |
| `guides/TESTING.md` | `package.json` scripts, `.github/workflows/ci.yml`, `__tests__/`, `scripts/benchmark-*.mjs`, `README.md` §Scripts |
| `plans/REVIEW_02_REMEDIATION.md` | The checklist and reconciliation table in `audits/REVIEW_02.md`; H1 notes A7 and links `research/FEATURE_UPDATES_BRANCH.md` |

Extraction copies content forward. The source keeps its text and gets a pointer line.

---

## Phases

Each phase has four gates: **Moves/Writes** done, **References** updated (or recorded as frozen), **Tests** (`npm run test:run` and `npm run type-check` green on Node 20), **Docs** (changelog entry, this file updated).

> **Note 2026-12-01 (operator):** from R1, "Node 20" above reads as Node 24 (constraint 6).

### [x] R0 — Adopt this plan
- [x] Operator answers Q1–Q5.
  - Verified: 2026-12-01, answers recorded as A1–A5.
- [x] Operator approves the file mapping.
  - Verified: 2026-12-01, approval recorded as A6.

### [x] R1 — Folders and indexes
- [x] Create `plans/`, `audits/`, `guides/`, `specs/`, `incidents/`, `research/`, each with a `README.md` index.
  - Verified: 2026-12-01, `guides/`, `specs/` and `incidents/` created (the other three existed); 6 indexes written, each with a label header; all 10 relative links resolve; listed statuses match the 3 labeled docs' headers.
- [x] `plans/README.md`: open first, closed below; name, path, header status only; empty "Frozen references" section.
  - Verified: 2026-12-01, Open lists `DOCS_REORG.md` (open); Closed has no rows; "Frozen references" is empty.
- Gate: 2026-12-01 on Node 24.18.0, clean `npm ci` at `8353f6d` plus the 6 indexes: `npm run test:run` → 18 files, 91/91 passed; `npm run type-check` → exit 0.

### [x] R2 — Label everything in place
- [x] Add the header to the 7 files in "Docs that stay in place". Header only, no other edits.
  - Verified: 2026-12-01, 7 files labeled, 4 lines added to each and none removed; types and statuses match the table; each file is listed in the index the table names. None of the 7 changed between `ebc50d8` and `4162edf`.
  - The header moves later lines down by 4: R3's `app/lib/memory/README.md` line numbers (taken before labeling) are now 94-96, 390, 634 and 822-823.
- Gate: 2026-12-01 on Node 24.18.0, clean `npm ci` at `4162edf` plus the 7 headers: `npm run test:run` → 18 files, 91/91 passed; `npm run type-check` → exit 0.

### [x] R3 — Moves
- [x] `git mv` the 23 files in the move table, one commit; label the 22 Markdown files at their new paths.
  - Verified: 2026-12-01, all 23 files moved to their mapped paths; `git status` shows 23 renames and no stray adds/deletes. Each of the 22 Markdown files got its `Type`/`Status`/`Last verified` header (verbatim Type/Status from the move table) at `5cbffd3`; `COMPLIANCE_AUDIT.md` under `**Compliance Audit**` and `MEMORY_INTEGRATION_GUIDE.md` under its first `#` on line 2, per constraint 9. `clinical-review-template.json` got no header.
- [x] Same commit: set `DEFAULT_REPORT_DIR` in `scripts/lib/clinical-benchmark-core.mjs` to the new reports folder (A2).
  - Verified: 2026-12-01, `DEFAULT_REPORT_DIR` now resolves `audits/reports`; `node --check` passes on the file.
- [x] Update live references: `README.md:191`, `app/lib/memory/README.md` (lines 90-92, 386, 630, 818-819), `app/lib/voice/README.md` (tree and related-docs links), and every relative link inside moved files. Recorded evidence paths in plan and audit text are frozen; clickable links are repointed.
  - Verified: 2026-12-01. `README.md:191` now reads `audits/reports/`. `app/lib/memory/README.md`: tree no longer lists `FILE_MANIFEST.md`/`INTEGRATION_GUIDE.md` (moved out of this directory), checklist reference repointed to `guides/MEMORY_RELEASE_CHECKLIST.md`, and the Integration Guide/File Manifest links repointed to `../../../guides/MEMORY_INTEGRATION_GUIDE.md` and `../../../guides/MEMORY_FILE_MANIFEST.md`. `app/lib/voice/README.md`: tree no longer lists `SPEECH_DETECTION_FIX.md`/`VOICE_OPTIMIZATION.md`, and their related-docs links repointed to `../../../incidents/`. Depth-only link fixes applied inside the moved files themselves: `audits/REVIEW_02.md` (blanket `../../` → `../` for root-anchored links, plus `MODE_VOTING.md` repointed to `../guides/MODE_VOTING.md`), `incidents/VOICE_OPTIMIZATION.md`, `incidents/SPEECH_DETECTION_FIX.md`, `guides/VOICE_QUICK_TEST.md`, `guides/DL_CODEGEN_INTEGRATION.md`. `research/FEATURE_UPDATES_BRANCH.md`'s one live link to `REVIEW_02.md` repointed to `../audits/REVIEW_02.md`. `guides/MEMORY_INTEGRATION_GUIDE.md`'s self-path header comment updated to its new path (not a link, but left stale it would be the only non-frozen stray hit in the sweep below). The 22 evidence links in `audits/OPTIMIZATION_AUDIT.md`, broken before the move (constraint 5), now start `../app/`. `MODE_VOTING.md` itself needed no changes: it only moved between two top-level folders (`docs/` → `guides/`) at the same depth, so its untouched links (`../components/Chat.tsx`, `../README.md`) still resolve correctly; its two links to the never-existing `DASHBOARD.md`/`INFO_FLOW.md` were already broken and stay that way (C-04). A script resolving every relative link in the repo's Markdown reports 236 links with only those 2 broken (24 broken at `5cbffd3`).
- [x] Repoint `Remediation plan` / `Source audit` lines if needed.
  - Verified: 2026-12-01, searched all labeled files (R1 indexes, R2's 7 stay-in-place docs, `plans/DOCS_REORG.md`) for `Remediation plan:`/`Source audit:` lines pointing at a moved path — none found needing repoint. `audits/REVIEW_02.md`'s Status line carries its remediation pointer (`plans/REVIEW_02_REMEDIATION.md`, written in R4) inline, per the move table's Status text.
- [x] Immutable citers left as written and listed under "Frozen references" in `plans/README.md`.
  - Verified: 2026-12-01, `plans/README.md` "Frozen references" now lists `CHANGELOG.md`, the recorded evidence/body text in `audits/COMPLIANCE_AUDIT.md`, `audits/REVIEW_01.md`, `audits/REVIEW_02.md`, `audits/ROADMAP_VERIFICATION.md`, `plans/IMPLEMENT_BENCHMARKS.md`, `plans/IMPROVEMENTS.md`, and `research/FEATURE_UPDATES_BRANCH.md`'s historical record of the deleted branch.
- [x] Sweep with `git grep -n -F` for every old path; zero hits outside frozen ones and this plan's and the audit's text.
  - Verified: 2026-12-01, `git grep -n -F` for all 22 old paths across the repo, excluding `CHANGELOG.md`, this plan, and `audits/2026-12-01_DOCS_AUDIT.md`, returns zero hits outside the files listed under Frozen references above.
- [x] No cross-plan "update plan X in the same commit" rule was found; confirm by search.
  - Verified: 2026-12-01, `git grep -n -i "same commit\|update plan"` across `plans/`, `audits/`, `guides/`, `specs/`, `incidents/`, `research/` and the `app/lib/*/README.md` specs returns only this plan's own constraint/checklist text and one unrelated historical mention in `research/FEATURE_UPDATES_BRANCH.md`.
- Indexes: 2026-12-01, the moved docs are listed in the `plans/`, `audits/`, `guides/`, `specs/` and `incidents/` READMEs with the status from each header; the `Pending R3` lines are gone. `audits/reports/README.md` is not listed in an index.
- Gate: 2026-12-01 on Node 24.18.0, `npm run test:run` → 18 files, 91/91 passed; `npm run type-check` → exit 0.

### [x] R4 — Extract durable content
- [x] Write each new file.
  - Verified: 2026-12-01 against code at `647b381`. `guides/CONFIGURATION.md` has one table row for each of the 91 variable names read outside `__tests__/` and `scripts/legacy/` (scripted comparison: none missing, extra or duplicated), plus the `LLM_BASE_URL_<MODEL>` pattern. `guides/TESTING.md` built from `package.json`, both workflow files, `vitest.config.ts`, `__tests__/` and the benchmark and memory scripts; the benchmarks and memory checks were not run. `plans/REVIEW_02_REMEDIATION.md` carries all 29 findings in audit order with their task and Done-when lines (scripted comparison: none missing), all unticked, with progress notes on C1, C4, H1 and M8, the reconciliation states at `647b381`, and A7 with the link to `research/FEATURE_UPDATES_BRANCH.md` under H1.
- [x] Add a pointer line in each source section.
  - Verified: 2026-12-01, `README.md` §Configuration and §Scripts link to the new guides; `audits/REVIEW_02.md` has dated notes under "How to use this checklist" and "REVIEW_01 reconciliation" and a `Remediation plan` header line, with no other change.
  - Added after this check, at the operator's request: a dated R02-H8 note in the audit and the remediation plan (from reading the code; not reproduced), and the R02-M7 DicomViewer decision in the remediation plan.
- Indexes: 2026-12-01, `guides/README.md` lists `CONFIGURATION.md` and `TESTING.md` and the `Pending R4` line is gone; `plans/README.md` lists `REVIEW_02_REMEDIATION.md` under Open.
- Gate: 2026-12-01 on Node 24.18.0, existing local install: `npm run test:run` → 18 files, 91/91 passed; `npm run type-check` → exit 0. A script resolving every relative link and anchor in the repo's Markdown reports 338 links, with only the 2 already broken in `MODE_VOTING.md` (C-04).

### [ ] R5 — Content corrections
- [x] **C-01** `README.md`, `.github/PULL_REQUEST_TEMPLATE.md`: code execution claim, network exposure, Research mode, Meditron setup, prerequisites, commands, features, API table, lint wording. (DA-01, DA-02, DA-03, DA-07, DA-08, DA-09, DA-31)
  - Verified: 2026-12-01, corrections checked against code at `531386f`. CI at that SHA passed Lint, Type check, Test and Build, and `npx eslint .` reports 0 errors and 6 warnings. The Meditron server and loopback commands were not run.
- [x] **C-02** `guides/SETUP.md`: network exposure and loopback commands, Meditron server (from code, not from private docs), unused variable, Node version. (DA-02, DA-07, DA-08)
  - Verified: 2026-12-01, checked against code. The Meditron command takes the operator's own GGUF file, because the repository names no download. A read-only `docker inspect` shows the local `chromadb` container publishing port 8000 on every interface. The setup commands were not run.
- [x] **C-03** `guides/TOOLBAR.md`: actual controls, Research mode, retrieval fallback, built features. (DA-03, DA-04, DA-10, DA-11)
  - Verified: 2026-12-01, controls, options and defaults checked against `LeftToolbar.tsx`, `Chat.tsx` and `api/llm/route.ts`. The UI was not run.
- [x] **C-04** `guides/MODE_VOTING.md`: current modes, paths, IDs, navigation, dead links. (DA-12)
  - Verified: 2026-12-01, checked against `modeAnalytics.ts`, `api/feedback/route.ts`, `contextBuilder.ts` and `LearningDashboard.tsx`; rewritten; the two dead links are gone.
- [x] **C-05** `app/lib/memory/README.md`: deletion limits, privacy statement, setup, defaults, API. (DA-03, DA-05, DA-08, DA-14)
  - Verified: 2026-12-01, methods, defaults, schema and deletion behavior checked against `app/lib/memory/`. The API examples were not run.
- [ ] **C-06** `guides/MEMORY_RELEASE_CHECKLIST.md`: a rollback procedure that works today (toolbar controls and stored preferences). (DA-06)
  - Note 2026-12-01, written in `guides/MEMORY_RELEASE_CHECKLIST.md` and checked against `preferences.ts`, `memory/index.ts`, `api/llm/route.ts` and the preferences and metrics routes. **Open:** the procedure has not been run on a running app.
- [x] **C-07** Superseded guides and incidents: one dated note each. `MEMORY_INTEGRATION_GUIDE` (DA-05, DA-15), `MEMORY_FILE_MANIFEST` (DA-16), `VOICE_QUICK_TEST` and `VOICE_OPTIMIZATION` (DA-20), `DL_CODEGEN_INTEGRATION` (DA-22)
  - Verified: 2026-12-01, one dated note in each of the five docs, claims checked against code.
- [x] **C-08** `app/lib/strategy/README.md`: workflow-only strategy, models, variables, database path. (DA-17)
  - Verified: 2026-12-01, body rewritten from `app/lib/strategy/`.
- [x] **C-09** `app/lib/learning/README.md`: what chooses models today. (DA-18)
  - Verified: 2026-12-01, model choice checked against `manager.ts` and `workflowStrategy.ts`.
- [x] **C-10** `app/lib/domain/README.md`: seven modes, file list. (DA-26)
  - Verified: 2026-12-01, seven modes and the file list match the folder; the README example was run and detects `treatment-decision`.
- [x] **C-11** `app/lib/voice/README.md`: services, setup, variables, thresholds. (DA-19)
  - Verified: 2026-12-01, checked against `app/lib/voice/`, `scripts/voice/` and the voice routes. Voice was not run.
- [x] **C-12** `app/lib/dl-codegen/README.md`: disabled state, missing scripts. (DA-22)
  - Verified: 2026-12-01, both routes return 410, `package.json` has no `dl-*` script, nothing outside the module calls it. The Python server was not run.
- [x] **C-13** `incidents/UNDICI_TIMEOUT_FIX.md`, `incidents/SPEECH_DETECTION_FIX.md`: dated correction notes. (DA-13, DA-21)
  - Verified: 2026-12-01, notes checked against `instrumentation.ts`, `llm/config.ts` and `useVoiceInput.ts`.
- [x] **C-14** `plans/ROADMAP.md`: dated note on phase status, linking the verification audit. (DA-23)
  - Verified: 2026-12-01, counts taken from the Phase 6–8 rows of `audits/ROADMAP_VERIFICATION.md`; those rows were not re-verified against code.
- [x] **C-15** `audits/REVIEW_01.md`, `audits/OPTIMIZATION_AUDIT.md`, `audits/ROADMAP_VERIFICATION.md`: dated notes. (DA-24, DA-27, DA-28)
  - Verified: 2026-12-01, one dated note in each audit. The ROADMAP_VERIFICATION note also covers its private evidence (DA-25). File lengths for `E97`, `E100` and `E101` match the working tree; `E102`'s is the documentation audit's figure.
- [x] **C-16** `plans/IMPLEMENT_BENCHMARKS.md`, `plans/IMPROVEMENTS.md`: dated notes; benchmark operations written into `guides/TESTING.md` from code. (DA-25, DA-30)
  - Verified: 2026-12-01, one dated note in each plan; benchmark running, records and clinician review written into `guides/TESTING.md` from the scripts and scorer. The benchmarks were not run.

- Indexes: 2026-12-01, `guides/README.md` shows `complete` for `SETUP.md`, `TOOLBAR.md` and `MODE_VOTING.md`; `MEMORY_RELEASE_CHECKLIST.md` keeps its open item.
- Gate: 2026-12-01 on Node 24.18.0, existing local install: `npm run test:run` → 18 files, 91/91 passed; `npm run type-check` → exit 0. A script resolving every relative link, anchor and line anchor in the repo's Markdown reports 2 broken: `audits/REVIEW_02.md` line anchors `MODE_VOTING.md#L391` and `voice/README.md#L930`, recorded evidence whose files are now shorter.

### Audit coverage

| Finding | Handled by |
|---------|-----------|
| DA-01 | C-01 |
| DA-02 | C-01, C-02 |
| DA-03 | C-01, C-03, C-05 |
| DA-04 | C-03 |
| DA-05 | C-05, C-07 |
| DA-06 | C-06 |
| DA-07 | C-01, C-02 |
| DA-08 | C-01, C-02, C-05 |
| DA-09 | C-01 |
| DA-10 | C-03 |
| DA-11 | C-03 |
| DA-12 | C-04 |
| DA-13 | C-13 |
| DA-14 | C-05 |
| DA-15 | C-07 |
| DA-16 | C-07 |
| DA-17 | C-08 |
| DA-18 | C-09 |
| DA-19 | C-11 |
| DA-20 | C-07 |
| DA-21 | C-13 |
| DA-22 | C-07, C-12 |
| DA-23 | C-14 |
| DA-24 | C-15 |
| DA-25 | C-16 |
| DA-26 | C-10 |
| DA-27 | C-15 |
| DA-28 | C-15 |
| DA-29 | R6 (past entries stay as written; new entries go newest first with unique headings) |
| DA-30 | C-16 |
| DA-31 | C-01 |

### [ ] R6 — Keeping it current
- [ ] Every plan update also updates its `Last verified` line.
- [ ] Progress is recorded only in the plan that owns it.
- [ ] `README.md` links to `plans/README.md` instead of stating plan status.
- [ ] New changelog entries go at the top with unique headings.

---

## Open questions

None. Q1–Q5 were answered on 2026-12-01 (A1–A5).

---

## Needs its own plan

REVIEW_02 already records most of these; its text owns their status.

**Code**
- **DA-01** code-execution isolation (R02-H8)
- **DA-02** bind app and Chroma to loopback (R02-C3)
- **DA-03** what Research mode sends (R02-H3)
- **DA-04** cross-conversation retrieval fallback (R02-C2)
- **DA-05** complete data deletion (R02-H2)
- **DA-06** environment rollback overridden by stored and per-request preferences (related: R02-M2)
- **DA-07** detect and label a missing second model (R02-H5)
- **DA-08**, **DA-31** build, `analyze` and `lint` scripts (R02-C1, R02-M7)

**Configuration**
- A committed `.env.example` and pinned Node version (R02-M8)

**Operator actions**
- Re-enable CI and CodeQL (R02-C1)
- Delete `feature/updates` (A7; see R02-H1)
