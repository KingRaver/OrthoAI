# Changelog

## [Beta Testing Ongoing] - 2026-12-12 (Two-Mac live run and answer quality results)

### Added

- [audits/2026-12-12_TWO_MAC_ANSWER_QUALITY.md](audits/2026-12-12_TWO_MAC_ANSWER_QUALITY.md): the app ran across two Macs with made-up patients. Patient separation, cancel and no-store passed. Answers still hold dangerous medical errors. No app change.

## [Beta Testing Ongoing] - 2026-12-12 (Second Mac guide, after its first run)

### Changed

- [guides/SECOND_MAC.md](guides/SECOND_MAC.md) has been run on a second Mac. Its Qwen command now has `--cache-ram 2048`, which kept the server at 3.2 GB instead of 8.4 GB with no loss of speed.

### Fixed

- The guide's host key step failed on a Mac that had never had an SSH connection, because the key did not exist yet.

## [Beta Testing Ongoing] - 2026-12-12 (Long answers are filed for search)

### Fixed

- Answers longer than about 512 tokens were saved to the chat but not filed for search, so the app could not recall them later. The embedding server refuses text over its limit. The app now cuts such text into parts that fit and combines them into one entry, whatever the server's limit is.

### Changed

- The documented embedding server command has `-ub 2048`, the most the model takes, so most answers fit in one request. Restart the server with it.

**After upgrading, run `npm run memory:reindex` once** (Chroma and the embedding server running, the app stopped) to file the answers that were missed.

### Validation

- On a copy with made-up patients, 13 of 13 answers had failed to file. After a rebuild with this fix all 13 were filed, with the server at 512 and at 2048.

## [Beta Testing Ongoing] - 2026-12-12 (Guide for a second Mac)

### Added

- [guides/SECOND_MAC.md](guides/SECOND_MAC.md): steps for Claude Code to set up a second Mac that runs Qwen, reached from the main Mac through an SSH tunnel. The app is unchanged. Not yet run on a second Mac.

## [Beta Testing Ongoing] - 2026-12-12 (Draft comparison numbering)

### Fixed

- With two models drafting, the comparison of their drafts could show as unknown although it had worked. Qwen sometimes numbers the drafts from 0, and the app accepted only numbers from 1. It now reads both.

### Validation

- Six pairs of made-up drafts, three agreeing and three contradicting, were compared by real Qwen. Before the fix 5 of 6 came back unknown. After it, all 6 were right in each of two runs.

## [Beta Testing Ongoing] - 2026-12-12 (Review plans closed, Qwen in the setup docs)

### Changed

- The setup steps and example settings use Qwen3.5-9B, the model chosen on 2026-12-07. The built-in default is unchanged: with `LLM_DEFAULT_MODEL` unset the app still asks for BioMistral, so set it in `.env.local`.
- REVIEW_02's remediation plan is complete. REVIEW_01's is complete with open items: live model checks, clinician review and the decision on real corrections ([release evidence](audits/2026-12-09_REVIEW_01_RELEASE_EVIDENCE.md)).

### Added

- `AGENTS.md`, the note for coding agents that `next dev` writes.

## [Beta Testing Ongoing] - 2026-12-11 (REVIEW_02 Phase 4: low-priority remediation)

**Before the first start after upgrading, back up your data (`npm run data:backup`).** The app copies the strategy, mode and learning databases into `orthoai.db` at that start.

### Added

- A **Delete** action for your own documents on the Knowledge page (R02-L7).
- A Content-Security-Policy, so the browser loads from and sends to this app only. `Referrer-Policy` and `Permissions-Policy` headers (R02-L1).
- CI runs the decision-support benchmark against the built app, CodeQL analyzes Python, and Dependabot watches the voice workers' requirements (R02-L6).

### Changed

- Five separate databases are now tables in `orthoai.db`. The old files are copied once and left on disk, with any message text still in `learning_patterns.db` blanked (R02-L2).
- Ensemble agreement compares each draft's diagnosis and plan, using one extra call to the main model. It was a text similarity score, which could rate opposite plans as agreeing. Agreement shows as unknown when the drafts cannot be compared (R02-L5).
- A single-model reply with tools on is streamed. It was sent as one JSON reply (R02-L4).
- The chat route is split into modules under `app/lib/llm/chat/` (R02-L3).
- Pages are rendered per request, as the Content-Security-Policy requires (R02-L1).
- Removed the deprecated `X-XSS-Protection` header (R02-L1).

### Fixed

- Streamed and model-chain requests send the API key. Calls after a tool keep the temperature, `top_p` and tools of the first (R02-L4).
- The decision-support benchmark exits with an error when the app does not answer a request. It scored the error and reported success (R02-L6).
- The Track-C memory tests fail in CI instead of being skipped when SQLite cannot load (R02-L6).

### Validation

