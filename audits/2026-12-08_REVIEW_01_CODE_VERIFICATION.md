# REVIEW_01 Code Verification

Type: audit
Status: complete
Last verified: 2026-12-08 at `f835505`, working tree of `feat/review-01-phase-9-lesson-storage`. Update section added after PR #81 and #82 (`main` at `c2ace9e`)

**Question:** is [REVIEW_01_REMEDIATION](../plans/REVIEW_01_REMEDIATION.md) fully implemented?

**Answer:** no. Most tasks are in the code and pass their tests, but four are unticked in the plan although built (R1-57 to R1-60), three ticked tasks are only partly done in the code (R1-13, R1-30, R1-38), and the plan's records are out of date in several places.

## Method

The plan was used only to learn what each task asks for. Its ticks, "How it was fixed" text and the 2026-12-07 audit section were not treated as evidence. Each task was checked by reading the code that does the work and the test that covers it.

**Scope of the tree.** The code was read in a working tree that holds uncommitted Phase 9 work (R1-57 to R1-60) on top of `f835505`. That work is not on `main`. After the audit, `origin/main` moved to `84c1220` (PR #80, docs only): it adds the follow-up plan, Phases 9 to 12 (R1-57 to R1-68), to `plans/REVIEW_01_REMEDIATION.md`. No code changed.

**Checks run, 2026-12-08, Node 24, on the working tree:**

| Check | Result |
|-------|--------|
| `npm run type-check` | **Fails**, 1 error: `__tests__/review01.chroma-start.test.ts:86`, `embeddingFunction: null` is not assignable to `EmbeddingFunction \| undefined` |
| `npx eslint .` | 0 errors, 6 warnings |
| `npx vitest run` | 56 files passed, 1 skipped. 587 tests passed, 14 skipped, 0 failed |
| `npm run build` | Not run |
| Browser, live model and live Chroma checks | Not run |

An earlier run in the same session had 1 failing test, `review01.encrypted-data.test.ts > guards actual app and account paths…`. It compared an unresolved macOS temp path (`/var/...`) with the resolved one (`/private/var/...`). `app/lib/system/encryptedPaths.mjs` was edited on disk while the audit ran, and the test passed on the rerun. The skipped tests are the live BioMistral template checks (`review01.chat-format.test.ts`) and the real-Chroma tests, which need a running server.

## Result by task

**Verified** means the code does what the task asks and a passing test covers it.

### Phase 0 to 4

| Task | Code finding |
|------|--------------|
| R1-01 | Verified. The `review01.*` test files are in the suite. |
| R1-02 | Verified. Migration `018_conversation_owner.sql`. |
| R1-03 | Verified. `createConversationForOwner` writes the conversation, owner and case link in one transaction (`memory/storage/sqlite.ts`). |
| R1-04 | Verified. `validateChatScope` (`cases/scope.ts`) runs before any save, search or model call in `api/llm/route.ts`. |
| R1-05, R1-07, R1-08, R1-10, R1-12, R1-14 to R1-16 | Verified. |
| R1-06 | **Partial, minor.** Dense, FTS and chunk searches use the owner's conversation list. The summary lookup (`memory/rag/index.ts`, "Summary retrieval") takes the current conversation's own summary without checking that it is in that list, so an excluded chat still gets its own summary in its own chat. It cannot cross patients: the owner is resolved from the conversation and a mismatch finds nothing. |
| R1-09 | Verified, including late reply, late error, stream, vote and spoken reply (`review01.chat-ui.test.tsx`, `review01.voice-ui.test.tsx`). |
| R1-11 | Verified in code and fake-outage test. The live recovery was not run. |
| R1-13 | **Partial.** The workflow path keeps the answer and returns `saveWarning` (`route.ts:644-675`). The single-model path (`:852`) and the streaming path (`:1178`) keep the answer but only log the failure and return no warning. |
| R1-17 | Code and format helper verified. The seven live template checks are skipped. |
| R1-18 to R1-26, R1-50 | Verified (`tracker.ts`, `modeAnalytics.ts`, `feedback/route.ts`, `LearningDashboard.tsx`). A vote no longer feeds the tuner. |
| R1-27, R1-29, R1-56 | Verified. Meditron is absent from model choices. It remains only as an unchanged database column name (`meditron_weight` in `clinical/subspecialty.ts`). |
| R1-28 | Not checkable from code. It is a recorded real-model experiment. |
| R1-30 | **Partial.** The 30-minute cap, the cut warning and the stream deadline exist (`llm/config.ts`, `llm/timeout.ts`). `fetchWithModelTimeout` clears its timer in `finally` when headers arrive, and the callers then read the body with no limit (`strategy/workflows/chain.ts:254`, `ensemble.ts:161`). A stalled response body is not stopped. |
| R1-38 | **Partial.** `deleteCaseWithConversations` commits the SQLite deletion first. The theme-feedback delete and the Chroma delete follow, and the retry record (`pending_chroma_deletions`) is written only after a Chroma failure. A crash between the commit and that write loses the record, and the conversation IDs are already gone from SQLite. |

### Phase 5

| Task | Code finding |
|------|--------------|
| R1-39 | Design is in `specs/PRIVATE_LEARNING.md`. Documentary. |
| R1-40 | Verified. `search_queries`, `theme_feedback` and `retrieval_metrics` insert `''` for the question text and carry a `conversation_id` (`sqlite.ts`, `patternRecognition.ts`, `memory/metrics.ts`). Old rows are unlinked, as the plan says. |
| R1-41, R1-42, R1-44 | Verified. Separate `LessonStore`, fixed lesson format, paired test check. |
| R1-43 | Built, with a recorded gap. Seven layers run in `lessons/privacyStack.ts`. The meaning-based layer is switched off (`maxCloseness: null`, `learning/privacyContext.ts:77`). The plan's figure that 15 of 100 rephrased rare combinations pass the rest was not re-measured here. Real patients are out of learning by default: `exclude_from_learning` defaults to 1 (migration `019_learning_scope.sql`), and `real` autonomy defaults to level 0, so every lesson from real data needs the operator. |
| R1-45 | Verified. The approval screen is `app/lessons/page.tsx` with `api/lessons/route.ts`, not `LearningDashboard.tsx`. |
| R1-46 | Verified. Approved lessons go in as a labeled context block, not the system prompt, and the reply records which were used (`route.ts`, `lessons/read.ts`). |
| R1-47, R1-55 | Verified (`learning/forgetting.ts`). Deleting or excluding a patient re-checks every lesson's support and retires those below the minimum. |
| R1-48, R1-49 | Verified as built (`learning/rounds.ts`, `lessons/loop.ts`, `review01.lesson-attacks.test.ts`). |
| R1-51 | Verified. `decideRemote` gates the chat route, `/api/knowledge/evidence` (GET and POST) and `/api/knowledge/sync`. |
| Gate T1 to T4, M-runs | Recorded experiments. Not checkable from code. |

### Phases 6 to 8

| Task | Code finding |
|------|--------------|
| R1-31 | Verified. `type-check` is `next typegen && tsc --noEmit`, and CI runs it. |
| R1-32 | Verified. `tsconfig.json` no longer excludes `scripts/legacy`. |
| R1-33 | Verified. `.nvmrc` is `24`, `engines` is `>=24 <25`, and CI reads `.nvmrc`. |
| R1-34 | Verified. `ENABLE_DL_CODEGEN` gates both routes (`dl-codegen/config.ts`). |
| R1-35 to R1-37 | Verified for the named items. "Hacker Reign" now appears only in historical audits, plans and the changelog, and in `scripts/legacy/README.md` as a statement of origin. |
| R1-52 | Verified. `proxy.ts` refuses a foreign Host and an absent session cookie. Every route under `app/api` calls `requireUser` except `health` and `auth/login`, which are public by design. |
| R1-53 | Verified. Migration `021_ownership.sql` adds `owner_user_id`. Scope checks and search use the signed-in user. |
| R1-54 | Verified. `scripts/data/` and the startup guard in `instrumentation.ts`. |

### Phase 9 (R1-57 to R1-60), uncommitted, unticked in the plan

| Task | Code finding |
|------|--------------|
| R1-57 | Built and tested. `LessonStore.setStatus(..., 'active')` calls `assertChecksComplete` for `format`, `sources`, `privacy` and `test_check`. A missing, running, failed or stale check is refused. Checks are bound to a hash of the lesson content (`lessonVersion`). An edit makes a pending replacement and runs `test_check` before it can activate. |
| R1-58 | Built and tested. `editLesson` copies the owner and source links, and `lessonEligibility.ts` keeps ownerless or unsourced patient lessons out of prompts. A replacement retires its predecessor in one transaction, and activation is refused if the predecessor is already retired. |
| R1-59 | Built and tested. `assertEncryptedPath` resolves symlinks and new-file parents, checks the volume, and checks the `-wal`, `-shm` and `-journal` files. The patient store, lesson store, account CLI, `data` CLI, `run-migration.ts` and three maintenance scripts call it. The five analytics and learning databases open fixed `.data/...` paths under the startup check. |
| R1-60 | Built and unit-tested (`scripts/data/chroma.mjs`). It checks image, bind mount, `/data` target, persistence path, loopback port and command override, before and after start. **Not evidenced:** the test that starts a real container, restarts it and restores from backup runs only with `PHASE9_CHROMA_LIVE=1`, and it was skipped. |

## Problems in the plan's records

1. R1-57 to R1-60 say "How it was fixed: not started", but the code and tests exist.
2. R1-52 to R1-54 say "Landed: not yet (branch …)". PR #79 (`f835505`) is merged.
3. The R1-43 entry says "in progress, box left open" while its box is ticked.
4. The Closing checks table has results for Phase 8 only. Phases 0 to 7 are blank. Phase 8's recorded counts (576 passed, 13 skipped) differ from the current run.
5. The "Implementation verification, 2026-12-07" section, built at `b915b69`, marks R1-31 to R1-37, R1-40 to R1-51 and R1-52 to R1-54 as missing or postponed. The code now has them.
6. The patch table row for P10 says "not yet on main". R1-36 landed in `401751b` (PR #77).

## How this relates to the follow-up plan (PR #80)

The follow-up plan on `origin/main` was written from the code before Phase 9 was built. Against it:

| Finding here | Follow-up task | State |
|--------------|----------------|-------|
| R1-57 to R1-60 built but unticked | R1-57 to R1-60 (Phase 9) | Same tasks. Code exists, uncommitted. |
| R1-06 summary lookup | R1-61 | Tracked. Not built. |
| R1-38 deletion crash gap (and R1-47, R1-55 retirement) | R1-62 | Tracked. Not built. |
| R1-30 body read has no deadline | None. The plan says it "remains tracked under R1-30", but R1-30 is ticked. | Not tracked as an open task. |
| R1-13 no save warning on the single-model and streaming paths | None | Not tracked. |
| R1-43 meaning layer off | R1-65 | Tracked. |

## Update after PR #81 and PR #82 (2026-12-08)

The findings above describe the code as it was audited. This section records what changed afterwards. Nothing above was rewritten.

**Phase 9 is merged.** PR #81 (`66fa5d4`) carried R1-57 to R1-60. All six GitHub checks passed: Lint, Type check, Test, Build, CodeQL and Analyze. Before the PR the type error in `review01.chroma-start.test.ts` was fixed (`embeddingFunction: undefined` in `getCollection`, the way the app already calls it), so type-check, eslint, `test:run` (587 passed, 14 skipped) and `build` all passed locally. PR #82 (`c2ace9e`) stamped R1-57, R1-58 and R1-59 as landed and left R1-60 open.

**R1-60: the opt-in test failed, and the acceptance was shown later on the real setup.** Docker was started and the opt-in test (`PHASE9_CHROMA_LIVE=1`) was run twice, once with its temp folder in `/var/folders` and once under the home folder. Both runs failed at the same step, before any Chroma code ran: Docker Desktop refused to bind-mount a folder on the freshly mounted throwaway encrypted image, with `invalid mount config for type "bind": stat /host_mnt/.../mount/.data/chroma: not a directory`. The refusal logic itself worked: the first wrong-configuration case was refused correctly. Four probes, each on its own throwaway image, did not find the cause:

| Probe | Result |
|-------|--------|
| First folder made after mounting (`<mount>/c`), two separate runs | Accepted both times |
| Later folders in the same runs (`data/chroma`, `.hid/chroma`, `.data/chroma`), and 6 seconds later | Refused |
| `.data/chroma` made right before the first `docker create`, then a new folder, then a remount | All refused |
| Depth 1, depth 2, depth 3, with and without a leading dot | All refused |

The name, the leading dot and the depth do not explain it, and the first-folder result did not repeat, so the cause of those throwaway-image failures is **undetermined**. The opt-in test is therefore not a passing check in this environment.

**Resolved on the real setup (later the same day, PR #84).** The operator ran `data:setup` and `data:mount`, backed up the old container's vectors (they were inside the container, because `.data/chroma` was empty), and ran `npm run chroma-start`. Docker accepted the bind mount from the real image: the pinned container started on `127.0.0.1:8000` only with its data on the encrypted image. After restoring the backup the collection showed 24 embeddings, a stop and start kept them, and the project's check refused the real old container without starting it. So the product path works on this machine; what is not shown is the throwaway-image test, and the live refusal covers one real container (the other kinds of drift are covered by the unit test). R1-60 is ticked in PR #84 on that basis. The pinned image `chromadb/chroma:1.4.1` is now in use, not a leftover.

**Still open from this audit**

| Item | State |
|------|-------|
| R1-13 save warning on the single-model and streaming paths | Not fixed, not in the follow-up plan |
| R1-30 body read has no deadline | Not fixed, not in the follow-up plan as a task |
| R1-06 and R1-38 | Tracked as R1-61 and R1-62 (Phase 10), not built |
| R1-43 meaning layer off | Tracked as R1-65, not built |
| R1-52 to R1-54 "Landed: not yet" | Still stale on `main`: PR #79 is merged |
| `data:setup` skips symlinks | It copied everything except three links in `.data/privacy-venv/bin`; the operator re-created them by hand. Not yet a plan task |
| `.gitignore` and the new layout | `.data` is now a symlink and `.data.unencrypted-old/` holds unencrypted patient data; both show as untracked, so a careless `git add -A` could stage them. Not yet a plan task |
| R1-43 "in progress, box left open" with a ticked box | Unchanged |
| Closing checks for phases 0 to 7 | Still blank |

## Open work before the plan can close

1. Fix the type error in `__tests__/review01.chroma-start.test.ts:86` so `npm run type-check` passes.
2. Commit Phase 9, then tick R1-57 to R1-60 with real "How it was fixed" and "Landed" lines.
3. Finish the partial tasks, or reopen them:
   - R1-13: return a save warning from the single-model and streaming paths (not in the follow-up plan).
   - R1-30: add a total deadline that covers the body read (not in the follow-up plan as a task).
   - R1-38 and R1-06: covered by R1-62 and R1-61. R1-62 should write the retry record in the same transaction as the deletion.
4. Run the live checks that no automated run covered: the Chroma throwaway-container test (`PHASE9_CHROMA_LIVE=1`), a live Chroma recovery for R1-11, the seven BioMistral template checks, and the browser check on a copy with separate data for phases 1, 4, 5 and 8.
5. Fill the Closing checks table for phases 0 to 7 and run `npm run build`, which this audit did not.
6. Fix the stale records listed above.
