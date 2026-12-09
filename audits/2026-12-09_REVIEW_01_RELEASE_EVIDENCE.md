# REVIEW_01 Release Evidence

Type: audit
Status: complete (R1-68). The rehearsal is synthetic; live validation stays open and is listed below.
Last verified: 2026-12-09, `main` at `921389f`, branch `feat/review-01-phase-12-tooling-release-record`

**Question:** which REVIEW_01 prerequisites have landed and been tested, what did one deployment rehearsal show, and which release scope has passed?

**Answer:** adding a second clinician (D15) has its code landed and tested, and one synthetic rehearsal of two clinicians, a reviewer and an operator passed on a real encrypted image and a real Chroma container. Learning from real corrections (D26) has **not** passed: its gate needs live checks that were not run, and the fork-or-new-version decision is open.

## Landed prerequisites

| Task | Landed | Test or rehearsal result |
|---|---|---|
| R1-52 to R1-54 login, ownership, encrypted storage (Phase 8) | `f835505` (PR #79, 2026-12-07) | `review01.auth-routes` (every route 401 without a session, role limits read from the source), `ownership`, `encrypted-data`; the 2026-12-09 rehearsal below |
| R1-59, R1-60 database-path guard, Chroma container check (Phase 9) | `66fa5d4` (PR #81, 2026-12-08) | R1-60 acceptance on the operator's real encrypted image (recorded in R1-60). The opt-in throw-away test did not pass: Docker Desktop refused the bind mount of a freshly attached image. See the finding below |
| R1-57, R1-58 complete lesson checks before activation; a replaced lesson keeps its owner and sources (Phase 9) | `66fa5d4` | Phase 9 closing row: 587 tests passed, 14 skipped |
| R1-69 `data:setup` keeps links | `a93291b` (PR #86, 2026-12-08) | `review01.data-copy` (9 tests); with the fix off, 6 fail |
| R1-61 to R1-63 summary allowlist, interrupted deletion, research consent (Phase 10) | `2563da4` (PR #87, 2026-12-08) | `memory-scope`, `research-approval`; the opt-in `phase10-chroma` test (needs `PHASE10_CHROMA_LIVE=1`) has no recorded run. The plan's closing row for Phase 10 was blank; nothing was invented for it |
| R1-64 to R1-66 clinical scorer, rephrased-fact privacy gap, drift baseline (Phase 11) | `448f79c` (PR #89) and `f9580cc` (PR #91), 2026-12-08 | 31 graded contrast checks passed (R1-64); 820 synthetic drafts replayed with OpenMed (R1-65); drift rehearsal through the approval route (R1-66) |
| R1-67 review loop enforces audit and calibration | this branch, pending merge | four new tests, failing before the change and passing after |
| R1-68 this record | this branch, pending merge | the rehearsal below |

Later fixes are linked from the tasks they change: R1-54 lists PRs #85, #86 and #88 and R1-59 and R1-60 in `66fa5d4`; [R02-C3](../plans/REVIEW_02_REMEDIATION.md) lists `f835505` and the Chroma check in R1-60.

## Rehearsal, 2026-12-09

`__tests__/review01.release-rehearsal.test.ts`, opt-in: `RELEASE_REHEARSAL_LIVE=1 RELEASE_REHEARSAL_OUT=<folder outside the repo> npx vitest run __tests__/review01.release-rehearsal.test.ts`. It needs macOS and Docker, creates a throw-away encrypted image, Keychain item and two Chroma containers, and removes all of them. Result: 5 of 5 steps passed, twice; the last run's record is `/Users/jeffspirlock/OrthoAI-test-results-2026-12-09/release-rehearsal/evidence.json` (outside the repo). After each run no folder, mount, container or Keychain item was left.

**Real:** the encrypted image and the operator's own `data:setup`, `data:mount`, `data:unmount`, `data:backup` and `require` commands; the app's data guard switched on; a real Chroma 1.4.1 container; real SQLite, migrations, login sessions and routes; real similarity search. **Replaced:** every text gets the same embedding vector (so a missing filter shows as a leak); one stand-in answers the chat route and the drift check's benchmark questions. It shows the parts work together, not how a real model behaves.

| Step | Result |
|---|---|
| Accounts | Two clinicians, a reviewer and an operator each got 200 and their own role from `/api/auth/me`; no session got 401 |
| Isolation | Each clinician found only their own patient's chat in the real Chroma search; naming the other's chat found nothing; patient lists showed one patient each; the other's patient read 404; the reviewer and the operator got 403 on patient routes |
| Lesson | A lesson with four passed checks was refused to the reviewer and to a clinician (403), approved by the operator (the approval route ran its drift check on both stand-in models), carried by both clinicians' next chat as labelled data, then withdrawn by the operator (retired, audit row "operator undone"); neither next chat carried it |
| Backup | Chroma stopped, its data folder copied onto the mounted image with `docker cp`, image closed (the start-up check then refused), `data:backup` copied it. None of four planted words (patient titles, chat text, an account name) is in any byte of the closed image or of the backup |
| Restore and rollback | The backup did not open without the key (no Keychain item: refused; a wrong key: refused). Opened with the right key on a separate folder, with a second Chroma container filled by `docker cp` from the backup: the same four session cookies worked, clinician A saw only the patient that existed at the backup (the patient added after it was absent), Chroma held the same 12 records the backup held, A's search found A's chat and neither B's nor the later one, and the lesson was still retired. The live image was untouched, so a rollback is switching to the backup copy |

**Findings.**
- **Docker Desktop did not accept a bind mount of a freshly attached image in this session** (`invalid mount config ... not a directory`, and `Operation not permitted` on the mount point, in the rehearsal and in two small probes), after one attempt that worked. R1-60 recorded the same refusal for its throw-away image. The bind-mounted start on the operator's real image stays as R1-60 recorded it; this rehearsal used a Chroma container without a bind mount and a `docker cp` backup and restore. The normal bind-mounted container was therefore not restored in the rehearsal, which is a gap. The cause was not found. If `npm run chroma-start` is refused after `data:mount`, the guide's order (mount first, then start Chroma) is the thing to check, and restarting Docker Desktop is untested.
- **The app keeps SQLite files open until its process ends** (strategy, mode, quality and learning-pattern databases stayed open after the memory manager was closed, so `data:unmount` reported "Resource busy"). The guide already says to stop the app first; the test closes every database it opened at that point to stand in for stopping the app.
- **The restore needs the same Chroma address.** The app keeps one Chroma client per process, so a restored container must listen where the app expects it.

## D15: adding a second clinician

Passed on the code and the rehearsal: login and roles (401, 403, 404 matrix), per-user ownership of patients, chats, imaging, documents and lessons, encrypted storage with a verified backup and restore, and the start-up refusal when the image is closed. Not done and not tested here: the operator's own steps on real hardware for a second person, the 175 legacy query copies (R1-40, needs the operator's decision), the known PDF ingestion loop, the JSON body deadline and the dependency and header updates (R1-53, R1-30 and REVIEW_02). These stay open and are not hidden by this record.

## D26: introducing real corrections

Not passed. Built and tested on recreated cases: lesson drafting, the privacy stack, approval levels, drift checks, forgetting (`rehearsal-e2e`, `drift-rehearsal`, `guidance-replay`, `lesson-attacks`). Still open: the live clinical benchmark run and the clinical release command (stopped at the R1-64 review gate), clinician-reviewed contrasts, live writer and checker validation, the two-model pair test (waits for the Mac mini and the MacBook Air), and the operator's decision between a fork and a new version (D26).

## Open decisions and skipped live checks

- The operator's mark on the 18 benchmark edits; three are suggested for review (see R1-67).
- Operator decision on the 175 legacy query copies (R1-40).
- Live benchmark validation, live writer/checker drift, clinician-reviewed contrasts, T2 pair test.
- Docker bind mount of a freshly attached image (finding above) and whether restarting Docker Desktop clears it.
- The Phase 10 opt-in Chroma test has no recorded run.

## Checks run, 2026-12-09, on the branch

`npx eslint .` 0 errors, 6 existing warnings. `npm run type-check` passed. `npm run test:run` 62 files passed and 4 skipped; 668 tests passed and 21 skipped. `npm run build` passed in an isolated copy. `npm run benchmark:cases:lint` 0 errors, 26 warnings. The rehearsal ran with `RELEASE_REHEARSAL_LIVE=1`; without it its five tests are skipped.