- 799 tests pass (22 skipped). Pages, document deletion and the DICOM viewer were checked in a browser against the production build with synthetic data.
- Streamed tool calls and the draft comparison were tested with stand-in model servers, not real models. [REVIEW_02 Phase 4](plans/REVIEW_02_REMEDIATION.md#phase-4--low--enhancements)

## [Beta Testing Ongoing] - 2026-12-11 (REVIEW_02 Phase 3: medium-priority remediation)

### Added

- A **Codes** page that searches ICD-10, CPT and drugs, and `npm run codes:import` to load them. No code data ships with the app (R02-M6, R02-M7).
- The DICOM viewer opens from a case page for uncompressed grayscale images. The file is not saved, and pan, window/level and measurement tools are not built yet (R02-M7).
- File upload (PDF, text, Markdown) on the Knowledge page (R02-M7).
- Bundled reference items and guideline templates load at start-up. Later starts add only what is missing (R02-M6).
- `npm run memory:reindex` rebuilds the vector database from SQLite (R02-M5).
- Error and not-found pages (R02-M9).
- `.env.example`, listing every variable the code reads, and `scripts/voice/requirements.txt` (R02-M8).

### Changed

- API routes check their request bodies and answer 400 for one that does not match. `/api/llm` accepts only `user` and `assistant` messages (R02-M1).
- Knowledge uploads are limited to 25 MiB (`KNOWLEDGE_MAX_UPLOAD_BYTES`). Oversized uploads and audio are refused before they are read (R02-M1).
- Removed the unused `VoiceOrb` component (R02-M7).

### Fixed

- A chat request's memory settings apply to that request only. They were written to the whole server (R02-M2).
- The background conversation summary is fitted to the model's context size (R02-M4).
- Document upload never finished: splitting the text repeated the last chunk forever.
- Every PDF upload failed in the built app.
- Request bodies over 10 MB were cut short before reaching the upload and speech-to-text routes.
- Importing a medical code a second time left a duplicate in its search results.
- `npm run analyze`, `npm run test:coverage` and `npm run preview` work. `preview` also listened on every network interface (R02-M7).

### Validation

- Added tests for the `/api/llm` route, decision support and the full-text query builder (R02-M10).
- Verified the rebuild against a disposable Chroma, imported the CMS 2026 ICD-10-CM file, and checked the new screens in a browser with synthetic data. [REVIEW_02 Phase 3](plans/REVIEW_02_REMEDIATION.md#phase-3--medium)

## [Beta Testing Ongoing] - 2026-12-09 (REVIEW_02 Phase 2: high-priority remediation)

### Added

- **No-store chat** keeps temporary turns out of saved chats, metrics and feedback. **Manage saved chats** lets clinicians delete an individual conversation and its Chroma copies (R02-H2).
- Chat checks for clinical red flags before generation and displays the alert with the reply (R02-H6).

### Fixed

- Removed legacy raw question text from search and retrieval metrics and the theme feedback store. Search and deletion diagnostics log counts, and mode analytics verify that the saved chat still belongs to the clinician (R02-H2, R02-H4).
- Ad-hoc research no longer inherits the scheduled PubMed cursor. Chat and Knowledge report failed sources. SQLite searches treat uppercase `OR`, `AND` and `NOT` as literal terms (R02-H3, R02-H4).
- The ensemble reports unknown agreement for a single answer and names unavailable models. Health checks include the configured second model. Answer latency comes from the server and quality scores come from votes (R02-H5, R02-H7).
- Removed the JavaScript and Python chat executors and the Pyodide dependency (R02-H8).

### Validation

- Reconciled the REVIEW_01 patches, recorded the one-machine SQLite rebuild, and removed the retired `feature/updates` branch (R02-H1).
- Verified deletion against disposable Chroma and tested the red-flag behavior with synthetic cases. [REVIEW_02 Phase 2](plans/REVIEW_02_REMEDIATION.md#phase-2--high)

## [Beta Testing Ongoing] - 2026-12-09 (REVIEW_02 Phase 1: critical fixes)

### Fixed
- `npm run lint` checks files in CI and locally. `npm run lint:fix` applies autofixes when requested (R02-C1).
- Removed wildcard remote image hosts from the Next.js optimizer and removed the unused `ai` dependency (R02-C4).

### Validation
- Verified that workflow replies retain their conversation ID, that retrieval respects conversation scope with real Chroma, and that both the app and Chroma listen only on loopback. [REVIEW_02 Phase 1](plans/REVIEW_02_REMEDIATION.md#phase-1--critical).

## [Beta Testing Ongoing] - 2026-12-09 (REVIEW_01 Phase 12: review tooling and release record)

### Fixed
- **The review loop's audit needs one verdict per entry.** Empty, incomplete, duplicate or unknown verdicts are refused and the run keeps waiting (R1-67).
- **A stopped review run stays stopped.** `ingest`, `cross`, `decide`, `apply` and `audit` refuse it, as `prepare` already did (R1-67).
- **Calibration credits only a valid change that corrects the planted defect.** A change at the right path that fixes nothing, or does not apply, earns nothing (R1-67).

### Added
- An opt-in release rehearsal (`RELEASE_REHEARSAL_LIVE=1`): four accounts, a real encrypted image, a real Chroma container, a lesson approved, used and withdrawn, then a backup and a restore on a separate folder (R1-68).
- [REVIEW_01 release evidence](audits/2026-12-09_REVIEW_01_RELEASE_EVIDENCE.md): merge SHAs for each prerequisite, the D15 and D26 evidence, open decisions and skipped live checks. The accounts guide records the verified backup, restore and rollback steps.

### Validation
- The second-clinician scope passed on code and rehearsal. The real-corrections scope has not passed; its live checks and the D26 decision are open. Docker Desktop again refused a bind mount of a freshly attached image. [Phase 12 tracker](plans/REVIEW_01_REMEDIATION.md#phase-12--review-tooling-and-release-record).

## [Beta Testing Ongoing] - 2026-12-08 (README refresh)

### Fixed
- **README privacy section matches the code.** It no longer says the app has no authentication, and Research mode and evidence search are described as sending only approved medical terms (R1-51, R1-63).
- **README no longer claims ensemble voting, A/B testing or automatic parameter tuning.** One workflow strategy is registered, and votes do not change its settings (R1-50).

### Added
- README sections for accounts and roles, encrypted data, lessons, the full API route table, the optional privacy helper, and a documentation map. Documents only.

## [Beta Testing Ongoing] - 2026-12-08 (REVIEW_01 Phase 11: approved guidance and graded checks)

### Added
- Operators can approve general-guidance sentences from cached evidence under **Lessons → Approved guidance**. Drafts must cite current approved sentences for every claim. Lessons retain the full citation, and article changes or withdrawn approvals withhold affected patient-derived lessons.

### Fixed
- The clinical scorer now handles shared negation, passive avoidance, and contracted refusals. It matched all 31 grades in the synthetic contrast set (R1-64).

### Validation
- The OpenMed replay evaluated 820 synthetic drafts. No identifying or unsupported drafts reached review, and 60 of 100 clean drafts did (R1-65).
- A two-model rehearsal reproduced a checker regression and cumulative drift through the approval route. The gate kept the prior lesson in use (R1-66).
- All three implementation items are checked. The live clinical benchmark remains deferred, and real corrections remain outside learning. [Phase 11 tracker](plans/REVIEW_01_REMEDIATION.md#phase-11--reliable-checks-before-learning-from-real-corrections).

## [Beta Testing Ongoing] - 2026-12-08 (OrthoAI social share card)

### Added
- A share page with a distinct preview title and description, a knee illustration, and a direct link to the project README.

## [Beta Testing Ongoing] - 2026-12-08 (REVIEW_01 Phase 11: scoring, privacy and lesson drift)

### Changed
- Clinical scoring uses whole terms and recognizes negated statements. Case 18 gives separate credit for gout and pseudogout (R1-64).
- Lesson drafting uses recreated-case corrections and local model endpoints (R1-65).
- Manual and automatic approvals keep lessons pending until both model checks pass against the active library. Lesson records show the drift result (R1-66).

### Validation
- The live clinical benchmark is deferred. The experimental privacy check blocked all 100 identifying paraphrases and rejected 50 of 100 clean drafts. The release evidence remains open in the [Phase 11 tracker](plans/REVIEW_01_REMEDIATION.md#phase-11--reliable-checks-before-learning-from-real-corrections).

## [Beta Testing Ongoing] - 2026-12-08 (Encrypted storage and Chroma restore guide)

### Changed
- Updated the accounts guide with the encrypted-image setup order, database path guards, and Chroma backup, migration and restore steps. Documents only.

## [Beta Testing Ongoing] - 2026-12-08 (REVIEW_01 Phase 10: search, forgetting and research)

### Fixed
- **Memory summaries respect the conversation allowlist (R1-61).** Excluded conversations and other clinicians’ summaries stay out of memory search. Consented profiles are filtered separately by owner.
- **Patient and profile cleanup survives a restart (R1-62).** SQLite records cleanup when the deletion commits. Chroma copies are retried after an outage, and affected lessons stay out of prompts until the app rechecks their support.
- **Scheduled custom literature searches require recorded approval (R1-63).** The worker sends the exact approved terms. It holds legacy or altered queries for review and continues to run jobs using the public default query.

### Tests
- Added a live Chroma test with synthetic records for retrieval, outage recovery, and a repeated cleanup. Run it with `PHASE10_CHROMA_LIVE=1 npm run test:run -- __tests__/review01.phase10-chroma.test.ts`.

## [Beta Testing Ongoing] - 2026-12-08 (REVIEW_01 R1-69: data:setup keeps symlinks)

### Fixed
- **`npm run data:setup` no longer drops symbolic links silently (R1-69).** It skipped every link when copying `.data` onto the encrypted image, so the three Python links in `.data/privacy-venv/bin` were missing from the copy and the privacy detector would have had no Python. Links are now copied as links (same target text, the target is never opened or copied). The command prints how many files and links it copied, lists any link that points outside the data folder or to nothing, and compares the copy with the original (every file by name and size, every link by target). If anything differs it prints a warning, says not to move the original aside, and exits with an error; the key is still printed.

### Added
- `__tests__/review01.data-copy.test.ts` (9 tests, plain folders, no disk image). [guides/ACCOUNTS_AND_ENCRYPTED_DATA.md](guides/ACCOUNTS_AND_ENCRYPTED_DATA.md) and the plan (R1-69, under Phase 9) describe it.

## [Beta Testing Ongoing] - 2026-12-08 (.gitignore: encrypted data layout)

### Fixed
- `.gitignore` now ignores `.data` without a trailing slash, because with the encrypted disk image (R1-54) `.data` is a symlink and a pattern ending in a slash does not match a symlink. It also ignores `.data.unencrypted-old/`, the unencrypted copy that `data:setup` tells the operator to move aside. Before, both showed as untracked, so a careless `git add -A` could stage patient data.

## [Beta Testing Ongoing] - 2026-12-08 (REVIEW_01 R1-60 verified on the real setup)

### Changed
- `plans/REVIEW_01_REMEDIATION.md`: R1-60 ticked. After the operator moved `.data` onto the encrypted image, `npm run chroma-start` created the pinned container on `127.0.0.1` only with its data on the image. The old container's 24 embeddings were backed up and restored, a restart kept them, and the check refused the old container. The opt-in throwaway-image test still fails in this environment at Docker's bind mount, and the entry says so. Documents only.

## [Beta Testing Ongoing] - 2026-12-08 (REVIEW_01 code verification audit)

### Added
- [audits/2026-12-08_REVIEW_01_CODE_VERIFICATION.md](audits/2026-12-08_REVIEW_01_CODE_VERIFICATION.md): every REVIEW_01 task checked against the code and the test results instead of the plan's ticks. It finds R1-13, R1-30 and R1-38 only partly done, lists where the plan's records are stale, and records that R1-60's live Chroma check failed twice at Docker's bind mount of the encrypted image (cause not yet found). Documents only.

## [Beta Testing Ongoing] - 2026-12-08 (REVIEW_01 Phase 9: Landed lines)

### Changed
- `plans/REVIEW_01_REMEDIATION.md`: R1-57, R1-58 and R1-59 stamped `66fa5d4` (PR #81). R1-60's code landed in the same PR, but its box stays open until the live Chroma test runs. Documents only.

## [Beta Testing Ongoing] - 2026-12-08 (REVIEW_01 Phase 9: lesson approval, ownership, encrypted storage)

Tasks R1-57 to R1-60 of the [follow-up plan](plans/REVIEW_01_REMEDIATION.md#follow-up-remediation--2026-12-07). R1-60 is built but its live check has not run (Docker was paused), so its box stays open.

### Fixed
- **A lesson cannot start without complete checks (R1-57).** The lesson store itself refuses to activate a lesson unless `format`, `sources`, `privacy` and `test_check` are present, passed, finished, and recorded for the lesson's exact content. This applies to manual approval, automatic approval and the schedule. Before, manual approval looked only for recorded failures, so a lesson with no checks at all could be approved. An edit makes a pending replacement that runs the paired benchmark; the old lesson stays in use until the checked replacement takes over in one step.
- **An edited lesson keeps its owner and sources (R1-58).** Before, an edit made an ownerless row that chat treated as shared. The replacement now copies the owner, origin and source links, and a patient-derived lesson with a missing owner, missing sources, mixed owners or too little support stays out of every prompt. Shared benchmark and operator lessons are unchanged.
- **The encrypted-data check covers the files that are actually opened (R1-59).** One guard resolves links and the parent of a new file, then refuses any database, journal or WAL path outside the encrypted data folder, before anything is created. The patient store, the lesson store, the five analytics and learning databases, `npm run auth:users`, and the FTS and benchmark scripts use it.
- **`npm run chroma-start` checks an existing container before starting it (R1-60).** It refuses a container whose image, mount, data path or port is not the expected one, and starts nothing. A new container is made from the pinned `chromadb/chroma:1.4.1`, published on `127.0.0.1` only, with `.data/chroma` at `/data`.

### Changed
- `chroma-start` runs `scripts/data/chroma.mjs` instead of an inline Docker command. A container made from the old instructions (`chroma:latest`, mounted at `/chroma/chroma`) is refused. [guides/SETUP.md](guides/SETUP.md#replacing-a-container-that-was-refused) has the back-up, check and restore steps; the README and [accounts guide](guides/ACCOUNTS_AND_ENCRYPTED_DATA.md) match.
- Lessons made before this change have no checks recorded for their exact content, so they stay out of chat until they are checked again.

### Tests
- `review01.phase9` (6), `review01.phase9-provenance` (3), `review01.chroma-start` (1, plus 1 live test that is skipped unless `PHASE9_CHROMA_LIVE=1`), and `review01.encrypted-data` extended to 14.

## [Beta Testing Ongoing] - 2026-12-07 (REVIEW_01 follow-up plan)

### Added
- [REVIEW_01 follow-up remediation plan](plans/REVIEW_01_REMEDIATION.md#follow-up-remediation--2026-12-07) with 12 tasks covering lesson approval and ownership, encrypted storage, retrieval and deletion, research consent, and release checks.

## [Beta Testing Ongoing] - 2026-12-07 (REVIEW_01 Phase 8: login, roles, ownership, encrypted data)

Design approved by the operator the same day ([specs/LOGIN_AND_ROLES.md](specs/LOGIN_AND_ROLES.md), section 11 lists where the build differs). Runbook: [guides/ACCOUNTS_AND_ENCRYPTED_DATA.md](guides/ACCOUNTS_AND_ENCRYPTED_DATA.md).

### Added
- **Login and roles (R1-52).** Local accounts made only by the operator with `npm run auth:users` (no sign-up route). Roles `clinician`, `reviewer`, `operator`. scrypt passwords (12+ characters), HttpOnly SameSite=Strict session cookie (12 hours idle, 7 days at most, only a hash stored), a doubling wait after 5 wrong passwords, sign-in history without passwords. `proxy.ts` turns away a request with no cookie; every one of the 50 API routes calls `requireUser` with its own role list first. A test reads every `route.ts` and fails if a new route forgets the guard. `/login` page, a name and Sign out in the nav and on the Lessons screen.
- **Ownership (R1-53).** Patients, chats, imaging studies and uploaded documents belong to one user (migration `021_ownership.sql`). Another user's patient, chat, study or document is "not found" (404). Memory search, the profile and its consent, the learning tag counts and preference profile, and lessons are all limited to one user; the 7-patient count is within one user's patients (D19). A reviewer sees lessons and patient counts only. The app refuses to open the patient store while any row has no owner; `npm run auth:users -- create <name> --role clinician --claim-existing` gives old data to one user.
- **Encrypted data (R1-54).** `npm run data:setup|mount|unmount|status|backup`: `.data` lives on an AES-256 encrypted disk image, the key in the login Keychain. The app, `npm run dev`, `npm run start` and `npm run chroma-start` refuse to run unless `.data` is on the mounted image.
- Tests: `review01.auth-login` (16), `auth-routes` (85), `auth-claim` (6), `ownership` (33), `encrypted-data` (13, the disk-image part runs on macOS only).

### Changed
- **Loopback only (R02-C3).** `npm run dev` and `start` use `-H 127.0.0.1`; `chroma-start` publishes `127.0.0.1:8000`; a `Host` that is not this computer is refused. A ChromaDB container made earlier keeps its old port setting until the operator removes and recreates it.
- **Signatures now take the signed-in user:** `CaseManager`, `ImagingManager`, `KnowledgeManager`, `MemoryManager` (conversations, profile, consent), `validateChatScope`, `loadActiveLessons`, the case-deletion helpers. The older tests and `scripts/legacy/test-phase*.ts` were updated to pass an owner.
- **`/api/health`** tells a visitor with no session only the status and the time.
- **Profile search copy** is now `profile_<user id>`; the old `profile_default` copy is queued for deletion by `--claim-existing`.
- **Benchmarks** that call the app need `BENCHMARK_COOKIE` (a signed-in clinician's session cookie).
- The lessons screen no longer sends a lesson's owner to the browser.

### Not done / known gaps
- Analytics and learning databases (`mode_analytics`, `learning_patterns`, `parameter_tuning`, `quality_predictions`, `strategy_analytics`) and the `rag_*` memory settings are shared, not per user (specs/LOGIN_AND_ROLES.md section 11, items 3 and 4). The operator decides whether to split them.
- The Keychain steps of `data:setup` have no automated test (they would write to the real Keychain); they were run by hand with a throw-away item.
- A pre-existing bug, not fixed here: `chunkText` in `app/lib/knowledge/index.ts` never ends once its last chunk reaches the end of the text, so uploading a document fails (on `main` too).
- Remote access, sharing a patient with another user, and a user-management screen are not built.

### Files Modified
- New: `proxy.ts`, `app/lib/auth/`, `app/api/auth/`, `app/login/`, `components/SessionBadge.tsx`, `app/lib/system/dataGuard.ts`, migrations `020_auth.sql` and `021_ownership.sql`, `scripts/auth/users.mjs`, `scripts/data/`, `specs/LOGIN_AND_ROLES.md`, `guides/ACCOUNTS_AND_ENCRYPTED_DATA.md`, five test files and `__tests__/helpers/auth.ts`
- Changed: all `app/api/**/route.ts`, `app/lib/{cases,imaging,knowledge,memory,clinical,lessons,learning}`, `instrumentation.ts`, `package.json`, `vitest.setup.ts`, `scripts/lib/clinical-benchmark-core.mjs`, `scripts/legacy/test-phase1-metrics.ts`, `scripts/legacy/test-phase2-summaries.ts`, README, specs and guides indexes, SETUP, CONFIGURATION and TESTING guides

## [Beta Testing Ongoing] - 2026-12-07 (REVIEW_01 Phase 7: Landed lines)

### Changed
- `plans/REVIEW_01_REMEDIATION.md`: R1-35, R1-36 and R1-37 stamped `401751b` (PR #77), and R1-09 now names the PR that added its spoken-reply test and tick. Every REVIEW_01 task from Phase 0 to Phase 7 has a Landed SHA. Documents only.

## [Beta Testing Ongoing] - 2026-12-07 (REVIEW_01 Phase 7: records)

Documents, one code comment and one new test file. No behavior changed.

### Added
- **Spoken-reply test** (`__tests__/review01.voice-ui.test.tsx`, 2 tests, R1-09): the answer is spoken when the chat that asked is on screen; after a patient switch speech is stopped and a late answer is neither shown in the other chat nor spoken. Removing either guard in `components/Chat.tsx` fails it. R1-09 is now ticked.

### Changed
- **REVIEW_02 plan corrected** (`plans/REVIEW_02_REMEDIATION.md`, R1-35). The reconciliation table was wrong about P04, P06, P09, P10 and P11, and named P12 as resolved although it has no commit. The original table is kept, with a corrected table after it that matches the new columns in `plans/REVIEW_01_REMEDIATION.md`. Dated notes on H1, C2, H2, H3, H5, H7, M4, M7, M8, M9 and L3 link to the REVIEW_01 tasks that overlap them. No box was ticked. H1 cannot close as written: P12 has no commit, and the note says what is needed.
- **Other documents corrected against the code** (R1-36): `research/FEATURE_UPDATES_BRANCH.md` (a correction on P04 and P06, and an update on P02, P03, P05, P08, P11), `guides/MODE_VOTING.md` (votes, the dashboard, what a vote stores), `guides/TOOLBAR.md` (Research mode approval, owner-limited memory search, conversation IDs, deleting a patient), `app/lib/memory/README.md` (retrieval, deletion, what is stored, Research mode). "Hacker Reign" is gone from `app/lib/dl-codegen/index.ts` and two guides. Text that records history was left.
- **Records finished** (R1-37): a dated note in `audits/REVIEW_01.md`, REVIEW_01 Remediation added to `plans/README.md`, and the Landed lines of Phase 5 (`0c1ea54`, PR #75) and Phase 6 (`f91c93e`, PR #76) stamped.

### Not done / known gaps
- The real voice panel (speech and microphone) is replaced in the new test, so a real speaker is still a manual check.
- REVIEW_02 findings without a REVIEW_01 task behind them got no new note, and none was checked against the code.

### Files Modified
- New: `__tests__/review01.voice-ui.test.tsx`
- Changed: `app/lib/dl-codegen/index.ts` (one comment), `app/lib/memory/README.md`, `audits/REVIEW_01.md`, `guides/` (DL_CODEGEN_INTEGRATION, MEMORY_INTEGRATION_GUIDE, MODE_VOTING, TOOLBAR), `plans/` (README, REVIEW_01_REMEDIATION, REVIEW_02_REMEDIATION), `research/FEATURE_UPDATES_BRANCH.md`, `CHANGELOG.md`

## [Beta Testing Ongoing] - 2026-12-07 (REVIEW_01 Phase 6: code checks and tools)

### Added
- **dl-codegen trains on real answers** (`app/lib/dl-codegen/`, R1-34, D6). Examples come from this project's own source files; files are split by name so the held-out set is code the model never trained on. `train()` reports held-out accuracy, the accuracy of always answering the most common training answer, and `beatsBaseline`. Real run (embedding server, Flask trainer and the app running): 40.5% held-out against a 26.6% baseline with 12,000 training examples (29.7% against 26.8% with 3,000). The trainer now takes the correct answers and a held-out set (HTTP 400 without them), uses the layer sizes it is sent, scores once in eval mode, and saves the network's shape with the weights.
- **`ENABLE_DL_CODEGEN`** (`app/lib/dl-codegen/config.ts`): both `/api/dl-codegen` routes return HTTP 410 unless it is `true`. No screen for it yet (Q31).
- **Node version pinned** (R1-33): `.nvmrc` (`24`) and `engines` (`>=24 <25`). All four CI jobs read `.nvmrc`.
- **18 tests** (`__tests__/review01.dl-codegen.test.ts`): the switch, both routes on and off, the file split, vocabulary, baseline, the request the trainer receives, and the failure paths.

### Changed
- `npm run type-check` runs `next typegen` before `tsc`, so a wrong route signature fails it even with no `.next` folder (R1-31).
- The legacy scripts are type-checked with the rest of the project: the `tsconfig.json` exclusion is gone, their imports point at `../../app/`, and three stale stats and method calls are corrected (R1-32). They are not run.
- Docs: `app/lib/dl-codegen/README.md`, `guides/CONFIGURATION.md` (`ENABLE_DL_CODEGEN`, `DL_SERVER_HOST`), `guides/SETUP.md`, `guides/TESTING.md`, `README.md`, `scripts/legacy/README.md`.

### Fixed
- The code-completion trainer used random numbers as the correct answers, so it could not learn (R1-34).
- Training and prediction no longer fail on source text with emoji (the tokenizer split them into broken halves, and the embedding server rejected them).
- `server.py` no longer creates a `.data` folder relative to the folder it was started from.

### Not done / known gaps
- Nothing in R1-33 has run in CI yet: `npm ci` and the tests passed on Node 24.18.0 here; the first CI run is on this PR.
- The Python trainer has no automated test (CI has no PyTorch); it was exercised by the real run above.
- The other dl-codegen ROADMAP items are open: a vocabulary beyond 100 tokens, binary transport, batched embeddings.

### Files Modified
- New: `.nvmrc`, `app/lib/dl-codegen/config.ts`, `app/lib/dl-codegen/dataset.ts`, `__tests__/review01.dl-codegen.test.ts`
- Changed: `package.json`, `package-lock.json`, `tsconfig.json`, `.github/workflows/ci.yml`, `app/api/dl-codegen/`, `app/lib/dl-codegen/` (index, model, train, types, server.py, README), `scripts/legacy/`, `README.md`, `guides/` (CONFIGURATION, SETUP, TESTING), `plans/REVIEW_01_REMEDIATION.md`, `CHANGELOG.md`

## [Beta Testing Ongoing] - 2026-12-07 (REVIEW_01 Phase 5: private learning)

### Added
- **Lesson store** (`app/lib/lessons/store.ts`, `.data/lessons.db`): general lessons, their checks and audit trail, with no column that can hold a patient ID or chat text. Lint rules and a test that follows every import keep it and the patient store from reaching each other (R1-41).
- **Lesson format and privacy check** (`app/lib/lessons/`): one definition of the lesson that gives both the model server's JSON schema and the strict check, a small logged normaliser, a one-line reject record that holds no text (R1-42), and seven privacy layers: pattern rules, a name list (28,696 names), the local OpenMed detector, copied and rare words, and the group size (7 different patients, none above half; R1-43). The meaning-based layer is built but switched off: no limit separated rephrased rare facts from good lessons (Evidence M29).
- **Local detector helper** (`scripts/privacy/`: `setup.sh`, `openmed_helper.py`, `requirements.txt`, `evaluate.ts`, M25's test set) and its client (`detectorClient.ts`). Setup: [SETUP step 9](guides/SETUP.md).
- **Test check and drift guard** (`testCheck.ts`, `drift.ts`): each benchmark case is answered with and without a lesson and scored by the repo's scorer; a lesson that hurts red flags or diagnosis, or does not help, is refused; a lesson that makes any dimension fall by more than 0.2, or 0.5 in total, is undone (R1-44, D23).
- **Approval screen and staged autonomy** (`/lessons`, `/api/lessons`, `approval.ts`): approve, edit (checked again), reject, undo; answers flagged by a "not helpful" vote are listed. Approval is a policy with levels 0 to 2 set by the operator; real patients default to 0 (R1-45, D28).
- **Lessons in answers** (`promptBlock.ts`, `app/api/llm/route.ts`): approved lessons go in as a labeled block of the retrieved context, never the system prompt, at most 5 lessons, 1,200 characters and 10% of the context; each answer reports `lessonsUsed` and the chat shows it (R1-46).
- **Forgetting and the exclude switch** (`migration 019`, `lesson_sources`, `forgetting.ts`, case page, new-patient form): a patient is real unless marked made-up, and a real patient starts out of learning. Deleting or excluding a patient removes their part of every lesson and retires any lesson that falls below its group size (R1-47, R1-55, D27).
- **The learning loop** (`loop.ts`, `recipe.ts`, `rounds.ts`, `scheduler.ts`, `POST /api/lessons/run`): weekly while idle, at most 5 drafts per run, 200 pending, stop after 3 rejections in a row, a versioned writing recipe with a hidden-case gate (10 runs a week) and fixed rules the loop cannot change (R1-48, D17).
- **Research mode approval** (`researchTerms.ts`): only approved medical terms go to PubMed and Cochrane; the evidence and sync routes and the knowledge base itself refuse anything else (R1-51, D14).
- **Attack run** (`review01.lesson-attacks.test.ts`, 24 tests) and an end-to-end rehearsal on recreated patients (`review01.rehearsal-e2e.test.ts`). 195 new tests in all (403 pass; 208 before).

### Changed
- Question text is no longer saved in `search_queries`, `retrieval_metrics` or `theme_feedback` (the columns stay and hold `''`); shared tags need 7 patients; a debug log line no longer prints question text (R1-40). **The 175 old rows are still there** until the operator says to clear them.
- `logSearchQuery`, `logRetrievalMetrics` and `recordThemeFeedback` lost their text parameters; the R1-02 migration test now targets migration 018 explicitly because it is no longer the newest.
- Lesson drafting model decided: Qwen3.5-9B Q4 (`LLM_LESSON_DRAFT_MODEL`). Spec amended: staged approval (D28), rehearsal profile (D27), recreated cases before real data (D26), test-check rules (red-flag floor is a release-gate setting; gain measured on the cases a lesson applies to), meaning check not usable (M29).
- `eslint.config.mjs`: lint ignores `.data/**` (local data, including the helper's Python environment).
- `guides/CONFIGURATION.md` and `guides/SETUP.md`: new variables, the setup step, and the corrected Research mode note.

### Not done / known gaps
- **Real patients' text stays blocked:** 15 of 100 rephrased rare facts pass every privacy layer (M29). Made-up patients are not affected.
- Nothing has run against the real Qwen or Gemma servers: the loop, the test check and the drift guard are tested with stand-in models. The two-model workflow (spec section 8.3) and a proposer that writes recipe candidates are not built.
- The app's default model setting is still BioMistral, whose 2,048-token context leaves no room for lessons.
- The 60-case draft set and its 18 fixes have not been reviewed with the operator.

### Files Modified
- New: `app/lib/lessons/`, `app/lib/learning/` (limits, forgetting, privacyContext, rounds, scheduler, researchTerms, draftModel, benchmarkAnswerer), `app/lib/clinical/lessonSources.ts`, `app/lib/memory/migrations/019_learning_scope.sql`, `app/api/lessons/`, `app/lessons/`, `scripts/privacy/`, 15 test files and a helper under `__tests__/`
- Changed: `app/api/llm/route.ts`, `app/api/cases/`, `app/api/knowledge/evidence/route.ts`, `app/api/knowledge/sync/route.ts`, `app/lib/cases/`, `app/lib/clinical/learning.ts`, `app/lib/knowledge/`, `app/lib/llm/config.ts`, `app/lib/memory/` (metrics, storage, rag), `app/lib/learning/patternRecognition.ts`, `app/lib/domain/modeAnalytics.ts`, `components/` (Chat, CaseForm, TopNav), `app/cases/[id]/page.tsx`, `app/knowledge/page.tsx`, `instrumentation.ts`, `eslint.config.mjs`, `plans/REVIEW_01_REMEDIATION.md`, `specs/PRIVATE_LEARNING.md`, `guides/CONFIGURATION.md`, `guides/SETUP.md`, `CHANGELOG.md`

## [Beta Testing Ongoing] - 2026-12-06 (build-time review loop and case checks)

### Added
- **Build-time review loop** (`scripts/review-loop/`, guide: `guides/REVIEW_LOOP.md`). A development tool, not the app's learning loop. Two independent Claude reviewers check test material and propose changes as JSON; the scripts (not the prompts) enforce the rules: both reviewers agree or the other accepts in a cross-check; a change that only adds a red flag needs one reviewer, removing or replacing one needs both; a change is applied only if its old text is there and the job's fixed checks report no new error. Every change is logged with file hashes, and each round saves a copy. Reviewers are calibrated first on planted errors (per error type, with pass marks written before the run); `apply` refuses without a calibration made with the same reviewer brief. The session runner is built; the unattended runner is an interface only. First job: `refine-cases`. Commands: `npm run review-loop -- <command>`.
- **Fixed checks for case files** (`app/lib/benchmarks/clinicalReasoning/caseLint.ts`, `npm run benchmark:cases:lint`): schema and metadata, 5 red flags per new case, short bare terms that match inside other words, terms that repeat the question, the diagnosis shown to the model in the title or procedure, age and population mismatches, personal-detail patterns, and a scorer sanity check. On `cases.v2.draft.json` it reports 1 known error (case-18, "gout" inside "pseudogout") and exits 1; it is not part of CI.
- **28 tests** (`__tests__/review-loop.engine.test.ts`) using fake reviewer replies and no models: decision rules, the one-objection safety rule, patch refusals, the write allowlist, resuming, the audit stop rule, calibration with planted errors from distinct source cases, and case-lint findings.

### Changed
- `scorer.ts`: `normalizeText` is now exported (no behavior change).
- **REVIEW_01 plan**: Evidence M27 records the first run: calibration (a first run was void because the builder reused 3 source cases; fixed and re-run), results per error type (all four safety types 3/3, wrong mode 1/3), 18 reviewer-agreed changes on a working copy, the engine problems found and fixed, and what is not done. The 18 reviewer-agreed case changes are in their own commit on the same PR (revertable alone), not yet audited line by line by the operator.

### Files Modified
- `app/lib/benchmarks/clinicalReasoning/cases.v2.draft.json` (18 reviewer-agreed fixes, separate commit)
- `scripts/review-loop/` (new), `app/lib/benchmarks/clinicalReasoning/caseLint.ts` (new), `__tests__/review-loop.engine.test.ts` (new), `guides/REVIEW_LOOP.md` (new)
- `app/lib/benchmarks/clinicalReasoning/scorer.ts`, `package.json`, `plans/REVIEW_01_REMEDIATION.md`, `CHANGELOG.md`

## [Beta Testing Ongoing] - 2026-12-06 (REVIEW_01 Phase 5 gate: scorer synonyms, 60-case draft, T2/T4/M22 records)

### Added
- **Accepted synonyms in the clinical benchmark scorer** (`app/lib/benchmarks/clinicalReasoning/synonyms.ts`). The scorer now runs both the answer and every expected term through `applySynonyms`, so any listed spelling of a concept matches any other (x-ray/radiograph, CT/computed tomography, physiotherapy/physical therapy, ORIF and other abbreviations, British/American spelling, hyphenation). Abbreviations are rewritten to their long form so existing stems keep matching. A rule may only widen a match; red-flag handling and thresholds are unchanged. Re-scoring the same answers raised 57 scores and lowered none. Scores from before this date are not directly comparable with later ones (noted in `specs/CLINICAL_REASONING_BENCHMARK.md`).
- **8 scorer tests** (`__tests__/clinical.benchmark.scorer.test.ts`), including a regression test for expanded abbreviations and one showing a missed red flag stays missed.
- **60-case orthopedic draft** (`app/lib/benchmarks/clinicalReasoning/cases.v2.draft.json`): the 8 v1 cases plus 52 made-up cases (neutral ids and titles; 40 visible, 20 hidden). Reviewed by a separate Opus 5.5 agent, then terms revised blind (without seeing any model's answers). **Not loaded by anything**: `index.ts` still reads `cases.v1.json`. The joint review by the user and Claude (Q14 tier 1) has not happened yet.

### Changed
- **REVIEW_01 plan** (`plans/REVIEW_01_REMEDIATION.md`): records the four "Gate before Phase 5" items and ticks them, with Evidence blocks M22 (800 lesson drafts, restarted from draft 1), M24 (T2 pair test failed a second time: Gemma 4 E4B ran out of GPU memory), M25 (T4 privacy detectors) and M26 (the 60-case set). Results are in the plan; no product code behind them changed.

### Files Modified
- `app/lib/benchmarks/clinicalReasoning/scorer.ts` (one import, `normalizeText` ends with `applySynonyms`)
- `app/lib/benchmarks/clinicalReasoning/synonyms.ts` (new)
- `app/lib/benchmarks/clinicalReasoning/cases.v2.draft.json` (new)
- `__tests__/clinical.benchmark.scorer.test.ts`
- `specs/CLINICAL_REASONING_BENCHMARK.md`
- `plans/REVIEW_01_REMEDIATION.md`
- `CHANGELOG.md`

## [Beta Testing Ongoing] - 2026-12-05 (REVIEW_01 Phase 4 and REVIEW_02 R02-M3: Landed SHAs)

### Changed
- **REVIEW_01 plan** (`plans/REVIEW_01_REMEDIATION.md`): replaces the `Landed: not yet` lines of R1-27, R1-28, R1-29 and R1-56 with the merge of PR #60 (`f9f637d`). Phase 4 is on `main`; R1-30 landed earlier (`1757fc9`).
- **REVIEW_02 plan** (`plans/REVIEW_02_REMEDIATION.md`): ticks R02-M3 with the merge of PR #61 (`bb1c9af`).

### Files Modified
- `plans/REVIEW_01_REMEDIATION.md`
- `plans/REVIEW_02_REMEDIATION.md`
- `CHANGELOG.md`

## [Beta Testing Ongoing] - 2026-12-05 (REVIEW_02 R02-M3: retrieved text out of the system prompt; tools honour the toggle)

### Fixed
- **Retrieved text no longer has system authority (R02-M3).** Memory, the patient case, knowledge, evidence and references were appended to the system prompt. They are now one delimited user-role message in front of the newest question (`app/lib/llm/contextMessage.ts`), marked as background and not instructions, with the two marker phrases rewritten inside retrieved text so it cannot close its own block. The system prompt is the standing instructions plus one fixed paragraph, added only when a block is sent. This is the code behind CodeQL alert #27 (system prompt injection).
- **A tool the model names but was not offered no longer runs.** `executeTools` runs only tools that `getTools()` lists; others get `Tool X is not enabled` and their handler never loads.
- **The chat's Tools toggle now gates tools.** The strategy used to override it; now tools need the toggle on and the strategy allowing them.
- **The mode a client sends is checked.** `manualModeOverride` selects one of the app's mode definitions; it was used unchecked, so an unknown value crashed the request with a 500 (the lookup returned nothing) and CodeQL still traced it into the system prompt. `parseInteractionMode` (`app/lib/domain/modeDefinitions.ts`) now returns the app's own mode name or refuses the request with HTTP 400 before anything is saved or sent to a model. The chat screen only sends valid modes.

### Changed
- `getTools` moved to `app/lib/tools/enabled.ts` (still exported from `app/lib/tools`). The R1-27 size fitting counts the context frame and returns the kept blocks separately.
- **Docs**: `guides/TOOLBAR.md`, `guides/CONFIGURATION.md` and `app/lib/memory/README.md` describe the new layout and the toggle.
- **REVIEW_02 plan**: a progress note on R02-M3 (box stays unticked until the commit is on `main`, per the plan's rule).
- **F21a** (`__tests__/review01.streaming-ui.test.tsx`) now waits for the context note. It checked for it at once, but the chat screen sets it when the stream closes, so the test failed about once in four full runs while lint and build ran in parallel.

### Added
- **F22** (`__tests__/review02.m3.test.ts`, `__tests__/tools.test.ts`): 10 tests. Two older tool tests were changed because they ran tools with no flag set.

### Files Modified
- `app/api/llm/route.ts`
- `app/lib/llm/promptFit.ts`
- `app/lib/domain/modeDefinitions.ts`
- `app/lib/llm/contextMessage.ts` (new)
- `app/lib/tools/executor.ts`, `app/lib/tools/index.ts`, `app/lib/tools/enabled.ts` (new)
- `__tests__/review02.m3.test.ts` (new), `__tests__/tools.test.ts`, `__tests__/review01.models.test.ts`
- `guides/TOOLBAR.md`, `guides/CONFIGURATION.md`, `app/lib/memory/README.md`
- `plans/REVIEW_02_REMEDIATION.md`
- `CHANGELOG.md`

## [Beta Testing Ongoing] - 2026-12-05 (REVIEW_01 Phase 4: R1-27 model sizes, R1-29 streaming, R1-56 Meditron removed)

### Added
- **Each model's real context size (R1-27, R02-M4).** `app/lib/llm/contextSize.ts` holds one entry per model with its trained length and the largest size tested here (BioMistral 2,048 from its model card; Gemma 4 12B and E4B and Qwen3.5-9B 16,384), reads the server's size from `/props`, and uses the smaller. Every model call (route, chain steps, ensemble votes, tool loop) lowers its reply limit so prompt plus reply fit, logs it, and refuses with a clear message (HTTP 413) when fewer than 256 tokens are left. `app/lib/llm/promptFit.ts` cuts an oversized prompt by whole blocks (references, evidence, knowledge, memory), then older messages, and never the patient case, the standing instructions or the newest message. The reply and the chat screen say what was left out (`contextNote`).
- **Streaming (R1-29, D8).** With `stream: true` the workflow answers as server-sent events: progress per step, the last step's text as it is written, and a final event holding exactly the saved answer. Cancel closes the connection and aborts every open model request; nothing is saved. The chat screen shows progress, live text, a Cancel button and the server's error text.
- **`LLM_SECOND_MODEL`.** Optional second model for the draft round; unset by default.
- **F18 to F21** (`review01.models.test.ts`, `review01.streaming.test.ts`, `review01.streaming-ui.test.tsx`): 27 tests.
- **R1-28, the whole workflow with real models.** Run on the documented setup without Meditron: BioMistral at `-c 2048`, the embedding server, a separate Chroma container, the app on a copy with empty data. All 8 benchmark cases ran the full workflow with no errors (10 to 24 s each, text streamed), and Cancel stopped the real model request. BioMistral's answers were one "Assessment" paragraph of 317 to 595 characters, as in M16.
- **Why BioMistral stops after one paragraph (diagnostic).** The model ends itself: after "Assessment:" its end token is the most likely next token (28.8%), and with that token banned it does not write the other headings but loops. It is a further-pretrained text model, not an assistant; no prompt or setting change fixes it. Recorded under R1-28 with three ways forward.

### Changed
- **Meditron removed from the app (R1-56, D24).** The model list, fallbacks, strategies, learning code and chat label no longer name it; the workflow drafts with BioMistral alone unless `LLM_SECOND_MODEL` is set. `LLM_FALLBACK_MODELS` defaults to `biomistral-7b-instruct`. The weights column keeps its stored name `meditron_weight` (read as `second_weight`); `/api/subspecialty` `set_weights` takes `secondWeight` instead of `meditronWeight`. README, `guides/SETUP.md`, `guides/CONFIGURATION.md` and the strategy and learning READMEs no longer tell anyone to run Meditron.
- **Prompt size is counted by the model server's tokenizer (`/tokenize`)**, not estimated. R1-28 found the estimate (3 characters per token) refused the refine and review steps in 4 of 8 real cases; the server counted 1,269 tokens where the app said 1,690. The estimate remains as a fallback.
- **BioMistral replies are shorter and carry less retrieved background**, because the app now keeps prompt plus reply inside 2,048 tokens.
- **REVIEW_01 plan** (`plans/REVIEW_01_REMEDIATION.md`): ticks R1-27, R1-29 and R1-56 with how each was fixed. R1-28 (real-model test) stays open and waits for the operator's approval.

### Files Modified
- `app/api/llm/route.ts`
- `app/api/subspecialty/route.ts`
- `app/lib/llm/config.ts`
- `app/lib/llm/resilience.ts`
- `app/lib/llm/timeout.ts`
- `app/lib/clinical/subspecialty.ts`
- `app/lib/learning/patternRecognition.ts`
- `app/lib/learning/qualityPredictor.ts`
- `app/lib/strategy/baseStrategy.ts`
- `app/lib/strategy/context.ts`
- `app/lib/strategy/orchestrator.ts`
- `app/lib/strategy/implementations/adaptiveStrategy.ts`
- `app/lib/strategy/implementations/complexityStrategy.ts`
- `app/lib/strategy/implementations/workflowStrategy.ts`
- `app/lib/strategy/resources/constraints.ts`
- `app/lib/strategy/workflows/chain.ts`
- `app/lib/strategy/workflows/ensemble.ts`
- `components/Chat.tsx`
- `app/lib/llm/contextSize.ts` (new)
- `app/lib/llm/promptFit.ts` (new)
- `app/lib/llm/sse.ts` (new)
- `app/lib/strategy/workflows/events.ts` (new)
- `__tests__/review01.models.test.ts` (new)
- `__tests__/review01.streaming.test.ts` (new)
- `__tests__/review01.streaming-ui.test.tsx` (new)
- `__tests__/llm.config.test.ts`, `__tests__/strategy.orchestrator.test.ts`, `__tests__/domain.mode-analytics.integration.test.ts`
- `README.md`, `guides/SETUP.md`, `guides/CONFIGURATION.md`, `app/lib/strategy/README.md`, `app/lib/learning/README.md`
- `plans/REVIEW_01_REMEDIATION.md`
- `CHANGELOG.md`

## [Beta Testing Ongoing] - 2026-12-05 (REVIEW_01: R1-50 Landed SHA)

### Changed
- **REVIEW_01 plan** (`plans/REVIEW_01_REMEDIATION.md`)
  - Replaces R1-50's `**Landed**: not yet` line with the merge commit of PR #58 (`fd24c17`). Phase 3 is on `main`.

### Files Modified
- `plans/REVIEW_01_REMEDIATION.md`
- `CHANGELOG.md`

## [Beta Testing Ongoing] - 2026-12-05 (REVIEW_01: R1-50, votes no longer change settings)

### Fixed
- **A vote no longer changes temperature, token limit or tool use (D16).** The feedback route (`app/api/feedback/route.ts`) stopped writing votes to the parameter tuner and the quality predictor, and the workflow and adaptive strategies no longer read `parameterTuner.getRecommendation`. Before, 12 votes moved the adaptive strategy's temperature from 0.3 to 0.9. Old tuner and predictor rows are left in place.
- **A "not helpful" vote flags its answer for review.** The feedback reply has `flaggedForReview`, true when a negative vote was stored. It is read from the stored vote; no new table. It changes no setting.

### Changed
- **Analytics reply and dashboard.** `/api/analytics` no longer serves the `parameters` and `quality` types, and the Learning Dashboard drops its "Parameter Tuning" and "Quality Prediction" tabs. The feedback reply drops `parameterTuning` and `qualityPrediction` from `saved` and `learningUpdated`.
- **Docs** (`app/lib/learning/README.md`) now say that votes change no setting.
- **REVIEW_01 plan** (`plans/REVIEW_01_REMEDIATION.md`): ticks R1-50 with `Landed: not yet`. Phase 3 is complete.

### Added
- **F17** (`__tests__/review01.statistics.test.ts`): votes change no setting in the next decision, the tuner and predictor stay empty, a "not helpful" vote is flagged, and the analytics reply has no tuner or predictor figures.

### Files Modified
- `app/api/feedback/route.ts`
- `app/api/analytics/route.ts`
- `app/lib/strategy/implementations/workflowStrategy.ts`
- `app/lib/strategy/implementations/adaptiveStrategy.ts`
- `components/LearningDashboard.tsx`
- `app/lib/learning/README.md`
- `__tests__/review01.statistics.test.ts`
- `plans/REVIEW_01_REMEDIATION.md`
- `CHANGELOG.md`

## [Beta Testing Ongoing] - 2026-12-05 (REVIEW_01: R1-17 Landed SHA)

### Changed
- **REVIEW_01 plan** (`plans/REVIEW_01_REMEDIATION.md`)
  - Replaces R1-17's `**Landed**: not yet` line with the merge commit of PR #56 (`bc8ca48`).

### Files Modified
- `plans/REVIEW_01_REMEDIATION.md`
- `CHANGELOG.md`

## [Beta Testing Ongoing] - 2026-12-05 (REVIEW_01: R1-17, BioMistral chat format)

### Fixed
- **A question after an unanswered one no longer breaks the single-model fallback.** BioMistral's chat template refuses two user turns in a row (HTTP 400, "Conversation roles must alternate"), which is what the history held after an error bubble was left out of the request (R1-15). `prepareHistory` (`app/lib/llm/history.ts`) now joins consecutive same-role turns in order, so no text is dropped, and `app/api/llm/route.ts` uses it. The model chain's calls (one system and one user message) were not affected.

### Added
- **Chat-format check** (`__tests__/review01.chat-format.test.ts`): an always-run test that histories of 1 to 20 questions start with a user turn and alternate, and an opt-in live check (`R01_APPLY_TEMPLATE_URL`) that sends the app's real messages to BioMistral's `/apply-template`.

### Changed
- **REVIEW_01 plan** (`plans/REVIEW_01_REMEDIATION.md`)
  - Records M23, the template check run with BioMistral alone (documented command plus `-c 2048`; swap stayed at 1.65 GB and free memory never fell below 38%), and ticks R1-17 with `Landed: not yet`.

### Files Modified
- `app/api/llm/route.ts`
- `app/lib/llm/history.ts`
- `__tests__/review01.chat-format.test.ts`
- `plans/REVIEW_01_REMEDIATION.md`
- `CHANGELOG.md`

## [Beta Testing Ongoing] - 2026-12-05 (REVIEW_01: Landed SHAs)

### Changed
- **REVIEW_01 plan** (`plans/REVIEW_01_REMEDIATION.md`)
  - Replaces the 27 `**Landed**: not yet` lines with the merge commit of PR #54 (`1757fc9`): R1-01 to R1-16, R1-18 to R1-26, R1-30 and R1-38. R1-09 is on `main` but stays unticked (streamed text and a spoken reply are untested).

### Files Modified
- `plans/REVIEW_01_REMEDIATION.md`
- `CHANGELOG.md`

## [Beta Testing Ongoing] - 2026-12-05 (REVIEW_01: tests first, patient separation, honest answers and statistics)

### Added
- **27 REVIEW_01 tests, plus 19 more checks** (`__tests__/review01.*`, `__tests__/helpers/review01-env.ts`). They run the real route, storage, migrations and screens in a temporary folder; only the models, the knowledge base and the vector database are replaced. Against the unmodified code on `main` all 29 first-batch tests failed; with this change they pass. Five more checks run against a real, temporary Chroma server and are skipped unless `R01_CHROMA_PORT` is set (start command at the top of `review01.real-chroma.test.ts`).
- **Conversation owner** (migration `018_conversation_owner.sql`): each conversation has at most one owning patient. Conversations linked to two patients, and every conversation saved before this with no patient, stay saved but are kept out of search (D13). Also adds `search_queries.conversation_id` and a `pending_chroma_deletions` queue.
- **A patient's saved chat comes back after a reload** (`GET /api/cases/[id]/chat`, D4), and the chat keeps one separate chat per patient plus one for no patient (D1).
- **Deleting a patient deletes their chats** (D5, Q20): chats, summaries, logged question text, search copies and imaging records. It needs a confirmation that shows what will be removed (`GET /api/cases/[id]/deletion-preview`, `DELETE /api/cases/[id]?confirm=true`). Search copies that cannot be removed (for example Chroma is off) are reported and retried until they are gone.
- **A time limit that stops each model call** (`app/lib/llm/timeout.ts`), with a clear message at 30 minutes.

### Changed
- **Patient separation** (R1-02 to R1-11, R1-38)
  - A request whose patient and conversation do not match is refused (404 or 409) before anything is saved, searched or sent to a model; the conversation, its owner and the case link are created in one transaction.
  - Memory search reads only the owner's conversations: a patient's own chats, or chats with no patient. There is no search across everything. The keyword search now takes a list of conversation IDs and returns nothing for an empty list.
  - Replies, errors and votes go to the chat that sent them, not the one on screen. Every reply, including errors, carries the conversation ID so a retry reuses it.
  - Linking a conversation by hand sets its owner and refuses another patient's conversation; the case page shows why.
  - Deleting the profile with Chroma off reports the error and finishes the deletion later.
- **Answers** (R1-12 to R1-16)
  - A failed step in the model chain is never shown as an answer; the last good draft is kept, the reply says which checks did not run, and if every step fails the request fails.
  - A finished answer is kept, with a warning, when saving it fails, and no second model call is made.
  - The saved answer names the model whose text was used.
  - Error bubbles are not sent to the model, and the history sent starts with a user message.
- **Votes and statistics** (R1-18 to R1-26)
  - One decision counts once however many votes it has (on the saved data: 31, not 52). A quality of 0 stays 0. A vote for a missing mode record is saved.
  - A vote reports what was saved and returns an error when nothing was.
  - Scores come from votes only: with no votes the dashboard shows "No votes yet" instead of 80%. Speed is read from the database the outcomes are written to. The analytics reply lists only strategies that exist, and the Strategy tab shows a message instead of a blank page.
- **Time limit** (R1-30, D9): 30 minutes for each model call (was capped at 20 without a message). A setting outside 10 to 30 minutes is reported and cut. Docs updated. Local `.env.local` changed from 3600000 to 1800000.
- **REVIEW_01 plan** (`plans/REVIEW_01_REMEDIATION.md`)
  - Ticks R1-01 to R1-16 (except R1-09 and R1-17), R1-18 to R1-26, R1-30 and R1-38, each with how it was fixed and a `Landed: not yet` line. New working method: tick when implemented and verified, and add the `main` SHA to the Landed line after the merge.
  - R1-09 stays open (streamed text and a spoken reply are not tested). R1-17, R1-27 to R1-29, R1-50 and R1-56 are untouched.
- **Existing tests changed:** two expectations in `domain.mode-analytics.integration.test.ts` (an unvoted interaction has no score), the timeout test in `llm.config.test.ts`, and the chain mocks in `strategy.orchestrator.test.ts`.

### Notes
- Migration `018` runs the next time the app starts.
- The database now overwrites deleted content (`secure_delete`), so a deleted patient's text is not left in the file.
- Not changed by design: votes still feed the tuner and the quality predictor (R1-50).

### Files Modified
- `app/api/llm/route.ts`, `app/api/feedback/route.ts`, `app/api/analytics/route.ts`, `app/api/profile/route.ts`, `app/api/cases/[id]/route.ts`, `app/api/cases/[id]/link/route.ts`
- New: `app/api/cases/[id]/chat/route.ts`, `app/api/cases/[id]/deletion-preview/route.ts`, `app/lib/cases/scope.ts`, `app/lib/cases/deletion.ts`, `app/lib/llm/history.ts`, `app/lib/llm/timeout.ts`, `app/lib/memory/migrations/018_conversation_owner.sql`
- `app/lib/memory/` (`index.ts`, `schemas.ts`, `storage/sqlite.ts`, `rag/index.ts`, `rag/retrieval.ts`), `app/lib/cases/index.ts`, `app/lib/llm/config.ts`
- `app/lib/strategy/` (`analytics/tracker.ts`, `manager.ts`, `orchestrator.ts`, `types.ts`, `workflows/chain.ts`, `workflows/ensemble.ts`, `implementations/*`), `app/lib/domain/modeAnalytics.ts`, `app/lib/learning/patternRecognition.ts`, `app/lib/system/performance.ts`
- `components/Chat.tsx`, `components/CaseForm.tsx`, `components/LearningDashboard.tsx`, `components/LeftToolbar.tsx`, `app/cases/[id]/page.tsx`
- `README.md`, `app/lib/strategy/README.md`, `guides/CONFIGURATION.md`, `guides/TESTING.md`, `plans/REVIEW_01_REMEDIATION.md`, `CHANGELOG.md`
- Tests: `__tests__/review01.*`, `__tests__/helpers/review01-env.ts`, and the three changed existing tests above

## [Beta Testing Ongoing] - 2026-12-05 (Gate Step 2 ticked)

### Changed
- **REVIEW_01 plan** (`plans/REVIEW_01_REMEDIATION.md`)
  - Ticks Gate Step 2 with the merge commit of PR #51 (`d6a6de2`). All four gate steps are now done, so Phase 0 (R1-01) can start.
  - Renames the heading "Next step: Gate Step 2, the on-machine tests (T1 to T4)" to "Gate Step 2: the on-machine tests (done 2026-12-05)", and updates the Phase 5 gate's link to it.
- **CI** (`.github/workflows/ci.yml`)
  - Sets `ONNXRUNTIME_NODE_INSTALL: skip`, so `npm ci` on GitHub's Linux machines no longer downloads onnxruntime's CUDA files from api.nuget.org. CI has no GPU and never used them, and that download timing out failed the Test job and then the Lint job on 2026-12-05.

### Files Modified
- `plans/REVIEW_01_REMEDIATION.md`
- `.github/workflows/ci.yml`
- `CHANGELOG.md`

## [Beta Testing Ongoing] - 2026-12-05 (Long text, pair test, lesson drafting, gate narrowed)

### Changed
- **REVIEW_01 plan** (`plans/REVIEW_01_REMEDIATION.md`)
  - Records the long-text test (M20): made-up clinic lists of up to about 12,500 tokens with planted wristband codes. Gemma 4 12B found 120 of 120 codes, Gemma 4 E4B 119, Qwen Q4 117, Qwen Q5 113, Apertus 41 and BioMistral 5 of 60. BioMistral answered only the first question and gave empty answers on the largest lists, well below the 8,192 tokens the app assumes.
  - Records the pair test under real load (M21), Gemma 4 E4B with Qwen Q4: it failed in the first minute when macOS refused E4B's GPU memory. Records the test-script mistake that hid the errors, and its fix.
  - Records part 1 of the lesson-drafting test (M22, 179 of 800 drafts): with the JSON schema on, every draft passed; with it off, almost every draft was correct JSON inside a code fence.
  - New decision D25: Gate Step 2 now covers only what Phases 0 to 4 depend on, and is complete. The pair re-run, the rest of the lesson test, T4 and the 60-case set move to a new gate at the start of Phase 5. BioMistral through the app moves to Phase 4 (R1-28).
- **Private learning spec** (`specs/PRIVATE_LEARNING.md`)
  - Section 6 adds the four layers a lesson draft passes through: the server's JSON schema, a small logged normaliser, a strict validator using the same schema, and a one-line reject record. R1-42 points to it.

### Files Modified
- `plans/REVIEW_01_REMEDIATION.md`
- `specs/PRIVATE_LEARNING.md`
- `CHANGELOG.md`

## [Beta Testing Ongoing] - 2026-12-04 (Qwen Q5_K_M on the benchmark cases)

### Changed
- **REVIEW_01 plan** (`plans/REVIEW_01_REMEDIATION.md`)
  - Records Qwen3.5-9B Q5_K_M on the 8 benchmark cases (M19), run exactly as the Q4_K_M test (M13) with only the file changed, and reviewed side by side with the Q4 answers.
  - Q5 gave the better answer in 5 of 8 cases and Q4 in 1, and with thinking on Q5 answered 5 cases against Q4's 3. Each case ran once, so this leans towards Q5 without proving it. Q5 is about 23% slower and still runs out of answer limit with thinking on in 3 of 8 cases.
  - Every answer from both versions still shows the M15 problems, some of them dangerous. The model choice stays open until the full re-run. Gate Step 2 stays open.

### Files Modified
- `plans/REVIEW_01_REMEDIATION.md`
- `CHANGELOG.md`

## [Beta Testing Ongoing] - 2026-12-04 (Roadmap Phase 9: writer and checker on separate Macs)

### Added
- **Roadmap Phase 9** (`plans/ROADMAP.md`)
  - One model writes the answer and a different model checks each claim against the retrieved sources, each on its own Mac. The checker replaces today's same-model "refine and expand" and "do NOT shorten" review steps.
  - Hardware: the Mac mini runs the writer, and the MacBook Air runs the app and the checker. A third Mac for the app alone is a later option.
  - Lists the checks to make before the checker is trusted: how often it is right when it flags a claim, answers with and without it, and the added wait per answer.
  - Starts after the REVIEW_01 and REVIEW_02 remediations are complete. The writer model is chosen by Gate Step 2.

### Files Modified
- `plans/ROADMAP.md`
- `CHANGELOG.md`

## [Beta Testing Ongoing] - 2026-12-04 (Qwen Q5_K_M speed test; full re-run planned)

### Changed
- **REVIEW_01 plan** (`plans/REVIEW_01_REMEDIATION.md`)
  - Records Qwen3.5-9B Q5_K_M (M18), run exactly as the Q4_K_M speed test (M5) with only the file changed: 14.7 and 14.5 tokens per second, about 9% slower than Q4. With 200 tokens it gave no answer; with 1,500 it answered in 781.
  - Adds Qwen Q5_K_M on the 8 benchmark cases to the "Still to do" list, so Q5 can be compared with Q4 on both tests.
  - Adds a full re-run of every model test, done the way the app runs the models, after the current list. Until then, new tests copy the earlier method so the results stay comparable. Gate Step 2 stays open.

### Files Modified
- `plans/REVIEW_01_REMEDIATION.md`
- `CHANGELOG.md`

## [Beta Testing Ongoing] - 2026-12-04 (BioMistral and Meditron tests; test rules; Meditron removal planned)

### Changed
- **REVIEW_01 plan** (`plans/REVIEW_01_REMEDIATION.md`)
  - Records BioMistral on the 8 benchmark cases (M16): every answer stopped after one heading or one paragraph. A four-way check shows it never wrote a full answer, and the app's instructions make it stop at once.
  - Records Meditron on the same cases (M17): the server caps it at 2,048 tokens, no answer answered the case, and the run pushed data moved to disk to 8.8 GB.
  - Adds test rules: record what else is running before each test, run each model within its trained length, and stop if data moved to disk passes 12 GB.
  - Decides to remove Meditron from the app (D24) and adds the task (R1-56). The app test (R1-28) runs without it. Gate Step 2 stays open.

### Files Modified
- `plans/REVIEW_01_REMEDIATION.md`
- `CHANGELOG.md`

## [Beta Testing Ongoing] - 2026-12-04 (First on-machine model tests; D12 amended)

### Changed
- **REVIEW_01 plan** (`plans/REVIEW_01_REMEDIATION.md`)
  - Records the first on-machine model tests (M1 to M11): chat format, solo speed and two models loaded together. BioMistral refuses a history that starts with an assistant message.
  - Records the thinking on/off review of three models on the 8 benchmark cases (M12 to M15). Gemma 4 12B gave the best answers but strained memory. Every model leaned towards surgery; the app's mode prompts are a likely cause.
  - Amends D12: models may be trained only on made-up cases, published cases and approved lessons, never on chats. Each trained version needs the safety benchmark and the operator's approval.
  - Gate Step 2 stays open; what is left is listed in the plan.
- **Private learning design** (`specs/PRIVATE_LEARNING.md`)
  - Three lines updated to match the amended D12.

### Files Modified
- `plans/REVIEW_01_REMEDIATION.md`
- `specs/PRIVATE_LEARNING.md`
- `CHANGELOG.md`

## [Beta Testing Ongoing] - 2026-12-03 (Two-model design and test answers)

### Changed
- **Private learning design** (`specs/PRIVATE_LEARNING.md`)
  - Adds section 8.3: how the two models work together and learn from scored results (D20). Not built yet.
  - Model disagreements go on the review list (D21). Lessons only from made-up benchmark cases skip the 7-patient count (D22). The safety retest covers both models (D23).
- **REVIEW_01 plan** (`plans/REVIEW_01_REMEDIATION.md`)
  - Records D20 to D23 and the answers on how tests T1 to T4 will run. No test has run.

### Files Modified
- `plans/REVIEW_01_REMEDIATION.md`
- `specs/PRIVATE_LEARNING.md`
- `CHANGELOG.md`

## [Beta Testing Ongoing] - 2026-12-01 (DOCS_REORG R5)

### Changed
- **Setup and safety** (`README.md`, `guides/SETUP.md`, PR template)
  - Network exposure warning and loopback commands, the Meditron server, what Research mode sends, the code execution claim, Node 24, commands, features and the API table.
- **Operating guides**
  - `guides/TOOLBAR.md` and `guides/MODE_VOTING.md` describe the current controls, modes, IDs and paths.
  - `guides/MEMORY_RELEASE_CHECKLIST.md` has a rollback through toolbar controls and saved preferences (not yet run; C-06 stays open).
  - `guides/TESTING.md` adds benchmark operations and clinician review.
- **Specs beside the code** (`app/lib/*/README.md`)
  - Memory, strategy, learning, domain, voice and DL codegen describe the current code.
- **Dated notes**
  - Superseded guides, incidents, the roadmap, three audits and two plans.
- **Reorganization plan** (`plans/DOCS_REORG.md`)
  - Records R5: C-01 to C-05 and C-07 to C-16 complete; C-06 open.

### Files Modified
- `.github/PULL_REQUEST_TEMPLATE.md`
- `README.md`
- `app/lib/dl-codegen/README.md`
- `app/lib/domain/README.md`
- `app/lib/learning/README.md`
- `app/lib/memory/README.md`
- `app/lib/strategy/README.md`
- `app/lib/voice/README.md`
- `audits/OPTIMIZATION_AUDIT.md`
- `audits/REVIEW_01.md`
- `audits/ROADMAP_VERIFICATION.md`
- `guides/DL_CODEGEN_INTEGRATION.md`
- `guides/MEMORY_FILE_MANIFEST.md`
- `guides/MEMORY_INTEGRATION_GUIDE.md`
- `guides/MEMORY_RELEASE_CHECKLIST.md`
- `guides/MODE_VOTING.md`
- `guides/README.md`
- `guides/SETUP.md`
- `guides/TESTING.md`
- `guides/TOOLBAR.md`
- `guides/VOICE_QUICK_TEST.md`
- `incidents/SPEECH_DETECTION_FIX.md`
- `incidents/UNDICI_TIMEOUT_FIX.md`
- `incidents/VOICE_OPTIMIZATION.md`
- `plans/IMPLEMENT_BENCHMARKS.md`
- `plans/IMPROVEMENTS.md`
- `plans/ROADMAP.md`
- `plans/DOCS_REORG.md`
- `CHANGELOG.md`

## [Beta Testing Ongoing] - 2026-12-01 (DOCS_REORG R4)

### Added
- **Configuration guide** (`guides/CONFIGURATION.md`)
  - The 91 environment variables read outside tests and legacy scripts, plus the per-model URL pattern, with defaults and effects taken from the code.
- **Testing guide** (`guides/TESTING.md`)
  - Checks, CI jobs, the test suite, clinical benchmarks and memory checks.
- **REVIEW_02 remediation plan** (`plans/REVIEW_02_REMEDIATION.md`)
  - The 29 findings' tasks and Done-when lines, progress notes, and the REVIEW_01 patch states at `647b381`.

### Changed
- **Pointer lines**
  - `README.md` §Configuration and §Scripts point to the new guides.
  - `audits/REVIEW_02.md` gets a `Remediation plan` header line and dated notes at its checklist and reconciliation table. Its recorded text is unchanged.
- **Notes on two findings**
  - R02-H8 (audit and remediation plan): code execution may be reachable after a failed combined workflow. From reading the code; not reproduced.
  - R02-M7 (remediation plan): the operator decided `DicomViewer.tsx` will be wired in.
- **Folder indexes**
  - `guides/README.md` lists the two new guides and drops the `Pending R4` line; `plans/README.md` lists the remediation plan as open.
- **Reorganization plan** (`plans/DOCS_REORG.md`)
  - Marks R4 complete.

### Files Modified
- `guides/CONFIGURATION.md`
- `guides/TESTING.md`
- `plans/REVIEW_02_REMEDIATION.md`
- `README.md`
- `audits/REVIEW_02.md`
- `guides/README.md`
- `plans/README.md`
- `plans/DOCS_REORG.md`
- `CHANGELOG.md`

## [Beta Testing Ongoing] - 2026-12-01 (DOCS_REORG R3)

### Changed
- **Documentation moves** (22 Markdown files + 1 JSON template, `git mv`)
  - `docs/` top-level docs move to `guides/` and `incidents/`.
  - `docs/audits/*` moves to `plans/`, `specs/`, `audits/`, or `guides/` per file type.
  - `app/lib/memory/`, `app/lib/voice/` and `app/lib/dl-codegen/` non-README docs move to `guides/` or `incidents/`.
  - After the moves, no tracked file remains in `docs/` (the git-ignored `docs/STARTUP.md` and `docs/build/` stay, untouched).
  - The 22 moved Markdown files get the `Type` / `Status` / `Last verified` label header at their new paths; the JSON template gets no header.
- **Report directory** (`scripts/lib/clinical-benchmark-core.mjs`)
  - `DEFAULT_REPORT_DIR` now points at `audits/reports` instead of `docs/audits/reports` (A2).
- **Reference repoints**
  - `README.md`, `app/lib/memory/README.md`, `app/lib/voice/README.md`: directory-tree entries and links for the moved files updated or removed.
  - `audits/REVIEW_02.md`, `incidents/VOICE_OPTIMIZATION.md`, `incidents/SPEECH_DETECTION_FIX.md`, `guides/VOICE_QUICK_TEST.md`, `guides/DL_CODEGEN_INTEGRATION.md`: relative links repointed for their new depth/location.
  - `audits/OPTIMIZATION_AUDIT.md`: its 22 previously broken evidence links now resolve.
  - `research/FEATURE_UPDATES_BRANCH.md`: its one live link to `REVIEW_02.md` repointed; its historical record of the deleted branch is left as written.
  - `plans/README.md`: "Frozen references" section lists the recorded-evidence and historical citers left pointing at pre-move paths on purpose (CHANGELOG.md, audit/plan evidence text, the branch record).
- **Folder indexes**
  - The moved docs are listed in the `plans/`, `audits/`, `guides/`, `specs/` and `incidents/` READMEs; the `Pending R3` lines are removed.
- **Reorganization plan** (`plans/DOCS_REORG.md`)
  - Marks R3 complete.

### Files Modified
- `README.md`
- `app/lib/memory/README.md`
- `app/lib/voice/README.md`
- `research/FEATURE_UPDATES_BRANCH.md`
- `scripts/lib/clinical-benchmark-core.mjs`
- `plans/README.md`
- `audits/README.md`
- `guides/README.md`
- `specs/README.md`
- `incidents/README.md`
- `plans/DOCS_REORG.md`
- `CHANGELOG.md`
- 22 Markdown files + 1 JSON template moved (`git mv`) and relabeled — see `plans/DOCS_REORG.md` R3's move table for the full old-path → new-path list.

## [Beta Testing Ongoing] - 2026-12-01 (DOCS_REORG R2)

### Changed
- **Documentation labels**
  - Adds the `Type` / `Status` / `Last verified` header to the seven docs that stay beside the code.
  - Header only; no other text is changed and no files are moved.
- **Reorganization plan** (`plans/DOCS_REORG.md`)
  - Marks R2 complete.

### Files Modified
- `app/lib/memory/README.md`
- `app/lib/strategy/README.md`
- `app/lib/learning/README.md`
- `app/lib/domain/README.md`
- `app/lib/voice/README.md`
- `app/lib/dl-codegen/README.md`
- `scripts/legacy/README.md`
- `plans/DOCS_REORG.md`
- `CHANGELOG.md`

## [Beta Testing Ongoing] - 2026-12-01 (DOCS_REORG R1)

### Added
- **Documentation folders and indexes**
  - Adds the `guides/`, `specs/`, and `incidents/` folders.
  - Adds a `README.md` index to each of `plans/`, `audits/`, `guides/`, `specs/`, `incidents/`, and `research/`.
  - Documentation only; no files are moved.

### Changed
- **Reorganization plan** (`plans/DOCS_REORG.md`)
  - Marks R1 complete and notes that the test gate now runs on Node 24.

### Files Modified
- `plans/README.md`
- `audits/README.md`
- `guides/README.md`
- `specs/README.md`
- `incidents/README.md`
- `research/README.md`
- `plans/DOCS_REORG.md`
- `CHANGELOG.md`

## [Beta Testing Ongoing] - 2026-12-01 (`feature/updates` record)

### Added
- **Branch record** (`research/FEATURE_UPDATES_BRANCH.md`)
  - Describes the work that exists only on the local `feature/updates` branch, which is to be deleted: missing review fixes, features, constants, tests, and local data files.
  - A description only; the branch's code is not included.

### Changed
- **Reorganization plan** (`plans/DOCS_REORG.md`)
  - Records decision A7 and adds the `research/` folder.

### Files Modified
- `research/FEATURE_UPDATES_BRANCH.md`
- `plans/DOCS_REORG.md`
- `CHANGELOG.md`

## [Beta Testing Ongoing] - 2026-12-01 (DOCS_REORG R0)

### Added
- **Documentation audit** (`audits/2026-12-01_DOCS_AUDIT.md`)
  - Checks the 34 tracked Markdown files against the code at `ebc50d8`: 7 high, 18 medium, and 6 low findings.
- **Documentation reorganization plan** (`plans/DOCS_REORG.md`)
  - Maps each document to a purpose-named folder and sets out phases R0–R6. R0 (adoption) is complete.
  - Documentation only; no files are moved and no findings are fixed by this change.

### Files Modified
- `audits/2026-12-01_DOCS_AUDIT.md`
- `plans/DOCS_REORG.md`
- `CHANGELOG.md`

## [Beta Testing Ongoing] - 2026-12-01

### Added
- **REVIEW_02 audit document** (`docs/audits/REVIEW_02.md`)
  - Records a full review of `main` at `9b3ae72`: 4 critical, 8 high, 10 medium, and 7 low findings.
  - Each finding has a task checkbox, evidence, impact, and completion criteria.
  - Includes a validation snapshot, a reconciliation with `REVIEW_01`, and reproduction commands.
  - Documentation only; no findings are fixed by this change.

### Files Modified
- `docs/audits/REVIEW_02.md`
- `CHANGELOG.md`

## [Beta Testing Ongoing] - 2026-02-28

### Added
- **Clinical reasoning benchmark runtime (dual-target)**
  - Added machine-readable v1 fixtures for all 8 benchmark cases.
  - Added rubric/type system covering all 8 scoring dimensions and hard thresholds.
  - Added deterministic scorer with per-dimension 0-4 scoring, notes, and pass/fail evaluation.
  - Added hybrid clinician-review aggregation with disagreement and adjudication handling.
- **Benchmark execution scripts**
  - Added decision-support runner (`benchmark-clinical-decision-support.mjs`).
  - Added LLM runner (`benchmark-clinical-llm.mjs`).
  - Added combined orchestrator (`benchmark-clinical-reasoning.mjs`) with merged reporting.
  - Added shared benchmark core library for DB persistence, baseline lookup, and report generation.
- **Benchmark persistence schema**
  - Added migration `017_clinical_benchmarks.sql` for:
    - `clinical_benchmark_runs`
    - `clinical_benchmark_case_results`
    - `clinical_benchmark_dimension_scores`
- **Benchmark tests and review template**
  - Added scorer/gate unit tests.
  - Added clinician review template JSON for hybrid scoring runs.

### Changed
- **Package scripts now include clinical benchmark commands**
  - `benchmark:clinical:decision-support`
  - `benchmark:clinical:llm`
  - `benchmark:clinical:all`
  - `benchmark:clinical:gate` (fails on gate misses and regressions)
- **Audit documentation aligned to implementation**
  - `docs/audits/IMPLEMENT_BENCHMARKS.md` updated to `FULL` with completed checklist.
  - `docs/audits/ROADMAP_VERIFICATION.md` evidence index expanded for benchmark runtime artifacts.
  - `README.md` scripts table now includes clinical benchmark commands.
  - Added reports directory note for generated benchmark reports.

### Validation
- `npm run test:run` passes (`91` tests).
- `npm run type-check` passes.

### Files Modified
- `app/lib/benchmarks/clinicalReasoning/cases.v1.json`
- `app/lib/benchmarks/clinicalReasoning/types.ts`
- `app/lib/benchmarks/clinicalReasoning/scorer.ts`
- `app/lib/benchmarks/clinicalReasoning/index.ts`
- `app/lib/memory/migrations/017_clinical_benchmarks.sql`
- `scripts/lib/clinical-benchmark-core.mjs`
- `scripts/benchmark-clinical-decision-support.mjs`
- `scripts/benchmark-clinical-llm.mjs`
- `scripts/benchmark-clinical-reasoning.mjs`
- `__tests__/clinical.benchmark.scorer.test.ts`
- `docs/audits/clinical-review-template.json`
- `docs/audits/reports/README.md`
- `docs/audits/IMPLEMENT_BENCHMARKS.md`
- `docs/audits/ROADMAP_VERIFICATION.md`
- `README.md`
- `package.json`

### Review: Clinical Benchmark Implementation Verification (2026-02-28)

**Tests: 4/4 PASS** (`__tests__/clinical.benchmark.scorer.test.ts`)
- Awards high scores when expected benchmark concepts are covered
- Fails case correctly when critical dimensions are missed
- Enforces aggregate gate thresholds (redFlag + diagnostic minimums)
- Tracks clinician disagreement and adjudication workflow data

**Functional findings:**
- Scorer correctly handles all JSON response shapes via recursive `flattenResponseText`.
- `scoreDiagnosticDimension` distinguishes primary vs differential match levels (0–4) correctly.
- `evaluateCasePass` ANDs all required conditions; `redFlagDetection` and `diagnosticAccuracy` have stricter thresholds (3.5 / 3.0) on top of the shared `requiredDimensionMin`, which is intentional.
- `evaluateGate` emits 11 checks (3 top-level + 8 per-dimension), resulting in intentional granularity for failing gate reports.
- DB schema uses `COALESCE(reviewer_id, '')` in the UNIQUE index to correctly handle nullable reviewer — no uniqueness bug.
- `loadClinicianReviews` handles both bare-array and `{ reviews: [] }` wrapped JSON defensively.
- Combined run baseline lookup reads from `notes?.merged?.aggregate?.perDimensionAverage`; silently skips regression if prior notes schema differs — acceptable but noted.
- All 4 package scripts wired correctly; `benchmark:clinical:gate` exits 2 on gate failure and 3 on regression.

**Test coverage gaps identified (lower risk, worth adding before promotion):**
- `flattenResponseText` edge cases (deeply nested objects, arrays, mixed types)
- `scoreFromCoverage` boundary values (0%, 34%, 50%, 80% thresholds)
- `aggregateClinicalBenchmarkScores` with empty case list
- `loadClinicianReviews` malformed / missing-field input rejection

---

## [Unreleased] - 2026-02-27

### Changed
- **Test suite hardened and expanded** (56 → 78 passing tests, +22 net new assertions)
  - `domain.mode-definitions`: enumerate all 7 mode keys by name; validate temperature [0.2, 0.3] and maxTokens [5500, 6500] per mode; assert system prompt length >100 chars per mode
  - `domain.context-detector`: pin all 4 confidence boundary values exactly (0.8/0.6/0.4/0.39); add unicode/emoji safety test; add protocol and dataset file-type detection tests; assert `reasoning` field always populated
  - `knowledge.ranking`: add dynamic-date recency tier tests (+0.08/+0.04/no bonus) that remain valid in future years; validate all 5 ordinal ranks; add empty-publicationTypes → level-5 fallback; use `toBeCloseTo` for float-safe score assertions
  - `memory.ops`: assert failure ID matches `memfail_` prefix; validate category isolation (summary counters don't affect embedding); test Error-vs-string message normalization
  - `memory.fetch`: add AbortError retry test; 429 rate-limit retry; 401 non-retry; exhausted-retries re-throw with correct call count (3 total for retries:2)
  - `memory.chunking`: add code-only content test; `maxChunkTokens: 10` clamped-to-80 test; language tag normalization (`TS` → `ts`)
  - `calc`: add non-finite result (`1/0` → Infinity) throw test; non-string expression throw test
  - `domain.context-builder`: add `formatContextInfo()` output validation (Mode/Confidence/Domain fields); non-clinical input → `domainKnowledgeInjected: false`
  - `memory.rerank`: add empty-array → empty-result test; undefined `fts_score` no-throw test
  - `strategy.orchestrator`: add `beforeEach(vi.clearAllMocks)` + `afterEach(vi.restoreAllMocks)` to prevent spy leakage; add explicit token arithmetic comment for combined workflow
- **Comprehensive core-module test suites added**
  - `llm.config`: default/fallback behavior, URL normalization, model-specific endpoint precedence (`LLM_BASE_URL_<MODEL>` over JSON map), invalid JSON fallback, timeout clamping
  - `memory.config-preferences`: env parsing/validation, runtime preference normalization/clamping, env apply/read-back, storage read/persist adapter coverage
  - `memory.fetch`: retry policy coverage for retryable status codes and fetch errors, non-retryable status/error behavior
  - `memory.chunking`: mixed prose/code chunking metadata checks, empty-content handling, long-prose splitting behavior with estimator-tolerant bounds
  - `memory.ops`: per-category counter tracking, failure history capping, snapshot limit clamping
  - `memory.rerank`: identifier extraction (code blocks/inline/casing/function calls), dedupe/rerank weighting, conversation/global merge behavior
  - `knowledge.ranking`: evidence-level classification + ordinal mapping across review/RCT/case-series/fallback paths
  - `tools`: environment gating (`ENABLE_GENERIC_TOOLS`, `ENABLE_CODE_EXEC`) and tool execution/error-path assertions
  - `strategy.context`: context assembly, detection cache behavior, complexity floor behavior for clinical content
  - `strategy.orchestrator`: combined/chain/ensemble execution metadata + token aggregation and no-op resource-constraint verification
- **Track C test portability hardened**
  - `memory.track-c` suite now performs a `better-sqlite3` probe and auto-skips when native bindings are unavailable on the active runtime/toolchain
  - Prevents hard failures on environments where the SQLite native module cannot be loaded while preserving full execution on supported setups

### Files Modified
- `__tests__/domain.mode-definitions.test.ts`
- `__tests__/domain.context-detector.test.ts`
- `__tests__/knowledge.ranking.test.ts`
- `__tests__/memory.ops.test.ts`
- `__tests__/memory.fetch.test.ts`
- `__tests__/memory.chunking.test.ts`
- `__tests__/calc.test.ts`
- `__tests__/domain.context-builder.test.ts`
- `__tests__/memory.rerank.test.ts`
- `__tests__/strategy.orchestrator.test.ts`
- `__tests__/llm.config.test.ts`
- `__tests__/memory.config-preferences.test.ts`
- `__tests__/strategy.context.test.ts`
- `__tests__/tools.test.ts`
- `__tests__/memory.track-c.test.ts`

---

## [Unreleased] - 2026-02-07

### Added
- **Multi-model endpoint routing** for ensemble workflows
  - Models can now run on separate llama-server instances (different ports)
  - Configure via `LLM_BASE_URL_<MODEL>` env vars (e.g., `LLM_BASE_URL_BIOGPT=http://127.0.0.1:8082/v1`)
  - Falls back to `LLM_BASE_URL` if no model-specific endpoint is configured
  - Updated `docs/STARTUP.md` with configuration instructions
- **Track D chunking foundation**
  - Added message chunk schema + chunk FTS migration (`015_message_chunking.sql`)
  - Added `chunkMessage()` utility to segment prose/code for chunk-level embeddings
  - Added `/api/memory/preferences` endpoint for runtime memory controls
  - Added toolbar controls for hybrid, chunking, token budget, and summary frequency
- **Track E release gating artifacts**
  - Added retrieval benchmark script (`scripts/memory-retrieval-benchmark.mjs`)
  - Added memory release checklist + rollback toggles (`docs/audits/MEMORY_RELEASE_CHECKLIST.md`)
  - Documented Track E defaults and benchmark commands in startup + memory docs

### Changed
- **Improved ensemble error handling**
  - Ensemble now logs individual model failures with detailed error messages
  - Gracefully degrades when some models fail (continues with successful ones)
  - Error messages include model name and endpoint URL for easier debugging
- **Memory retrieval pipeline now supports chunk-level paths**
  - RAG ingest now persists and embeds chunks when `RAG_CHUNKING=true`
  - FTS retrieval now merges `messages_fts` + `chunks_fts` when chunking is enabled
  - Memory context assembly is chunk-aware and enforces token budget with code-chunk prioritization for code-heavy queries
- **Memory runtime preferences now apply immediately**
  - Preferences are loaded from SQLite at memory init and mirrored to runtime env
  - Request-time overrides are accepted from chat payload for immediate effect on the next LLM call

### Fixed
- Ensemble workflow failing silently when one model was unreachable
- JSON parsing issues with `MODEL_ENDPOINTS` env var replaced with simpler `LLM_BASE_URL_*` pattern

### Files Modified
- `app/lib/llm/config.ts` - Added `getLlmChatUrlForModel()` with per-model endpoint lookup
- `app/lib/strategy/workflows/ensemble.ts` - Added failure logging and per-model URL routing
- `docs/STARTUP.md` - Documented multi-model endpoint configuration
- `.env.local` - Added model-specific endpoint variables
- `app/lib/memory/migrations/015_message_chunking.sql` - Added message chunk + chunk FTS schema
- `app/lib/memory/chunking.ts` - Added chunk segmentation utility
- `app/lib/memory/preferences.ts` - Added runtime preference normalization/persistence helpers
- `app/api/memory/preferences/route.ts` - Added memory preference API
- `app/lib/memory/rag/retrieval.ts` - Added chunk embedding ingest + chunk FTS retrieval
- `app/lib/memory/rag/index.ts` - Added chunking ingest wiring + chunk-aware context assembly
- `app/lib/memory/storage/sqlite.ts` - Added chunk storage methods
- `components/LeftToolbar.tsx` - Added memory runtime controls
- `components/Chat.tsx` - Propagates memory preference settings with LLM requests
- `app/api/llm/route.ts` - Applies request-time memory preference overrides
- `scripts/memory-retrieval-benchmark.mjs` - Added dense vs hybrid vs chunked benchmark gate
- `docs/audits/MEMORY_RELEASE_CHECKLIST.md` - Added Track E release and rollback checklist
- `app/lib/memory/README.md` - Added Track E defaults + benchmark/checklist references

---

## [Unreleased] - 2026-02-27

### Added
- **Mode analytics regression coverage**
  - Added `domain.mode-analytics` test suite to validate:
    - mode interaction row insertion
    - feedback updates applied to existing mode interaction records
    - `treatment-decision` included in aggregate mode reporting

### Changed
- **Mode analytics is now wired end-to-end in chat flow**
  - Added mode interaction logging on all LLM response paths:
    - workflow path
    - non-streaming single-model path
    - streaming path
  - Introduced `modeInteractionId` propagation from backend to frontend and feedback API
  - Feedback updates now target mode rows via `modeInteractionId` with legacy fallback handling
- **Secondary model standardized to `meditron-7b`**
  - Replaced prior `biogpt` references across strategy/learning model selection, endpoint examples, and tests
  - Updated workflow labels and model metadata to match current startup/runtime docs
- **Documentation alignment and cleanup**
  - Internal build docs moved under `docs/build/` and kept private via explicit `.gitignore` rule
  - Removed stale references to moved/private build docs from public repo documentation
  - Reworked `docs/build/BUILD_DECISIONS.md` checklist into a sequential step plan

### Validation
- `npm run test:run` passes (`83` tests).

### Files Modified
- `app/api/llm/route.ts`
- `app/api/feedback/route.ts`
- `components/Chat.tsx`
- `components/LearningDashboard.tsx`
- `app/lib/domain/modeAnalytics.ts`
- `app/lib/strategy/implementations/workflowStrategy.ts`
- `app/lib/strategy/implementations/adaptiveStrategy.ts`
- `app/lib/strategy/implementations/complexityStrategy.ts`
- `app/lib/strategy/baseStrategy.ts`
- `app/lib/strategy/context.ts`
- `app/lib/strategy/resources/constraints.ts`
- `app/lib/learning/patternRecognition.ts`
- `app/lib/learning/qualityPredictor.ts`
- `app/lib/learning/README.md`
- `app/lib/llm/config.ts`
- `__tests__/domain.mode-analytics.test.ts`
- `__tests__/strategy.orchestrator.test.ts`
- `__tests__/llm.config.test.ts`
- `docs/TOOLBAR.md`
- `docs/audits/COMPLIANCE_AUDIT.md`
- `docs/build/BUILD_DECISIONS.md`
- `.gitignore`

---

## [Unreleased] - 2026-02-27

### Added
- **Quality lifecycle integration tests** (`__tests__/domain.mode-analytics.integration.test.ts`)
  - Positive feedback overrides predicted quality score to 0.95
  - Neutral feedback overrides to 0.7
  - Multi-interaction aggregation validates mixed feedback + no-feedback rows
  - `getAllModesPerformance` returns all 8 canonical orthopedic modes

### Changed
- **Initial `responseQuality` now uses learned quality predictor**
  - All three `modeAnalytics.logInteraction()` call sites in `app/api/llm/route.ts` replaced
    hardcoded presets (0.9 / 0.8) with `await computeInitialQuality(...)`, a helper that calls
    `qualityPredictor.predictQuality(theme, complexity, model, temperature, maxTokens, enableTools)`
  - Falls back to static preset (0.9 workflow / 0.8 streaming / 0.8 non-streaming) when
    `theme` or `complexity` are unavailable (no strategy decision, early-path requests)
  - Quality values in mode analytics now reflect accumulated model history instead of
    synthetic baselines before any feedback arrives
- **Feedback route now warns on missing `mode` field**
  - `app/api/feedback/route.ts` logs `console.warn` when `resolvedModeInteractionId` is
    present but `mode` is absent, surfacing previously silent mode analytics skips
- **STARTUP.md documents Vercel `maxDuration` incompatibility**
  - Added callout noting `maxDuration = 3600` is local-dev only; Vercel caps at 300 s,
    which would silently truncate long chain/ensemble workflows
- **BUILD_DECISIONS §6 Cochrane source clarified**
  - Changed "Cochrane (via API search client)" to explicitly state the implementation is a
    PubMed journal filter for `"Cochrane Database Syst Rev"`, not the CENTRAL API, and is
    limited to PubMed-indexed abstracts

### Validation
- `npm run test:run` passes (`87` tests, 17 test files, 0 failures).

### Files Modified
- `app/api/llm/route.ts` — added `computeInitialQuality` helper; updated 3 `logInteraction` call sites
- `app/api/feedback/route.ts` — added missing-mode warning log
- `__tests__/domain.mode-analytics.integration.test.ts` — new file (4 tests)
- `docs/STARTUP.md` — Vercel maxDuration note
- `docs/build/BUILD_DECISIONS.md` — §6 Cochrane source clarification
