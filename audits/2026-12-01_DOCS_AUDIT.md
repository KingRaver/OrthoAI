# Documentation Audit — 2026-12-01

Type: audit
Status: complete
Last verified: 2026-12-01 at `ebc50d8`
Remediation plan: plans/DOCS_REORG.md

**Auditor:** Claude Code (docs-reorg skill), directed by the repository operator.
**Baseline:** `docs/review-02` at `ebc50d8`. Its tree is identical to `origin/main` at `96d3f04` (merge of PR #32). All line numbers refer to that commit.
**Scope:** the 34 tracked Markdown files. Excluded: `docs/STARTUP.md` and `docs/build/`, which are git-ignored and private; their contents were not audited.

This record lists what was found, as found. It does not track remediation; that lives in the remediation plan.

---

## Method

Ground truth was the code and its behavior, not the documents:

- **Code inventory:** 43 API route files, 6 pages, `app/lib/`, `components/`, `instrumentation.ts`, `package.json` scripts, both workflow files, `.gitignore`, and every environment variable read in TypeScript, JavaScript and Python.
- **Build and test at baseline** (isolated worktree, clean `npm ci`, Node 20.19.6):
  - `npm run test:run`: 18 files, 91/91 tests, exit 0.
  - `npm run type-check`: exit 0.
  - `npx eslint .`: 13 errors, 6 warnings.
  - `npm run build`: exit 1 (Turbopack, `@chroma-core/default-embed`).
- **Scripted checks:** file paths and relative links cited in the tracked docs tested for existence; documented `npm run` names compared with `package.json`; `ROADMAP_VERIFICATION.md` evidence ranges compared with file lengths; mode lists compared across docs and code.
- **Git and hosting:** per-file history, `git diff --stat main...feature/updates`, open and merged pull requests.
- **Runtime state, read-only:** process list only. No database was opened and nothing was started.
- **Relied on from REVIEW_02 (`docs/audits/REVIEW_02.md`)** (same code, 2026-11-30), not re-run here: the absence of route authentication, the Pyodide version mismatch, and the unmerged state of commit `2e049a0`.

Read in full: `README.md`, `CHANGELOG.md`, `DISCLAIMER.md`, the PR template, `docs/SETUP.md`, `docs/TOOLBAR.md`, `docs/MODE_VOTING.md`, `docs/UNDICI_TIMEOUT_FIX.md`, the memory (three files), domain, learning, strategy and voice (four files) docs, `CLINICAL_REASONING_BENCHMARK.md`, `IMPLEMENT_BENCHMARKS.md`, `COMPLIANCE_AUDIT.md`, `IMPROVEMENTS.md`, `MEMORY_RELEASE_CHECKLIST.md`, `REVIEW_01.md`, `REVIEW_02.md`, `YAML.md`, and both small directory READMEs.

Checked by outline and keyword search only: `ROADMAP.md`, `ROADMAP_VERIFICATION.md`, `OPTIMIZATION_AUDIT.md`, both `app/lib/dl-codegen/` docs, and `LICENSE.md`.

**Severity:**
- **High:** following the doc could cause an unsafe or damaging action, or a security or safety claim is false.
- **Medium:** wrong status, wrong next step, or wrong instructions that mislead a developer.
- **Low:** stale wording, broken links, or cosmetic drift.

---

## System state observed at baseline

- Next.js 16 app; the only registered strategy is `workflow` (`app/lib/strategy/manager.ts:28-30`).
- Seven interaction modes plus `auto` (`app/lib/domain/modeDefinitions.ts`, `app/lib/domain/modeAnalytics.ts`).
- 17 SQL migration files in `app/lib/memory/migrations/`.
- 91 distinct environment variables read outside tests and `scripts/legacy/`; 10 of them appear in `README.md` or `docs/SETUP.md`.
- `app/api/dl-codegen/*` routes return HTTP 410.
- `DicomViewer.tsx` and `VoiceOrb.tsx` are imported nowhere.

**Summary:** 7 High, 18 Medium, 6 Low.

---

## Findings

### DA-01 — README claims sandboxed code execution (High)

- **Doc says:** `README.md:33` — "Sandboxed Python/JavaScript execution via Pyodide"; `README.md:238` — "Pyodide (Python in browser)".
- **Actually:** JavaScript runs through `node:vm` (`app/lib/tools/handlers/code-exec.ts:99,102`), which is not a security boundary. Python runs server-side, not in the browser, and REVIEW_02 H8 records that it cannot load. The tool is off unless `ENABLE_CODE_EXEC=true` (`code-exec.ts:139`).
- **Impact:** a reader may enable code execution believing it is isolated.

### DA-02 — Privacy and setup docs omit that the app and Chroma are exposed to the network (High)

- **Doc says:** `README.md:5` — "privacy-first"; `README.md:258-262` — "local-first … Data stored locally". `README.md:139-151` and `docs/SETUP.md:105-116` give the run commands with no warning.
- **Actually:** `next dev` and `next start` run without `-H` (`package.json:7,9`), Chroma is published with `-p 8000:8000` (`package.json:25`), and the API routes have no authentication.
- **Impact:** following the setup exposes patient-capable endpoints and stored message text to the local network.

### DA-03 — No tracked guide says Research mode sends the user's message to PubMed (High)

- **Doc says:** `README.md:261` — "No external API calls for core functionality"; `docs/TOOLBAR.md:113-118` — "local-first"; `app/lib/memory/README.md:19` — "All data stays local. No external services required." and `:723`.
- **Actually:** `researchMode` enables remote evidence (`app/api/llm/route.ts:346`) and the query is sent as PubMed's `term` (`app/lib/knowledge/evidence/pubmedClient.ts:157`). The toggle is in the toolbar (`components/LeftToolbar.tsx:454-462`).
- **Impact:** a user can send patient details off the machine without being told.

### DA-04 — Toolbar guide says conversation memory is scoped to chats (High)

- **Doc says:** `docs/TOOLBAR.md:118` — "Conversation memory remains local and scoped to chats." (`:65` of the same file describes a global fallback.)
- **Actually:** retrieval searches all conversations when the current one has no history (`app/lib/memory/rag/index.ts:213-230`).
- **Impact:** the privacy claim is false; text from one case can reach another case's prompt.

### DA-05 — Memory docs present conversation deletion as complete (High)

- **Doc says:** `app/lib/memory/README.md:743-750` — "Data Deletion … Delete a single conversation", "Export before deletion"; `app/lib/memory/INTEGRATION_GUIDE.md:375-376`.
- **Actually:** `deleteConversation` deletes only the SQLite row (`app/lib/memory/index.ts:704-706`, `storage/sqlite.ts:616-618`); Chroma vectors remain. `exportConversation` does not exist.
- **Impact:** someone removing a patient's data would believe it was gone.

### DA-06 — The memory rollback procedure does not take effect (High)

- **Doc says:** `docs/audits/MEMORY_RELEASE_CHECKLIST.md:41-57` — set `RAG_HYBRID`, `RAG_CHUNKING`, `RAG_TOKEN_BUDGET`, `RAG_SUMMARY_FREQUENCY` in `.env.local` and restart.
- **Actually:** at startup, preferences saved in SQLite override those variables (`app/lib/memory/index.ts:134-139`), and every chat request sends the toolbar's values (`components/Chat.tsx:296-301`), which the route writes over the environment (`app/api/llm/route.ts:105-111`).
- **Impact:** an operator would think retrieval was rolled back when it was not.

### DA-07 — Setup docs omit the second ensemble model (High)

- **Doc says:** `README.md:95-103,170-176` and `docs/SETUP.md:26-55` set up BioMistral and the embedding server only.
- **Actually:** the workflow calls BioMistral and Meditron (`app/lib/strategy/implementations/workflowStrategy.ts:95`); a model with no URL falls back to `LLM_BASE_URL` (`app/lib/llm/config.ts`); the UI labels replies "Meditron + BioMistral" (`components/Chat.tsx:140`).
- **Impact:** a setup that follows the docs runs one model twice while the UI reports two.

### DA-08 — Wrong prerequisites, commands and variables in setup docs (Medium)

- **Doc says:** `README.md:74` — Node.js 18+; `:183` — `npm run build` builds for production; `:193` — `npm run analyze` does bundle analysis; `README.md:136`, `docs/SETUP.md:91`, `app/lib/memory/README.md:348` — set `CHROMA_DB_PATH`.
- **Actually:** Next 16 and the test stack need a newer Node; `npm run build` exits 1 at baseline; `analyze` calls a package with no CLI (`package.json:23`); no code reads `CHROMA_DB_PATH`.
- **Impact:** a fresh setup fails or configures nothing.

### DA-09 — README features, structure and API table do not match the app (Medium)

- **Doc says:** `README.md:29` — DICOM viewer; `:60` — `app/pages/`; `:68-69` — one SQLite database; `:155-168` — environment variables; `:180-193` — scripts; `:251` — `GET /api/codes`; `:252` — `GET/POST /api/analytics`.
- **Actually:** `DicomViewer.tsx` is not imported; pages are `app/**/page.tsx`; code opens further databases under `.data/` (e.g. `app/lib/strategy/analytics/tracker.ts:34`); 10 of 91 variables are documented across README and SETUP; test and memory scripts are missing from the table; code routes are `/api/codes/{icd10,cpt,drugs}`; analytics exports only `GET`.
- **Impact:** developers look for features and endpoints that are not there.

### DA-10 — Toolbar guide describes controls that do not exist (Medium)

- **Doc says:** `docs/TOOLBAR.md:11-36` — modes Auto/Learning/Review/Expert, a strategy toggle and selector, a workflow mode and a model selector; `:38-40` — the Tools toggle controls tool use.
- **Actually:** the selector offers Auto and seven clinical modes (`components/LeftToolbar.tsx:338-360`); there are no strategy or model selectors; the strategy overwrites the Tools value (`app/api/llm/route.ts:194`). Research mode, case selection and memory runtime controls are not documented.
- **Impact:** the guide cannot be used to operate the UI.

### DA-11 — Toolbar guide lists built features as planned (Medium)

- **Doc says:** `docs/TOOLBAR.md:128-153` — hybrid retrieval, chunking, summaries and advanced settings are planned.
- **Actually:** implemented in `app/lib/memory/` and exposed in `components/LeftToolbar.tsx:479-534`.
- **Impact:** wrong status.

### DA-12 — Mode voting guide describes a previous product (Medium)

- **Doc says:** `docs/MODE_VOTING.md:6-12` — Learning, Code Review and Expert modes and six strategies; `:57,518` — `data/mode_analytics.db`; `:82,391` — "Hacker Reign" navigation; `:521` — strategy IDs start `decision_`.
- **Actually:** seven clinical modes plus auto; the database is `.data/mode_analytics.db` (`app/lib/domain/modeAnalytics.ts:18`); only `workflow` is registered; IDs are checked for `dec_` or `fallback_` (`app/api/feedback/route.ts:56`). `./DASHBOARD.md` and `./INFO_FLOW.md` (`:599-600`) do not exist.
- **Impact:** wrong modes, paths and troubleshooting steps.

### DA-13 — Timeout note says timeouts are disabled (Medium)

- **Doc says:** `docs/UNDICI_TIMEOUT_FIX.md:23,43-47` — headers, body and connect timeouts set to 0.
- **Actually:** they are bounded by the LLM request timeout (`instrumentation.ts:22-24`), 10 to 20 minutes (`app/lib/llm/config.ts:4-6`).
- **Impact:** someone debugging a timeout would rule out the real limit.

### DA-14 — Memory README describes an Ollama-era system (Medium)

- **Doc says:** `app/lib/memory/README.md:9,65-93` — 7 migrations; `:274,294` — `RAG_HYBRID` defaults to true; `:324` — `RAG_RETENTION_DAYS`; `:366-396,772-794` — Ollama setup; `:132-211,592-626` — memory API examples; `:799-807` — `DEBUG_RAG`, `DEBUG_SQL`.
- **Actually:** 17 migrations; the default is false (`app/lib/memory/config.ts:75`); the code uses an OpenAI-compatible embedding server; `retrieveSimilarMessages`, `getLastMessages`, `getMessage`, `setPreference`, `getPreference`, `setSystemPreferences`, `saveStrategyDecision`, `saveStrategyOutcome` and `getStrategyAnalytics` are not `MemoryManager` methods; those Ollama, retention and debug variables are not read.
- **Impact:** setup and API examples fail.

### DA-15 — Memory integration guide would replace the live LLM route (Medium)

- **Doc says:** `app/lib/memory/INTEGRATION_GUIDE.md:49-316` — replace `app/api/llm/route.ts` with an Ollama "coding expert" handler; `:419-442,480-484` — further API methods.
- **Actually:** the integration already exists in a different form; `hasRelevantMemories`, `getHealthStatus`, `exportConversation`, `shutdown`, `saveMessageBatch` and `cleanup` are not `MemoryManager` methods.
- **Impact:** following it would remove the clinical pipeline.

### DA-16 — Memory file manifest is a stale copy list (Medium)

- **Doc says:** `app/lib/memory/FILE_MANIFEST.md:5-20,49-53` — 11 files including `.env.memory.example`; copy them into the project and pull an Ollama model.
- **Actually:** no `.env.memory.example` exists, the module has many more files, and Ollama is not used.
- **Impact:** wrong setup steps.

### DA-17 — Strategy README describes strategies and models that are not in use (Medium)

- **Doc says:** `app/lib/strategy/README.md:93-183` — six strategies with Llama, Qwen and DeepSeek models; `:536-546` — `STRATEGY_*` and resource variables, database at `./data/`.
- **Actually:** only `workflow` is registered (`app/lib/strategy/manager.ts:28-30,57-58`), using BioMistral and Meditron; those variables are not read; the database is under `.data/`. A note at `:5` points to the current files but the body is unchanged.
- **Impact:** wrong architecture and configuration.

### DA-18 — Learning README says an adaptive strategy chooses models (Medium)

- **Doc says:** `app/lib/learning/README.md:46-55` — the Adaptive Strategy decides between models and sets parameters.
- **Actually:** it is not registered (`app/lib/strategy/manager.ts:28-30`).
- **Impact:** describes behavior that does not happen.

### DA-19 — Voice README setup, thresholds and examples are stale (Medium)

- **Doc says:** `app/lib/voice/README.md:471-587` — routes that spawn `whisper` and `piper` binaries; `:591-627` — binary installs, `PIPER_MODELS_PATH`, `WHISPER_MODEL=base.en`; `:224-244,631-650,723-728` — fixed silence thresholds.
- **Actually:** speech uses persistent services and Python workers (`app/lib/voice/server/`); the variable is `PIPER_MODELS_DIR` (`piperService.ts:154`); the Whisper default is `small` (`sttService.ts:143`); thresholds adapt to the noise floor (`useVoiceInput.ts:59-67`).
- **Impact:** setup and tuning instructions do not work.

### DA-20 — Voice quick test and optimization guide target removed code (Medium)

- **Doc says:** `app/lib/voice/QUICK_TEST.md:23-29,60-83`, `app/lib/voice/VOICE_OPTIMIZATION.md:11-14,37-75` — Ollama and Qwen requests, `NEXT_PUBLIC_PIPER_VOICE`, `--sentence_silence`, edits to old route lines.
- **Actually:** none of the variable or flag exists in code; the app uses llama.cpp.
- **Impact:** wrong test and tuning steps.

### DA-21 — Speech detection note cites constants that no longer exist (Medium)

- **Doc says:** `app/lib/voice/SPEECH_DETECTION_FIX.md:21-32,83-91` — adjust `SILENCE_SENSITIVITY` and `SPEECH_START_THRESHOLD`.
- **Actually:** replaced by `deriveThresholds` (`app/lib/voice/useVoiceInput.ts:59-67`).
- **Impact:** tuning advice cannot be applied.

### DA-22 — DL codegen docs describe a working, integrated system (Medium)

- **Doc says:** `app/lib/dl-codegen/README.md:3,155-260` — production-ready, `npm run dl-setup`, `dl-server`, `dl-server-prod`, `dl-train`; `app/lib/dl-codegen/INTEGRATION.md:5-7,73-85` — integrated into the LLM route, controlled by `ENABLE_DL_PREDICTIONS`.
- **Actually:** both API routes return 410; those scripts are not in `package.json`; nothing outside the module calls it; the variable is not read.
- **Impact:** a developer would try to run a disabled feature.

### DA-23 — Roadmap status is out of date (Medium)

- **Doc says:** `docs/audits/ROADMAP.md:210-295` — Phases 6 to 8 unchecked; `:139` — DICOM viewer done; `:23,35` — BioMistral and BioGPT.
- **Actually:** `ROADMAP_VERIFICATION.md` records many of those items as built (`app/lib/clinical/`, `app/lib/system/`); the DICOM viewer is not imported; the second model is Meditron.
- **Impact:** wrong next step.

### DA-24 — REVIEW_01 reports fixes that are not on main (Medium)

- **Doc says:** `docs/audits/REVIEW_01.md:151-233` — P01 to P12 all done; `:209` — timeout bounds "10-120 min".
- **Actually:** REVIEW_02 H1 and its reconciliation table record P02, P03, P05, P08 and P11 as missing and P10 as partial; bounds are 10 to 20 minutes (`app/lib/llm/config.ts:4-6`).
- **Impact:** a reader trusts fixes that do not exist.

### DA-25 — Tracked docs rely on an untracked guide (Medium)

- **Doc says:** `docs/audits/IMPLEMENT_BENCHMARKS.md:21,72` — the benchmark operations guide is in `docs/STARTUP.md`, and documentation is complete; `ROADMAP_VERIFICATION.md:18,73,115` cites private files as evidence.
- **Actually:** `docs/STARTUP.md` and `docs/build/` are git-ignored (`.gitignore:77-79`).
- **Impact:** a clone has no benchmark operations guide and cannot check the evidence.

### DA-26 — Domain README omits a mode and a file (Low)

- **Doc says:** `app/lib/domain/README.md:6,11-17` — six modes, four core files.
- **Actually:** seven modes including `treatment-decision`; `modeAnalytics.ts` is also in the folder.
- **Impact:** cosmetic drift.

### DA-27 — Optimization audit links are broken (Low)

- **Doc says:** `docs/audits/OPTIMIZATION_AUDIT.md` — 22 links of the form `app/lib/…#L…`.
- **Actually:** they resolve relative to `docs/audits/`, where no such paths exist.
- **Impact:** links do not open.

### DA-28 — Roadmap verification has invalid evidence ranges (Low)

- **Doc says:** `docs/audits/ROADMAP_VERIFICATION.md` evidence `E97`, `E100`, `E101`, `E102`.
- **Actually:** each range ends past the end of its file (454, 67, 124 and 170 lines).
- **Impact:** evidence cannot be followed exactly.

### DA-29 — Changelog headings are out of order and repeated (Low)

- **Doc says:** `CHANGELOG.md:98,146,202,256` — `[Unreleased]` for 2026-02-27, then 2026-02-07, then 2026-02-27 twice.
- **Actually:** entries are not newest-first and headings repeat.
- **Impact:** history is harder to read.

### DA-30 — Improvements log has stale notes (Low)

- **Doc says:** `docs/audits/IMPROVEMENTS.md:386` — no test framework; `:202` — resume from a plan file under `~/.claude/plans/`.
- **Actually:** Vitest runs 91 tests; that plan file is outside the repository.
- **Impact:** misleading if read as current.

### DA-31 — Lint is described as a check but rewrites files (Low)

- **Doc says:** `README.md:185` — "Run ESLint"; `.github/PULL_REQUEST_TEMPLATE.md:14` — `npm run lint` as a test step.
- **Actually:** the script passes `--fix` (`package.json:10`).
- **Impact:** running the check modifies the working tree.
