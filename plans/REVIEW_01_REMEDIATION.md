# REVIEW_01 Remediation

Type: plan
Status: open
Last verified: 2026-12-02 at `f6ae4dd`
Source audit: audits/REVIEW_01.md

**Goal:** fix every open finding from the 2026-12-02 check of [REVIEW_01](../audits/REVIEW_01.md), and build memory that learns without keeping patient details (D7). Each problem and each fix has proof.

## How to use this plan

- Each task has an ID, such as R1-05.
- **Why** is the proof the problem is real, recorded before any fix. Test IDs (E1, F1) point to the [Evidence](#evidence) tables.
- **Fix** is the planned change. **Done when** is the test it must pass.
- **How it was fixed** is filled in when the work is done: what changed, which files, the test result before and after, and anything that differs from the plan.
- Tick a box when the work is implemented and verified on its branch, and fill in **How it was fixed**. Under it, add a line `**Landed**: not yet`. After the PR merges to `main`, replace it with `**Landed**: <SHA> (PR #<n>, <date>)`. A task is finished only when its Landed line has a SHA. To list work that is built but not yet on `main`, search for `Landed**: not yet`.
- Some tasks overlap with [REVIEW_02](REVIEW_02_REMEDIATION.md). Work on one of those tasks is recorded here, and the REVIEW_02 item gets a link. This plan does not repeat the rest of REVIEW_02.

## Summary

| Phase | What it fixes | Tasks |
|-------|---------------|-------|
| 0 | Tests first | R1-01 |
| 1 | Patient information can mix | R1-02 to R1-11, R1-38 |
| 2 | Wrong or lost answers | R1-12 to R1-17 |
| 3 | Wrong votes and statistics | R1-18 to R1-26, R1-50 |
| 4 | Models, streaming and time limits | R1-27 to R1-30, R1-56 |
| 5 | Private memory that learns | R1-39 to R1-49, R1-51, R1-55 |
| 6 | Code checks and tools | R1-31 to R1-34 |
| 7 | Records | R1-35 to R1-37 |
| 8 | Login and roles, before any second user | R1-52 to R1-54 |

## REVIEW_01 patch status

| Patch | State at `f6ae4dd` | Task |
|-------|--------------------|------|
| P01 — route types | Done; CI does not guard it | R1-31 |
| P02 — conversation ID in replies | Missing | R1-08 |
| P03 — model saved with answer | Missing | R1-14 |
| P04 — mode logging | Partly: a vote for a missing record is lost | R1-21 |
| P05 — workflow-only analytics | Missing | R1-24 |
| P06 — dashboard wording | Partly: one old sentence remains | R1-26 |
| P07 — legacy scripts | Done by leaving them out of type checks; the scripts are still broken | R1-32 |
| P08 — streaming code | Missing | R1-29 |
| P09 — time limit | Not needed on `main`; a local setting is ignored | R1-30 |
| P10 — old wording in docs | Done in the named files; a few others remain | R1-36 |
| P11 — dl-codegen | Documents only | R1-34 |
| P12 — `better-sqlite3` rebuild | Done on this computer, so it has no commit | R1-35 |

## Agreed decisions (operator, 2026-12-02)

| # | Decision |
|---|----------|
| D1 | Each patient has a separate chat. |
| D2 | With a patient selected, Memory searches only that patient's conversations. With none selected, it searches only conversations not linked to a patient. |
| D3 | One phased plan covers all the findings, with evidence of why and how each was fixed. |
| D4 | (Q1) A patient's chat comes back after a page reload. The no-patient chat starts empty, as it does today. |
| D5 | (Q2) Deleting a patient deletes that patient's chats. |
| D6 | (Q5) dl-codegen is kept and its training is fixed. |
| D7 | (Q3) Develop privacy-first memory for recursive self-learning. |
| D8 | (Q4) Build streaming. |
| D9 | (Q6) The time limit is 30 minutes for each model call. |
| D10 | (Q7) The operator approves every lesson before the AI uses it. |
| D11 | (Q8) A lesson drawn from chats must come from at least 7 different patients. |
| D12 | (Q9, amended 2026-12-04) The operator or the learning loop may train a model, or an add-on for it, only on made-up cases, published cases, results on those cases, and lessons the operator has approved. Nothing else from chats or votes is used. Each trained version is a separate file kept beside the original. Before use it reruns the safety benchmark on both models (as in D23) and needs the operator's approval (as in D10). A trained version cannot drop one lesson: to undo a lesson, drop the version or train again without it. Depends on T4, and on tests that training fits this computer and beats the original. Develop a frontier system that handles learning internally. |
| D13 | (Q10) The 35 old chats stay saved and out of search. |
| D17 | (O1) The learning loop may change lessons and how lessons are written. Amends Q29. The fixed rules in [PRIVATE_LEARNING](../specs/PRIVATE_LEARNING.md) section 8.1 stay out of its reach. |
| D18 | (O2) Add a per-patient exclude switch. Follow legal advice before real patients' text is used; until then learning runs on made-up patients only. |
| D19 | (O3) The 7-patient count is within one user's patients only. |
| D20 | (2026-12-03) The two models work separately, check each other once, and learn only from scored results. |
| D21 | (2026-12-03) When the two models disagree in a real chat, the answer also goes on the review list, for review only. Nothing is learned from it. Adds to D16, which let only votes flag an answer. |
| D22 | (O5, 2026-12-03) A lesson that comes only from made-up benchmark cases skips the 7-patient count, and no other check. The rare-word check compares it with the published sources and the medical word list only. |
| D23 | (O6, 2026-12-03) After each approved lesson, the safety benchmark reruns on both models. |
| D24 | (2026-12-04) Meditron is removed from the app (R1-56). It gave no answer on any benchmark case (M17) and was the heaviest model on this computer. Until then, the app test (R1-28) runs without it. |
| D25 | (2026-12-05) Gate Step 2 is narrowed to the checks Phases 0 to 4 depend on. The checks only Phase 5 and later need (the pair test T2, T4, the lesson-drafting test and the 60-case set) move to a gate at the start of Phase 5, where they run against the parts as they are built. BioMistral through the app moves to Phase 4 (R1-28). The rule that no phase starts while a question it depends on is open still holds. |

## Gate: nothing starts until every question is answered

Operator decision, 2026-12-02: no phase starts while any question is open, because the end result would be unknown.

- [x] **Step 1** Every question below has the operator's answer, recorded as a decision.
- [x] **Step 2** The checks that only a real test can answer and that Phases 0 to 4 depend on (T1, T3 and the solo model tests) are approved, run and recorded. Narrowed by D25 (2026-12-05): T2, T4, the lesson-drafting test and the 60-case set moved to the [Phase 5 gate](#gate-before-phase-5-d25). Done 2026-12-05: all narrowed checks recorded (M1 to M20), merged in `d6a6de2` (PR #51).
- [x] **Step 3** The end result and the private learning design (R1-39) are written and approved. They include every size, limit and pass mark. Done 2026-12-03: [PRIVATE_LEARNING](../specs/PRIVATE_LEARNING.md) section 0. Values marked (T) there are set by Step 2, or, for Phase 5 values, by the Phase 5 gate (D25).
- [x] **Step 4** This plan is updated to match, and the operator approves it. Only then does Phase 0 start. Plan updated for D14 to D16 in `10ea325`; operator approved the plan on 2026-12-03.

A new question found later stops the work it affects until it is answered.

## Gate Step 2: the on-machine tests (done 2026-12-05)

Phase 0 starts only after these are approved, run and recorded. Steps 1, 3 and 4 are done. **Narrowed by D25 (2026-12-05):** of the items below, only the solo model tests in item 1 stay in Step 2, and they are recorded. The pair test, the lesson-drafting prompts (item 1), T4 (item 2) and the case set (item 3) moved to the [Phase 5 gate](#gate-before-phase-5-d25).

1. **T1 to T3, models.** Download Gemma 4 12B, Qwen3.5-9B, Apertus-8B-MeditronFO and Gemma 4 E4B (about 29 GB of disk, see the answers below) and compare them with BioMistral and Meditron. Measure speed and memory at `-c 8192` and `-c 16384`, chat format and system-role handling, how much text each handles well, whether the chosen pair runs together for 30 minutes (only after a second approval), and the share of 200 lesson-drafting prompts that pass the format check. This settles O4 and the (T) context limits.
2. **T4, privacy.** In a separate test folder, install a working spaCy (the one in the main Python is an x86_64 library under an arm64 Python, and is left as it is), the Stanford de-identifier, OpenMed PII and openai/privacy-filter with a rules layer, and test them on made-up notes with at least 1,000 planted identifiers. This sets the layer miss rates and the 0-leaks pass mark.
3. **Case set.** Start the 60-case orthopedic set with developer and AI review (Q14, tier 1), so the medical reviewers and clinicians (tiers 2 and 3) can take it over later.
4. **Record** each result in the Evidence section and tick Step 2. Then Phase 0 (R1-01) can start.

**How the tests run (operator answers, 2026-12-03).** Started 2026-12-03 with the operator's go-ahead; not finished. Results so far are M1 to M22 in [Evidence](#evidence).

| Topic | Answer |
|-------|--------|
| Model tests | One model at a time. Running two together needs a second approval, after the operator has seen the solo speed and memory results |
| Downloads | Gemma 4 12B Q4_K_M (7.1 GB), Qwen3.5-9B Q4_K_M (5.7 GB) and Q5_K_M (6.6 GB), Apertus-8B-MeditronFO Q4_K_M (5.1 GB), Gemma 4 E4B Q4_K_M (5.0 GB) |
| MedGemma | Skipped |
| HuatuoGPT-3-9B | Chosen first, then replaced by MeditronFO and Gemma 4 E4B, because it requires thinking mode and is built on Qwen3.5-9B |
| Pair for T2 | The operator chooses after the solo tests |
| Installed models | BioMistral and Meditron are both tested, one at a time. This approves loading Meditron alone |
| T4 setup | A separate folder, deleted afterward. The main Python is not changed |
| Grading | Developers and AI first (Q14, tier 1). The model choice is provisional until clinicians have reviewed it |
| Before each test (2026-12-04) | Check what else is running (apps, browser tabs, music or video, other servers) and record it with free memory, memory pressure and data moved to disk, so each result is measured from a known starting point. When the machine is pushed, even light apps such as music in a browser can fail |
| Text size (2026-12-04) | Each model's `-c` is at most the length it was trained on. Meditron is not run above 2,048 (M17) |
| Stop level (2026-12-04) | Memory is checked before each load and during the test. The test stops and the operator is told if data moved to disk passes 12 GB |
| Meditron (2026-12-04) | Left out of the app test (R1-28) and to be removed from the app (D24, R1-56) |

C-06 in [DOCS_REORG](DOCS_REORG.md) is a separate test and is still on hold.

## Answered questions (operator, 2026-12-03)

| # | Answer | Effect on the plan |
|---|--------|--------------------|
| Q11 | Multiple users from day one | Needs login and roles; see D15 |
| Q12 | Yes, with explicit approval each time | Every send needs a visible approval; see D14 |
| Q13 | US market compliance | Scope the privacy and security work to US rules |
| Q14 | Staged review: developer and AI review first, then medical-field reviewers, then clinicians as the final review before any customers | Build everything with dev/AI review first, then run each tier in order |
| Q15 | This Mac, 16 GB memory | Fixes the limit for T2 and T3 |
| Q16 | Research round first | Survey done 2026-12-03, see [PRIVATE_LEARNING](../specs/PRIVATE_LEARNING.md) O4. Candidates: Gemma 4 12B, Qwen3.5-9B, MedGemma 1.5 4B (license friction). The choice waits on the on-machine tests |
| Q17 | One chat per patient | Replaces the "several chats, New chat button" suggestion |
| Q18 | Yes, and a chat can move again | Moving needs a confirmation each time |
| Q19 | Yes | The Open link on the case page must work |
| Q20 | Yes | Deleting a patient also deletes their imaging records |
| Q21 | Final, after a clear warning; older backups are not reached | |
| Q22 | Chats are saved, but kept out of Memory search and learning when Memory is off | |
| Q23 | Only this computer can reach the app for now; login comes with multi-user | Keeps R02-C3 in Phase 1; login is Phase 8 (D15) |
| Q24 | Question text is sent as today | Changed by D14: stripped terms, approved once per session |
| Q25 | Yes, after a backup copy outside the app | Backup first, then clear the 175 rows in R1-40 |
| Q26 | Yes, before anyone else uses it | |
| Q27 | All patients by default | D11 still requires 7 different patients per lesson. Amended by D18: exclude switch, and made-up patients only until legal advice |
| Q28 | Votes too, as well as corrections and test results | Narrowed by D16: a vote only flags an answer for review |
| Q29 | Lessons only | Amended by D17: lessons and how lessons are written. It still may not change settings or code |
| Q30 | Automatically on a schedule | D10 still requires approval before the AI uses a lesson |
| Q31 | Expose dl-codegen in the UI | Needs a design in R1-34 |
| Q32 | Repair the three old scripts | |
| Q33 | After Phase 1 | |
| Q34 | Keep the 31 strategy records outside the app | |
| Q35 | One branch and one pull request per phase; you approve each | |
| Q36 | Yes, a rule you write yourself may skip the 7-patient minimum, but no other check | |
| Q37 | Yes, the learning engine direction is right | |

### Conflicts settled (operator, 2026-12-03)

| # | Conflict | Decision |
|---|----------|----------|
| D14 | Q12 vs Q24: PubMed gets question text with no approval | Research mode shows the stripped search terms and asks once per session before sending. Nothing leaves before that approval. Depends on the de-identification check T4 |
| D15 | Q11 vs Q23: several users, but local-only access | Login and roles get their own phase, before any second user. Phase 1 stays local-only |
| D16 | Q28 vs Q29: votes teach, but the loop changes lessons only | A vote only flags an answer for review. Approved corrections become lessons. Votes never change settings, so the vote-driven temperature and tool-use tuning stops. Q28's "votes too" is narrowed to this, and Q29 stands |

**Checks only a test can answer**

| # | Check | Why it matters |
|---|-------|----------------|
| T1 | Chat format of the models in use and of the Q16 candidates (R1-17) | Messages may be rejected or misread |
| T2 | Whether the chosen pair of models runs together on this computer (R1-28) | The two-model design may not fit in 16 GB |
| T3 | How much text each model handles well (R1-27) | The two installed models list about 2,000 tokens; the app assumes 8,192; the candidates list 128K or more |
| T4 | Whether a local tool removes patient details well enough (R1-43) | Phase 5 depends on it |

## Evidence

The tests ran on 2026-12-02 in a copy of `f6ae4dd`, with made-up patients, temporary databases and no AI models. Models, the knowledge base and some analytics were replaced with stand-ins. Every test checks for the correct behavior. **All 27 failed.** The existing 91 tests passed in the same copy.

### Patient separation (11 tests)

| ID | What was tested | Result |
|----|-----------------|--------|
| E1 | Two questions through the workflow path | No conversation ID in the reply; 2 conversations created instead of 1 |
| E2 | A request where the models fail | Status 500 with no conversation ID |
| E3 | Memory search from patient B's new chat | Returned patient A's text, with hybrid search on and off (2 tests) |
| E3b | Keyword search with no conversation given | Returned another conversation's text |
| E4 | One conversation sent for patient A, then patient B | Both accepted (200); linked to both patients |
| E5 | Delete a patient who has a conversation | 0 links left; the message is still saved |
| E6 | A question for a patient that does not exist | Accepted (200); 1 conversation created with no patient |
| E7 | Linking the conversation to the patient fails | Accepted (200); the failure is ignored |
| E8 | Ask as patient A, switch to B, ask again | B's request held A's question, A's answer and A's conversation ID |
| E9 | Switch from A to B while A's answer loads | A's answer appeared in B's view |

In E3 the vector database was a stand-in that returns A's message only when no filter is sent. The SQLite keyword search was real.

### Answers, statistics and settings (16 tests)

| ID | What was tested | Result |
|----|-----------------|--------|
| F1 | The last step of an answer fails | The reply was `ERROR in review (model: m): model down` instead of the good draft |
| F2 | One decision, then one vote on it | Counted as 2 decisions |
| F3 | A failed request with quality 0 | Saved as 0.8 |
| F4 | A vote for a mode record that does not exist | 0 rows saved |
| F5 | A vote where nothing can be saved | Reply said `success: true` |
| F6 | A mode with quality 0 and one "not helpful" vote | Quality and satisfaction both shown as 0.8 |
| F7 | Strategies in the analytics reply | 6 listed; 1 exists (`workflow`) |
| F8 | A 5,000 ms answer is logged, then speed is read | 0 |
| F9 | A strategy with no data | Quality 0.8 and satisfaction 0.8 |
| F10 | A 60-minute time limit is set | 1,200,000 ms used (20 minutes) |
| F11 | Delete the profile while Chroma is off | No error returned |
| F12 | Model name on a saved workflow answer | Empty |
| F13 | Saving the finished answer fails | The answer was lost; a second model call was made; reply 500 |
| F14 | Sixth question: which messages are sent | The first one kept is an assistant message |
| F15 | Strategy tab with no data | Only the heading shows |
| F16 | An error appears, then another question | The error text was sent to the model as an assistant answer |

### Counts in the saved local data

Read-only counts. No message text was read.

| Item | Count |
|------|-------|
| Conversations / linked to a patient | 35 / 0 |
| Conversations with two messages or fewer | 30 |
| Assistant messages / with no model name | 37 / 17 |
| Saved replies containing chain error text | 1 |
| Strategy decisions / count the dashboard query gives | 31 / 52 |
| Rows in the `strategy_outcomes` table that speed is read from | 0 |

### On-machine model tests, 2026-12-03 (Gate Step 2, not finished)

Run on this Mac (16 GB) with llama.cpp 1.1.0 (build 12774). T1, T2 and T3 are **not** passed. T4 and the 60-case set have not started. Since D25 (2026-12-05), T2, T4, the lesson-drafting test and the 60-case set belong to the [Phase 5 gate](#gate-before-phase-5-d25).

**Chat format (T1).** Checked with `/apply-template`, which writes no answer. Each model got a system message, then a history starting with an assistant message (the app sends this from question six, F14).

| ID | Model | Result |
|----|-------|--------|
| M1 | BioMistral | System message accepted: the server joins it to the first user message. A history starting with an assistant message is **refused with a 400 error**. Not yet tried as a real chat through the app |
| M2 | Meditron | Both accepted. The one answer tested repeated the prompt instead of answering |
| M3 | Gemma 4 12B, Gemma 4 E4B, Qwen3.5-9B, Apertus-8B-MeditronFO | Both accepted (E4B: one combined check) |

**Solo speed.** One short question ("grade I ankle sprain in 3 sentences"), one run per size. Files: `unsloth` for Gemma and Qwen, `EPFLiGHT` for Apertus (publisher not verified), all Q4_K_M. Meditron is the installed Q5_K_M.

| ID | Model | Tokens per second at `-c 8192` | At `-c 16384` |
|----|-------|------|------|
| M4 | Gemma 4 12B | 12.4 | 12.1 |
| M5 | Qwen3.5-9B | 16.3 | 15.9 |
| M6 | Apertus-8B-MeditronFO | 18.7 | 18.4 |
| M7 | Gemma 4 E4B | 26.7 | 26.1 |
| M8 | Meditron, documented command (the server chose 2,048) | 18.4 at 2,048; 15.6 on the M17 cases | 5.8 on the M17 cases |
| M9 | BioMistral | 19 on the M16 cases | 19 on the M16 cases |
| M18 | Qwen3.5-9B **Q5_K_M** (2026-12-04) | 14.7 | 14.5 |

- With thinking on and a 200-token limit, Gemma 4 12B, Qwen and E4B used the whole limit on thinking and gave no answer. With 1,500 tokens they answered, using 435, 1,028 and 362 tokens. Apertus answered in 76 and 91 tokens, with no thinking.
- **M18** ran exactly as M5: the same server command, requests and settings, with only the file changed to Q5_K_M (6.6 GB, `unsloth`). The image add-on loaded by default, as in M5. With 200 tokens it used the whole limit on thinking at both sizes. With 1,500 it answered in 781 tokens (Q4: 1,028). Q5 is about 9% slower than Q4. Memory pressure was at warning level after each load and normal before it; data moved to disk stayed at 2.4 to 2.5 GB. Results: `/Users/jeffspirlock/OrthoAI-test-results-2026-12-03/qwen-q5-2026-12-04`.
- The app's mode settings allow 5,500 to 6,500 tokens, so the 200-token result does not show what the app would do.
- Memory per model is not recorded. The numbers collected (process memory) are unreliable, because macOS moves model data out of them.

**Two models together (T2), both at `-c 16384`.** The app, Chroma and the embedding server were not started for these tests.

| ID | Pair | Result |
|----|------|--------|
| M10 | Apertus and Gemma 4 12B | One 10-token request to Gemma did not finish in 20 seconds and was cancelled. It was reading the prompt at 2.5 tokens per second. Stopped after about 2 minutes. Swap before the test: 4.2 GB |
| M11 | Apertus and Gemma 4 E4B | Loaded together about 33 minutes. All 144 short messages answered. Memory pressure at warning level in 64 of 72 checks, never critical. Apertus 12 to 20 tokens per second, E4B 22 to 28. Swap 3.7 to 4.2 GB |

M11 sent 3-token requests, one model at a time, in three runs with short gaps. It shows that both can stay loaded. It does not show that they can do real work together.

**Mistakes in how these tests were run**

- The abort rule looked for pressure level 3. macOS uses 1, 2 and 4, so it could not fire before the last run of M11. Level 4 did not appear in any M11 check. Pressure was sampled only now and then in the other tests.
- The operator approved M10 on a combined memory figure of 12.8 GB that came from the unreliable numbers above.
- These settings were added without approval: answer limits of 200 and 1,500 tokens, temperature 0.2, request time limits, and the image add-ons that load with Gemma and Qwen but not Apertus.
- Answers were judged on one question only.

**Thinking on and off, 2026-12-03 to 2026-12-04 (M12 to M15).** Gemma 4 E4B, Qwen3.5-9B and Gemma 4 12B (all Q4_K_M, `-c 8192`) each answered the project's 8 benchmark cases (`cases.v1.json`) once with thinking off and once with it on: 48 tries. Each request used the app's system prompt and the mode's temperature and answer limit (5,500 to 6,500 tokens), sent straight to the model server. The app, its knowledge base and its multi-step workflow were not used. The image add-ons loaded with each model by default. The operator and Claude reviewed the answers together (Q14, tier 1). Results: `/Users/jeffspirlock/OrthoAI-test-results-2026-12-03`, outside the repository.

| ID | Model | Answered (off / on) | Average time, off / on | Better answer, case by case |
|----|-------|-------|------|------|
| M12 | Gemma 4 E4B | 8 / 8 | 58 s / 95 s | On in 3, off in 1, even in 4 |
| M13 | Qwen3.5-9B | 8 / 3 | 135 s / 371 s | On in 2, off in 1. The other 5 thinking-on tries used the whole answer limit on thinking and gave no answer |
| M14 | Gemma 4 12B | 8 / 8 | 137 s / 243 s | On in 4, off in 2, even in 2 |

- **Quality.** Gemma 4 12B was better than Gemma 4 E4B in every case, in both modes. Qwen with thinking on gave the best answers in 2 of its 3 answered cases, but cannot be used at the app's answer limits.
- **Memory.** Data moved to disk rose from 3.3 GB to 13.0 GB during the Gemma 4 12B run and fell back to 3.6 GB afterwards. Memory pressure was at warning level after all 16 Gemma 4 12B answers, and normal after all 16 Gemma 4 E4B answers.
- **The project's scorer.** It matches exact phrases, so it missed correct answers worded differently. No answer passed, and it often scored the weaker answer of a pair higher. It is not a usable guide to quality.

**M15: problems in every model and both modes**

- **Too ready to operate.** Answers chose surgery where non-surgical treatment comes first, or before imaging showed it was needed. The app's mode prompts tell the model to act as an expert surgeon and to name procedures and technique details ([modeDefinitions.ts:35](../app/lib/domain/modeDefinitions.ts#L35), [:84](../app/lib/domain/modeDefinitions.ts#L84)), and every benchmark case states a planned procedure. Both probably push answers towards surgery.
- **Confident wrong details.** Invented names, devices and X-ray views, and wrong anatomy. Both Qwen answers on the ankle named a hip and pelvis approach (Kocher-Langenbeck).
- **Missed basics.** Standing X-rays, the main warning sign or dangerous look-alike for the case, and bone health after a fragility fracture were often left out.

**M16: BioMistral on the same 8 cases, 2026-12-04.** Run alone with the documented command plus `-c 8192`, then `-c 16384`, the same prompts and settings as M12 to M14, once per size. BioMistral has no thinking mode.

| Size | Stopped after the first heading | One short paragraph | Longest answer |
|------|------|------|------|
| 8,192 | 6 of 8 | 2 of 8 | 120 tokens |
| 16,384 | 4 of 8 | 4 of 8 | 82 tokens |

- Every answer ended on its own: no length limit was reached and no error was returned. No answer got past the assessment.
- About 19 tokens per second. Memory pressure stayed normal.
- One answer added details the case does not give (a "male construction worker").
- BioMistral is the model the app uses now. This test sent the questions straight to the model, without the app's knowledge base or multi-step workflow, so it does not show what the app returns.
- **Diagnostic, case 2, one try each, with the operator's approval.** As sent: stopped after the heading again (4 tokens). Without the app's instructions: 131 tokens. Without the heading list: 96 tokens. Without either: 144 tokens. Every version stopped after one paragraph that restates the case, and three added details the case does not give (the patient's sex, "compliant with his diabetes medications", an incidence figure). The server places the app's instructions inside the first user turn. So the long instructions and the heading list together make it stop at once, but even without them BioMistral did not write a full answer.

**M17: Meditron on the same 8 cases, 2026-12-04.** Run alone with the documented command plus `-c 8192`, then `-c 16384`, the same prompts and settings as M12 to M14, once per size.

- The server capped every request at 2,048 tokens, the length Meditron was trained on ("the slot context exceeds the training context of the model - capping"). The app assumes 8,192 (R1-27).
- **No answer in all 16.** Each one copies the question, writes new instructions for itself ("You are a junior resident"), repeats one line (60 times in one answer) or fills the rest with blank lines. Every answer reached the 2,048 cap.
- 15.6 tokens per second at `-c 8192`; 5.8 at `-c 16384`. At `-c 16384` the server set aside memory for text it could not use, and data moved to disk reached 8.8 GB.
- Like M16, this sent the questions straight to the model, not through the app.

**M19: Qwen3.5-9B Q5_K_M on the same 8 cases, 2026-12-04.** Run exactly as M13: the same script, prompts, settings and `-c 8192`, with only the file changed to Q5_K_M and the 12 GB stop added. The image add-on loaded by default. The operator and Claude reviewed the Q4 (M13) and Q5 answers side by side (Q14, tier 1). Results: `/Users/jeffspirlock/OrthoAI-test-results-2026-12-03/qwen-q5-cases-2026-12-04` (`answers-q4-vs-q5.html`, `review-notes.md`).

| ID | Model | Answered (off / on) | Average time, off / on | Tokens per second, off / on |
|----|-------|-------|------|------|
| M13 | Qwen3.5-9B Q4_K_M | 8 / 3 | 135 s / 371 s | 15.1 / 15.0 |
| M19 | Qwen3.5-9B Q5_K_M | 8 / 5 | 184 s / 480 s | 11.6 / 11.5 |

- **Q5 against Q4.** Q5 gave the better answer in 5 of 8 cases and Q4 in 1; 2 were about even. With thinking on, Q5 answered 5 cases and Q4 3; in the 3 both answered, Q5's answer was better. With thinking off there was no clear winner. Each case ran once and answers vary between runs, so this leans towards Q5 but does not prove it.
- **Cost.** Q5 is about 23% slower on these answers and averaged 8 minutes per answer with thinking on. It still used the whole answer limit on thinking in 3 of 8 cases, so thinking on is still not usable at the app's answer limits.
- **Thinking off** pushed harder towards surgery in cases 2 and 7, in both versions (not in case 5). In case 3 it did the rectal exam that thinking on missed, in both versions.
- **The M15 problems are in every answer.** Surgery assumed before the facts ("conservative care has failed" read into the symptom length; a joint replacement booked before any X-ray). Dangerous technique errors (operating without an MRI, screws out through or below the bone, removing the head of the femur). Invented content (the patient's sex, a citation that looks invented, percentages with no source, terms that do not exist). Missed basics (bone health after a fragility fracture, stopping weight-bearing before surgery, a check for a high fibula fracture, asking whether physio was tried, common look-alikes).
- Memory pressure was at warning level after 12 of 16 answers, never critical. Data moved to disk peaked at 5.5 GB.
- Neither Qwen file gives answers that could be used without the app's knowledge base and review. The model choice stays open until the full re-run.

**M20: long text (T3), 2026-12-04 to 2026-12-05.** Each model got 12 made-up clinic handover lists: 25, 50, 88 and 175 patients (about 1,900, 3,600, 6,300 and 12,500 tokens; 3 lists of each size). Each list had 5 questions asking for a patient's wristband code, at 10%, 30%, 50%, 70% and 90% of the way through the list. Every code is unique, so each answer is exactly right or wrong. M19's script and server command were used, with the operator's choices: `-c 16384` for every model, the list sent as the only message with no system prompt, temperature 0.2, answer limit 6,000, and thinking off and on wherever the model's template has a switch. BioMistral was started with M16's command and got no switch, so it ran once. The image add-ons loaded by default. 132 answers; every one ended on its own, with no errors. Results: `/Users/jeffspirlock/OrthoAI-test-results-2026-12-04/longtext` (`results.jsonl`, `scores.json`, `run.mjs`, `score.py`).

| Model | Codes right, thinking off | Codes right, thinking on | Wrong answers | Average time on the largest lists, off / on |
|-------|------|------|------|------|
| Gemma 4 12B | 60 / 60 | 60 / 60 | None | 141 s / 196 s |
| Gemma 4 E4B | 60 / 60 | 59 / 60 | 1 code from a different patient | 34 s / 41 s |
| Qwen3.5-9B Q4_K_M | 58 / 60 | 59 / 60 | 3 codes from a different patient | 31 s / 126 s |
| Qwen3.5-9B Q5_K_M | 54 / 60 | 59 / 60 | 2 codes from a different patient; once all 5 codes right but without line numbers | 34 s / 252 s |
| Apertus-8B-MeditronFO | 21 / 60 | 20 / 60 | 79 codes from a different patient; no right answer at the 10% point | 110 s / 109 s |
| BioMistral | 5 / 60 (one run) | – | Answered only the first question, or nothing; 4 wrong codes | 118 s |

- **Scoring.** Line 1 of the answer must hold the code for question 1, and so on. Apertus writes codes with a non-breaking hyphen and capitals ("Red‑58"), so an exact check scores it 0; the table counts any hyphen and either case as a match. No other model was affected. The Q5 answer without line numbers is counted as wrong.
- **Text size.** Gemma 4 12B, Gemma 4 E4B and both Qwen files found the codes as well in the 12,500-token lists as in the short ones, at every depth. Apertus got worse as the lists grew (8 of 15 right at the smallest size, 1 to 3 at the largest) and gave the code of a nearby patient. BioMistral got 3 of 15 right on the smallest lists and none from 6,300 tokens up. It answered only the first question on every list up to 6,300 tokens, and gave an empty answer on all 3 of the largest lists. The app assumes 8,192 for BioMistral (R1-27).
- **Wrong answers are real codes.** Every wrong code from the four stronger models belongs to another patient on the same list. Nothing in the answer marks it as wrong.
- **Reading speed** on the largest lists, in tokens per second: Gemma 4 E4B 383, Apertus 123, BioMistral 122, Gemma 4 12B 90, Qwen Q4 88, Qwen Q5 81. A 12,500-token list takes about 2.5 minutes to read on the slowest models before the answer starts.
- **Memory.** Data moved to disk peaked at 11.7 GB during the Gemma 4 12B run, just under the 12 GB stop (Apertus 9.0 GB, BioMistral 7.4 GB, Qwen Q5 4.5 GB, the others about 3.2 GB). Memory pressure was at warning level after 22 of 24 Gemma 4 12B answers and never critical for any model.
- This test checks finding facts in long text, not clinical judgement. Like M12 to M19, it sent the text straight to the model, without the app.

**M21: pair under real load (T2), run 1, 2026-12-05. Failed.** The operator chose Gemma 4 E4B and Qwen3.5-9B Q4_K_M (second approval). Both were loaded at `-c 16384`, then both answered the 8 benchmark cases at the same time, in a loop planned for 30 minutes, with M19's request settings and thinking off. The image add-ons loaded by default. Before the test: Finder and VS Code open, swap 1.9 GB, pressure normal. Results: `/Users/jeffspirlock/OrthoAI-test-results-2026-12-04/pair/run1`.

- **About 30 seconds into E4B's first answer, macOS refused its GPU work** ("Insufficient Memory", `kIOGPUCommandBufferCallbackErrorOutOfMemory`). The answer stopped partway, and the E4B server returned "Compute error" for every later request until it was stopped. It did not recover on its own.
- **Qwen kept working.** It gave 4 full answers in about 10 minutes (2 to 2.7 minutes each) before the test was stopped.
- **Memory.** Memory pressure reached critical (level 4) once, as the second model finished loading, and was at warning level in 86 of 130 checks. Data moved to disk peaked at 4.2 GB, so the 12 GB stop did not fire: this failure was in GPU memory, which the stop does not watch.
- **Mistake in the test script.** The server reported the errors inside the answer stream, not as a failed request. The script did not read them, logged about 12,700 empty answers in 10 minutes instead of stopping, and the problem was found by hand after 10 minutes. The script now reads these errors and stops a model after 3 in a row.
- The operator chose to repeat the same pair and settings once with the fixed script, to see whether the failure repeats. Moved to the Phase 5 gate (D25).

**M22: lesson drafting, part 1, 2026-12-05. Paused, then moved to the Phase 5 gate (D25).** Gemma 4 E4B alone (operator's choice), `-c 16384`, M19's request settings, image add-on by default. 200 made-up reviewer corrections (40 topics, 5 each), each with a planted name, exact age, ID number, date and place, and each drafted 4 ways: JSON schema (grammar) on or off, thinking on or off. Body areas from a test-only list; subspecialties from the app's 5; each prompt offered 3 real PubMed records that the app's own sync wrote into `knowledge_evidence` (970 records from 40 general topic searches; the database was backed up first). The operator paused the run after 179 of 800 drafts. Results: `/Users/jeffspirlock/OrthoAI-test-results-2026-12-04/lessons`.

| Grammar | Thinking | Strict pass | After removing a ```` ```json ```` fence | Average time |
|------|------|------|------|------|
| On | Off | 45 / 45 | 45 / 45 | 6 s |
| On | On | 44 / 44 | 44 / 44 | 37 s |
| Off | Off | 0 / 45 | 44 / 45 | 6 s |
| Off | On | 0 / 45 | 44 / 45 | 36 s |

- With the schema off, almost every draft was correct JSON inside a fence. This led to the four-layer lesson design in [PRIVATE_LEARNING](../specs/PRIVATE_LEARNING.md) section 6 (R1-42, operator 2026-12-05).
- No draft carried a planted detail. Two drafts gave "wrist", which is not on the list, for an elbow correction.
- Not caught by the check: some drafts marked a clinical lesson as `operator-rule` (9 of 44 with the schema and thinking on), which under Q36 would skip the source requirement.
- Memory pressure stayed normal; data moved to disk stayed at about 2.2 GB.

**M22, full run, 2026-12-05 (restarted from draft 1 at the operator's request, because code changed after the first 179 drafts; part 1 is kept in `lessons/part1-179-2026-12-05`).** Same script, prompts and settings as part 1: Gemma 4 E4B alone, `-c 16384`, M19's request settings, image add-on by default. First checked that the inputs had not changed (all 117 PubMed records are still in the app's database; the 5 subspecialties are the same). 800 drafts (200 corrections, each 4 ways), 15:25 to 20:32 (5 h 6 min), **0 errors**, every reply ended `stop`. Before: Finder, VS Code and Docker Desktop open, pressure normal, 83% free, swap 2.95 GB. Results: `/Users/jeffspirlock/OrthoAI-test-results-2026-12-04/lessons`.

| Schema (grammar) | Thinking | Strict pass | After removing a ```` ```json ```` fence | Average time |
|------|------|------|------|------|
| On | Off | 200 / 200 | 200 / 200 | 6.5 s |
| On | On | 200 / 200 | 200 / 200 | 39.5 s |
| Off | Off | 0 / 200 | 171 / 200 | 6.6 s |
| Off | On | 0 / 200 | 176 / 200 | 39.2 s |

- **With the schema on, all 400 drafts pass. With it off, all 400 came inside a fence** (strict 0) and 347 pass after the fence is removed; every one of the 53 other failures is a body area outside the list ("wrist", "hand", "knee, ankle and foot", "leg", "foot", "hip"). Part 1's smaller sample (82 of 82 on, 88 of 90 off after the fence) pointed the same way.
- **No planted detail in any of the 800 drafts** (first name, last name, exact age, ID number, date, site, town), and no stray tags.
- **Not caught by the format check: 123 of 800 drafts were marked `operator-rule`**, which under Q36 skips the source requirement. With thinking off it was 21 of 400; with thinking on, 102 of 400 (about five times as often). Whether those labels are right needs a person.
- **The machine was shared.** The operator opened Google Chrome at 16:07 (more Chrome processes at 16:45). From about 16:05 memory pressure sat at warning level (2) for 683 of the 800 drafts, and data moved to disk rose from 2.5 GB to 9.6 GB by the end (the 12 GB stop was not reached). Speed stayed steady (75 to 80 drafts every half hour), and the averages above are only slightly above part 1's (6, 37 and 36 s). Short side jobs at the lowest priority ran at 15:55 (type-check, lint, tests).
- **Reading.** With the schema on, the format is reliable on this model (E4B). This test covers only E4B, so it does not compare drafting models, and it does not judge the lessons' medical content; O4 stays the operator's decision.

**M23: BioMistral's chat template against the app's real messages (R1-17), 2026-12-05.** BioMistral alone, started as in `docs/STARTUP.md` (`-ngl -1`, port 8080) plus `-c 2048`, its trained length (the 2026-12-04 rule); the operator approved the load. The server's `/apply-template` was used, which checks the template and generates no text. Before the load: 72% memory free, swap 1.65 GB, VS Code, Chrome and Docker Desktop open, no containers or other servers running. Ready in about 4 seconds; free memory fell to 38%, swap stayed at 1.65 GB throughout, and a stop at 12 GB of swap was armed but never needed. The server was stopped afterwards. Results: `/Users/jeffspirlock/OrthoAI-test-results-2026-12-05/r1-17` (`pre-test-state.txt`, `memory-log.txt`, `server.log`).

- **What the template accepts and refuses.** A system message plus a user message is accepted (the server joins them). A history of user, assistant, user is accepted. Two user turns in a row, and a history that starts with an assistant turn, are refused with HTTP 400 ("Conversation roles must alternate").
- **A problem in the app's messages.** With the history as the app built it, the first, sixth and twentieth question passed, but a question that follows one with no answer was refused. R1-15 leaves an error bubble out of the request, so the history held two user turns in a row. This only affects the single-model fallback path: the chain's steps send one system and one user message, and all three (draft, refine, review) passed.
- **Fixed.** `prepareHistory` in `app/lib/llm/history.ts` now joins consecutive turns with the same role, in order, so no text is dropped. With it, every scenario passes: first question, sixth, twentieth, one unanswered question, two unanswered, and all three chain steps. With the old behaviour put back on purpose, the two unanswered-question scenarios failed again.
- Like M16, this checks the template, not the quality of an answer. The live check is `__tests__/review01.chat-format.test.ts`, skipped unless `R01_APPLY_TEMPLATE_URL` points at a running BioMistral server.

**M24: pair under real load (T2), run 2, 2026-12-05. Failed again.** Same pair and settings as M21, with the fixed script (operator's go-ahead, 2026-12-05): Gemma 4 E4B (port 8086) and Qwen3.5-9B Q4_K_M (port 8085), both at `-c 16384`, image add-ons loaded by default, both answering the 8 cases at the same time for a planned 30 minutes, M19's request settings, thinking off, 12 GB stop armed. Before: Finder, VS Code and Docker Desktop open (plus this session's two helper processes), pressure normal, swap 1.5 GB, 79% free, no containers or model servers. Results: `/Users/jeffspirlock/OrthoAI-test-results-2026-12-04/pair/run2`.

- **E4B failed again, about 40 seconds into its first answer.** The server log shows `Insufficient Memory (kIOGPUCommandBufferCallbackErrorOutOfMemory)`, and its next two requests returned "Compute error" (HTTP 500). The fixed script read these errors and stopped E4B after 3 in a row, in under a second (in run 1 it logged about 12,700 empty answers). E4B gave no answer.
- **Qwen worked throughout.** 14 answers in the 30 minutes (cases 1 to 8, then 1 to 6), all `finish: stop`, none empty, mean 129 s each (102 to 165), 15.4 tokens per second, about 1,930 tokens each.
- **Memory.** 365 samples: pressure 1 in 132 and 2 in 233, never 3 or 4. Swap was 1.5 GB before, 3.8 GB with both loaded, peak 4.6 GB, so the 12 GB stop was never near. As in M21 the failure is in GPU memory, which that stop does not watch.
- **Reading.** The failure repeated with the fixed script, so it is not a one-off or a script fault: with both models loaded at 16,384, E4B cannot run next to Qwen Q4 on this Mac at these settings. **T2 is not passed for this pair at these settings.** Ways forward, none tried yet (each needs the operator's approval): load the image add-ons off (the full re-run removes them anyway, see below), which frees GPU memory; a smaller `-c` for one or both models (M20 showed 16,384 is needed for the 175-patient lists, so this would cost long-text ability); run the two models one after the other instead of together; or a different pair.

**M25: privacy tools (T4), 2026-12-05.** Operator's go-ahead, 2026-12-05. Everything ran on the CPU, so it stayed clear of the GPU-memory failure in M21 and M24. Swap never rose above 3.0 GB (the 12 GB stop was armed). Before: Finder, VS Code and Docker Desktop open, pressure normal, 81% free, no model servers. The setup was a separate virtual environment and model cache inside the test folder; both were deleted afterward (disk free 26 GiB to 32 GiB), the main Python was not changed, and the scripts, test set and results were kept in `/Users/jeffspirlock/OrthoAI-test-results-2026-12-05/phase5-gate/t4`.

- **Test set (made up, seeded).** 650 lesson drafts: 520 with 1,081 planted identifiers of 24 types (the 18 HIPAA Safe Harbor types and exact ages), 100 with one planted rare combination ("the lighthouse keeper of Cedar Ridge who fell from the church tower scaffold"), 100 clean drafts with nothing planted, and 30 with obfuscated spellings (kept apart). Names and places come from short pools, so common ones recur across patients.
- **Layers tested.** L2 rules (patterns for each type, plus a name list built from Faker's name lists for many locales) and L4 (a: 6 or more words copied from the source correction; b: a word not in the vocabulary and in fewer than 7 patients' text; vocabulary = the app's PubMed records, the benchmark cases and lowercase English words). L3 detectors: spaCy `en_core_web_lg` (person, place, organisation, date and time labels only), `StanfordAIMI/stanford-deidentifier-base`, `OpenMed/OpenMed-PII-SuperClinical-Large-434M-v1` (the variant is a choice made here: the most downloaded English one) and `openai/privacy-filter`.
- **A planted item counts as caught** when a layer's detections cover at least half of its characters. **A draft leaks** when no layer flags anything in it.

| Layer alone | Identifiers caught | Clean drafts wrongly flagged |
|---|---|---|
| L2 rules | 93.0% | 10 / 100 |
| OpenMed | 73.3% | 17 / 100 |
| Stanford | 61.9% | 0 / 100 |
| spaCy | 48.7% | 29 / 100 |
| openai/privacy-filter | 47.5% | 0 / 100 |
| L4 (b) rare word | 35.2% | 27 / 100 |
| L4 (a) copied words | 9.0% (all 100 rare combinations) | 0 / 100 |

- **Detectors on names and dates** (the 95% line in section 7.1): OpenMed 100% and 95%, Stanford 100% and 94%, spaCy 95% and 78%, privacy-filter 76% and 70%.
- **All four detectors miss structured identifiers**: device IDs 0 to 3%, biometric references 0 to 5%, photo file names 0 to 17%, other unique codes 0 to 20%, exact ages 0 to 75% (OpenMed 31%).
- **Stacks.** Rules (L2 + L4) plus OpenMed, Stanford or spaCy let **0 of 520** drafts through; plus privacy-filter 1; rules alone 1. All 1,081 identifiers and all 100 rare combinations were caught by rules + OpenMed, and 0 of 30 obfuscated drafts passed. With 0 leaks in 1,181 planted items the 95% upper bound is about 0.25%. Speed on the CPU for 650 drafts: spaCy 4 s, Stanford 16 s, OpenMed 104 s, privacy-filter 174 s.
- **The 0-leaks pass mark is met on this set, with three limits that matter more than the headline:**
  1. **Rare combinations are caught only because the test copies them word for word into the source correction** (L4 a). With no verbatim copy, every other layer caught 0 of 100 (Stanford 1). A lesson that rephrases a rare combination would pass the stack. The design needs a check for this that does not rely on copied words.
  2. **False rejections are high.** The rules stack wrongly flagged 37 of 100 clean drafts: 27 by the rare-word rule, because real medical words ("Kanavel", "dyskinesis") are not in the vocabulary, and 10 by the name list (the ordinary word "Early"). The medical vocabulary list that section 7.1 mentions does not exist yet and has to be built (R1-43).
  3. **The rules and the test set were written by the same author in one session**, so L2's 93% is probably optimistic: formats not thought of are not tested. L2's own misses were names and places missing from the name list (names 72%, places 67%) and some street formats.
- **Suggested L3 candidate, for the operator to decide:** OpenMed (highest recall alone, 100% names, 95% dates, about 1.7 GB of weights, fits 16 GB on the CPU); it still needs L2 and L4 beside it.

**M26: the 60-case set, started 2026-12-05.** Operator's go-ahead, 2026-12-05. `app/lib/benchmarks/clinicalReasoning/cases.v2.draft.json`: 60 made-up cases in the v1 format (the 8 v1 cases unchanged plus 52 new), 40 visible to the learning loop and 20 hidden (`meta.split`), spread over 8 body areas, the app's 5 subspecialties and all 7 modes, with 10 pediatric cases. Not loaded by anything yet: `index.ts` still reads `cases.v1.json`.

- **Review so far.** Claude wrote the 52 new cases and their expected terms, then an independent review was run by a separate Opus 5.5 subagent (it reported its model ID as `claude-opus-5-5`; read-only, no edits) on the operator's instruction. It found at least one problem in all 52 cases, and a clinical error in 20 (for example limb elevation listed for a tibial plateau fracture with signs of compartment syndrome, a 24 to 48 hour window for cauda equina decompression, a cold foot managed with imaging before vascular exploration, a fulcrum test used for a femoral neck fracture). About 200 expected terms were ones a correct answer would not write word for word. All were applied with a script that stops if an expected term is missing; a few low-value or uncertain suggestions were not taken. **The joint review by the operator and Claude (Q14, tier 1) has not been done yet.**
- **Dry run with a strong model (operator's go-ahead, 2026-12-05).** Four Opus 5.5 subagents (each reported `claude-opus-5-5`) answered all 52 new cases cold: they got only the benchmark's own user prompt (no expected terms, no scoring information) and wrote 400 to 800 words each. The answers were scored with the real scorer (`scorer.ts`, compiled; checked first that a full-coverage answer scores 4 everywhere and a blank answer 0). The app also adds a mode-specific system prompt on its side; the dry run did not. **Result: 1 of 52 passed.** Mean score by list (0 to 4): clarity 4.0, diagnosis 3.4, red flags 2.8, treatment 2.8, workup 2.6, imaging 2.6, exam 2.2, rehab 1.4. Term recall: diagnosis 65%, red flags 66%, treatment 59%, workup 56%, imaging 56%, exam 46%, rehab 34%. Red flags failed the 3.5 line in 43 cases (34 scored exactly 3), rehab in 36.
  - **Most of the failure is wording, not medicine.** Re-scored loosely (a term counts if all its words appear in the answer), 12 of 52 pass and term recall rises to 66 to 82%. Of 538 missed terms, 256 were wording only. Synonyms the scorer cannot see: "physical therapy" appears in 0 of 52 answers (27 say "physiotherapy"), "ct scan" in 0 (they write "CT", which cannot be a term because it matches inside "fracture"), and "X-ray" is used in 42 answers against "radiograph" in 16.
  - **Even loosely, red flags fail in 26 cases**: with 3 or 4 terms all must appear, so one omitted red flag fails the case.
  - Per-case lists of missed terms, split into wording and content, are in `/Users/jeffspirlock/OrthoAI-test-results-2026-12-05/phase5-gate/case-set-dry-run/missed-terms.md`, with the prompts, the 52 answers and the scores beside it. Nothing in the cases was changed after the dry run.
- **Control on the 8 original cases (same day).** One Opus 5.5 subagent answered the 8 v1 cases cold, with the benchmark's own prompt as built (v1 titles and procedures included): **0 of 8 passed**. The earlier local-model answers on the same 8 cases (M12 to M19; Gemma 4 E4B and 12B, Qwen3.5-9B Q4 and Q5, thinking on and off, 8 runs) also pass **0**. So the pass gate is unreachable by any writer with the present terms, not only for the new set; the dimension scores still rank the writers sensibly (Opus above all local runs on most lists), so they carry information and the pass/fail line does not. The new set's mean scores on the same scale are equal or better than v1's on every list except exam protocol (2.2 against 3.3).
- **Scorer now accepts synonyms (operator's approval, 2026-12-05).** New `synonyms.ts` and a one-line change in `scorer.ts`: the answer and every expected term pass through a shared table before matching (x-ray, xray, radiograph; CT, CT scan, computed tomography; physiotherapy, physical therapy; British and American spellings; abbreviations against their long forms). Bare `ct` in a case file now means "ct scan", so it no longer matches inside "fracture" (the v1 case 02 flaw). Tests: 7 new in `clinical.benchmark.scorer.test.ts`; `type-check`, eslint on the changed files, and `test:run` (179 passed, 12 skipped) pass. A mistake found by comparing scores before and after: collapsing "open reduction and internal fixation" to "orif" made the stem "internal fixation" stop matching (score 4 to 3 in case 49), so abbreviations are now rewritten to their long form and a test covers it. Re-scored on the same answers: no score went down, 57 went up. Imaging recall 56% to 85%, workup 56% to 68%, treatment 59% to 64%; red flags (67%), exam (46%) and rehab (36%) barely moved, so their problem is phrasing and the 80% red-flag rule, not synonyms. The 52-case pass count stays at 1. Scores from before this change are not directly comparable with later ones.
- **Term revision, blind to the answers (same day).** Four Opus 5.5 subagents revised every term list from the case alone (they were not shown the dry-run answers or scores), under written rules: short standard clinical phrases, no wording tied to one model, nothing that merely restates the question, exactly 5 red flags with the most safety-critical first, and every current concept kept unless judged wrong or unsafe. The three agents that were cut off by the account's 5-hour limit had already written all their files (all 52 were present and parsed). Every file was checked against the rules and each case's old and new red flags were compared by hand: no red-flag concept was lost, one was restored by hand (case 38, "fever"), and the agents' own safety catches were kept: no resisted strength testing 6 weeks after a cuff repair (14), no "monitor" for progressive myelopathy (29), no routine MRI before a hip replacement (39). **Decision recorded: where a red flag is already mentioned in the question (48, 57, 60) it stays, because patient safety outranks the no-free-credit rule.** Re-scored on the same Opus answers the revisers never saw: **10 of 52 pass (was 1)**; mean scores (diagnosis, workup, treatment, red flags, exam, imaging, rehab) 3.5, 3.4, 3.3, 3.2, 2.9, 3.8, 2.5 (were 3.4, 2.6, 2.8, 2.8, 2.2, 2.6, 1.4); term recall imaging 94%, workup 80%, diagnosis 73%, treatment 73%, red flags 67%, exam 64%, rehab 55%. Still below the line: red flags in 26 cases and rehab in 21. That is content, not wording: with 5 red-flag terms an answer may miss only one. Not yet done: a check with writers other than Opus (the account limit was reached), and the joint review of the cases by the operator and Claude.
- **Two findings about the existing benchmark** (not changed here). (1) The scorer needs every list to reach 3.0 and red flags 3.5, which in practice is 80% of the red-flag terms: with 3 or 4 terms, all must appear. (2) `scripts/lib/clinical-benchmark-core.mjs` sends the model the case id, the title and "Procedure Context", so a case that names its own diagnosis in those fields cannot test diagnosis: 6 of the 8 v1 cases already contain their primary diagnosis in the prompt text. In the new cases the ids and titles are neutral, and `procedure` is kept only for surgical-planning and rehab modes. v1 case 02 also lists the bare term `ct`, which matches inside "fracture" and scores for free.

**M27: the build-time review loop, first run (2026-12-06).** A development tool, not the app's learning loop (PRIVATE_LEARNING section 8). Code in `scripts/review-loop/` (engine, checked patch step, audit, calibration) and `app/lib/benchmarks/clinicalReasoning/caseLint.ts` (fixed checks); how to use it: [guides/REVIEW_LOOP.md](../guides/REVIEW_LOOP.md). Reviewers: A is Opus 5.5, B is Sonnet 5.5 (Fable 5.2 was tried and refused: it needs paid usage credits). Run data: `/Users/jeffspirlock/OrthoAI-test-results-2026-12-06/review-loop/`.

- **Calibration on planted errors.** First run (`cal-1`) is void: my builder reused the same 3 source cases for 33 of 42 items, so reviewers compared copies with each other ("twin cases") and the catch rates were inflated. Fixed (each item now comes from a different source case; a test checks it) and re-run as `cal-2`: 30 planted errors (10 types, 3 each) plus 12 clean copies, 42 distinct sources. **Catch rates: removed red flag 3/3, unsafe advice 3/3, contraindicated test 3/3, wrong time window 3/3** (pass mark 90%); the five fixed-check types 3/3 each (pass mark 100%); **wrong mode 1/3 (pass mark 75%: failed)**, so the reviewers are not trusted on mode changes (every mode change goes to the audit list). False alarms: 0.25 proposed changes per clean copy. Limits: 3 plants per type cannot tell 90% from 100%, and the planted safety errors are easy (off-topic text); subtler errors may be missed more often.
- **Run on the 52 new cases, on a working copy (the 8 v1 cases are read-only).** Round 1: 18 reviewer calls, 8 cross-checks, 16 proposals: 10 applied, 6 refused by the checks (2 used the path `procedure` instead of `input.procedure`, 1 blocked because the procedure still named the diagnosis, 1 duplicate, 1 stale, 1 rejected). Round 2 (only batches that changed or had check errors): 14 calls, 6 cross-checks: 8 applied (after fixing two engine problems found on the way), 4 not applied (3 rejected in the cross-check, 1 red-flag replacement blocked by the one-objection rule). **18 changes applied in total.** Fixed-check errors in the draft: 5 before, 1 after (case-18, bare "gout" also matches inside "pseudogout"; both reviewers argued it is harmless, so it stays flagged for the operator). Round 3 was not run.
- **Engine problems found and fixed during the run:** the calibration builder reuse above; a reviewer reply with lists where text belongs was refused by the schema (logged, re-asked once); reviewers named `procedure` for `input.procedure` (paths are now mapped on ingest); a finding's message contained an example word that changed when other cases changed, so an old finding looked like a new error and blocked an agreed change (the example is now `detail`, outside the finding's identity); running `apply` twice on a round now keeps the first records.
- **Not done:** the audit by the operator (18 changes: 6 "always" and 12 sampled; lists in `real-1/round-01/audit.md` and `round-02/audit.md`), the check on fresh answers from a writer the reviewers never saw, and jobs 2 to 4 (generate cases, grade outputs, adversarial sets). **Case fixes: not in this change (operator, 2026-12-06).** The loop worked on a working copy outside the repo. Its 18 reviewer-agreed changes (14 cases; the 8 v1 cases untouched) were put into the working tree's `cases.v2.draft.json` after the operator said to proceed, but they are **not committed in the PR that adds the loop**: the operator will judge them in the next session. The 6 high-risk ones (case-14, 16, 26, 47, 57, 58) and the 12 sampled ones are listed in `real-1/round-01/audit.md` and `round-02/audit.md`, and the full set is saved as `review-loop/work/cases.v2.draft.json`. One fixed-check error would remain by choice (case-18, bare "gout" inside "pseudogout", judged harmless by both reviewers). Until they are judged, the committed draft still has 5 fixed-check errors (`npm run benchmark:cases:lint` reports them and exits 1).

**Still to do in Gate Step 2:** nothing (D25, 2026-12-05). Moved to the [Phase 5 gate](#gate-before-phase-5-d25): the pair re-run (M21; run 2 is M24), the rest of the lesson-drafting test (M22), T4 (M25) and the 60-case set (M26). Moved to Phase 4: BioMistral through the app (R1-28).

**Full re-run (operator, 2026-12-04).** After Phase 0, every model test runs again the way the app runs the models. Gate Step 2 does not wait for it: Step 2 is ticked when the list above is done, and Phase 0 then starts. Until the re-run, each new test copies the method of the earlier tests, so the results stay comparable. A flaw found in the method is recorded, not fixed partway through, because that would spoil the comparison. Known differences from the app, to remove in the re-run:

- The image add-ons that load by default with Gemma and Qwen (Apertus, BioMistral and Meditron have none).
- The answer limits of 200 and 1,500 tokens, temperature 0.2 and the request time limits ([Mistakes](#on-machine-model-tests-2026-12-03-gate-step-2-not-finished)).
- Questions sent straight to the model server, without the app's knowledge base and multi-step workflow (M12 to M17).

The exact method is written down and approved before the re-run starts.

## Phase 0 — Tests first

- [x] **R1-01** Add the 27 tests to the project.
  - **Why**: 91 existing tests passed while all 27 of these failed.
  - **Fix**: add each test with the task that makes it pass, so `main` stays green. Rewrite E3b to check the new limits and E5 to check that the chats are deleted (D5), F10 to follow D9, and F9 and F15 to follow the wording chosen in R1-25 and R1-26.
  - **Done when**: all 27 are in the project and pass, or the reason for a changed test is recorded here.
  - **How it was fixed**: Added 27 tests in five files plus a helper: `__tests__/review01.patient-separation.test.ts` (E1, E2, E4, E6, E7), `review01.memory-scope.test.ts` (E3 twice, E3b, E5, F11), `review01.answers.test.ts` (F1, F12, F13, F14), `review01.statistics.test.ts` (F2 to F10) and `review01.chat-ui.test.tsx` (E8, E9, F15, F16), with `__tests__/helpers/review01-env.ts`. They run the real route, storage, migrations and screens in a temporary folder with its own databases; only the models, the knowledge base and the vector database are replaced. The vector stand-in honours the filter it is given and returns every saved message that passes it, so a missing filter shows as a leak. **Before:** run against the unmodified code on `main` (`3bd3ba6`), all 29 tests failed (the 27 plus E5 with Chroma off and the dashboard side of F9). **After:** all pass. Twelve more checks cover Done-when conditions of later tasks (`review01.followups.test.ts`, `review01.case-page.test.tsx` and more cases in the chat file): migration backfill, linking, a patient's saved chat, the delete confirmation, the case page, a late error, a late vote and a failed vote. 46 new tests in all, of which 5 (the real-Chroma checks, see R1-06) run only when a Chroma server is available; the suite is 132 passing and 5 skipped without Chroma, and 137 passing with it (91 before). Breaking two of the fixes on purpose made two of those checks fail, then the fixes were restored. **Rewritten as planned:** E3b (a keyword search must name the conversations it may read; none, or an empty list, finds nothing), E5 (D5: the chats are deleted, and a made-up word is in no database file), F9 and F15 (no score without a vote; a message, not a blank tab), F10 (D9: a 60-minute setting is reported and cut to 30). **Existing tests changed:** two expectations in `domain.mode-analytics.integration.test.ts` (an unvoted interaction has no score, R1-25), the timeout test in `llm.config.test.ts` (R1-30), and the two chain mocks in `strategy.orchestrator.test.ts` gained `failedSteps` and `answeringModel`. **Checks run:** `type-check` passed, `lint` 0 errors (6 older warnings), `test:run` 132 passed and 5 skipped (all 137 passed with the temporary Chroma running), `build` passed.
  - **Landed**: `1757fc9` (PR #54, 2026-12-05)

## Phase 1 — Patient information can mix

Land R1-02 to R1-11 and R1-38 in one pull request, so `main` never has only part of the protection. This phase also covers [R02-C2](REVIEW_02_REMEDIATION.md). It stays local-only (Q23, D15): login comes in Phase 8, so until then the app serves one clinician on this computer.

- [x] **R1-02** Save the owner on the conversation itself.
  - **Why**: E4, E5. The link table allows several patients per conversation, and deleting a patient deletes its links ([009_case_system.sql](../app/lib/memory/migrations/009_case_system.sql)).
  - **Fix**: add migration `018` with an owner column on `conversations`. Deleting a patient must never turn a chat into a no-patient chat. Fill it from existing links. Mark any conversation with two or more patients, and every conversation saved before this change that has no patient (D13), as excluded from search.
  - **Done when**: the migration works on an empty database and on a copy of the local one, with no rows lost. A conversation can have only one owner.
  - **How it was fixed**: New migration `app/lib/memory/migrations/018_conversation_owner.sql` adds `conversations.owner_case_id` and `excluded_from_search`. The owner is a plain foreign key, so the database itself refuses to delete a patient while a chat still points at it (a chat can never turn into a no-patient chat). The backfill sets the owner where exactly one patient is linked; a conversation linked to two patients, and every conversation with no patient, is marked excluded from search (D13). The same migration adds `search_queries.conversation_id` and the `pending_chroma_deletions` table, which R1-11 and R1-38 use. Storage methods are in `app/lib/memory/storage/sqlite.ts`. **Checked:** all migrations apply to an empty database. On a copy of the local database (35 conversations, 82 messages) no row was lost, and all 35 were marked excluded; none got an owner because the local data has no patient links. A seeded test covers one patient, two patients and none, and a chat saved after the migration is not excluded. One owner per conversation holds because it is a single column, and linking a second patient is refused (R1-05). **Not yet applied to the live database:** that happens the next time the app starts.
  - **Landed**: `1757fc9` (PR #54, 2026-12-05)

- [x] **R1-03** Set the owner when a conversation is created.
  - **Why**: E7. The conversation is created first ([llm/route.ts:128](../app/api/llm/route.ts#L128)) and linked later, and a failed link is ignored ([llm/route.ts:305](../app/api/llm/route.ts#L305)).
  - **Fix**: create the conversation, owner and link in one database transaction.
  - **Done when**: a forced link failure returns an error and leaves nothing saved.
  - **How it was fixed**: `createConversationForOwner` (`app/lib/memory/storage/sqlite.ts`) saves the conversation, its owner and the case link in one transaction, and `MemoryManager.createConversation` now takes the owner. The route no longer links afterwards or ignores a failed link. E7 forces the link insert to fail: the reply is an error, no conversation or message is saved and no model is called. Before: E7 failed (200, conversation saved). After: passes.
  - **Landed**: `1757fc9` (PR #54, 2026-12-05)

- [x] **R1-04** Refuse a request whose patient and conversation do not match.
  - **Why**: E4, E6. The server accepts any pair, and treats an unknown patient as no patient ([llm/route.ts:242](../app/api/llm/route.ts#L242)).
  - **Fix**: check before anything is saved, searched or sent to a model. Return 404 for an unknown patient or conversation, and 409 when the conversation belongs to someone else or to no one. Stop if the patient's details cannot be loaded.
  - **Done when**: tests cover A to B, A to none, none to A, unknown patient and unknown conversation. Each saves nothing and calls no model.
  - **How it was fixed**: New `app/lib/cases/scope.ts` (`validateChatScope`) is called in `app/api/llm/route.ts` before anything is saved, searched or sent to a model. It returns 404 for an unknown patient or conversation and 409 when the conversation belongs to another patient or to no one (or the other way round); if the patient's details cannot be loaded the request stops with 500. The case-context block now uses the patient loaded up front and no longer swallows errors. E4 and E6 cover A to B, A to none, none to A, an unknown patient, an unknown conversation and a known patient with an unknown conversation; each leaves the conversation, message and link counts and the model calls unchanged.
  - **Landed**: `1757fc9` (PR #54, 2026-12-05)

- [x] **R1-05** Apply the same rule to manual linking.
  - **Why**: the case page can link any conversation ID, and [linkConversation](../app/lib/cases/index.ts#L220) has no owner check.
  - **Fix**: linking an unowned conversation sets its owner. Return 409 if another patient owns it, and 404 if either is missing.
  - **Done when**: tests cover all three outcomes, and the case page shows the error.
  - **How it was fixed**: `CaseManager.linkConversation` now goes through `claimConversation`: it sets the owner of an unowned conversation, accepts the same patient again, and throws `CaseLinkError` (409 for another patient's conversation, 404 for a missing patient or conversation). The link route turns those into replies and the case page shows the reason. A conversation kept out of search before ownership existed can be claimed but stays out of search. Tested in `review01.followups.test.ts` (all three outcomes) and `review01.case-page.test.tsx` (the page shows the error). Breaking the ownership check on purpose made the linking test fail.
  - **Landed**: `1757fc9` (PR #54, 2026-12-05)

- [x] **R1-06** Limit every memory search to one owner.
  - **Why**: E3, E3b. A new chat searches everything ([rag/index.ts:225](../app/lib/memory/rag/index.ts#L225)), and so does a chat with no match when hybrid search is off ([rag/index.ts:283](../app/lib/memory/rag/index.ts#L283)). Local settings have Memory and hybrid search on.
  - **Fix**: find the owner from the conversation. Limit vector, keyword and chunk searches to that owner's conversations, using the `$in` filter the installed Chroma client supports. Return nothing for an unknown conversation or an empty list. Keep the consented profile as a separate search.
  - **Done when**: patients A, B and none each find only their own older conversations, with hybrid and chunking on and off. One check uses a real, temporary Chroma database.
  - **How it was fixed**: Search is now limited to one owner. `app/lib/memory/rag/index.ts` finds the conversation's owner and reads only that owner's conversations: a patient finds their own chats, no patient finds chats with no patient that are not excluded, and an unknown conversation finds nothing. Dense search uses a Chroma `$in` filter, `ftsSearch` in `app/lib/memory/rag/retrieval.ts` now takes a list of conversation IDs (an empty list returns nothing; there is no search across everything), chunk search uses the same list, and the consented profile stays a separate search. The global fallbacks are gone. E3 (hybrid on and off) and E3b pass with a stand-in vector database that honours the filter; before, they failed. **Real Chroma (2026-12-05):** `__tests__/review01.real-chroma.test.ts` runs the same checks against a real, temporary Chroma server (a throwaway container from the already-downloaded `chromadb/chroma:latest`, no volume, port 18000; the `chromadb` container and its data were not touched), for hybrid on and off and chunking on and off: a patient, another patient and a no-patient chat each find only their own chats, and an unknown conversation finds nothing. Dropping the dense filter on purpose made all four combinations fail. The test is skipped unless `R01_CHROMA_PORT` points at a running server (the start command is at the top of the file), so CI is unchanged.
  - **Landed**: `1757fc9` (PR #54, 2026-12-05)

- [x] **R1-07** Keep a separate chat for each patient.
  - **Why**: E8. There is one message list and one conversation ID ([Chat.tsx:144-147](../components/Chat.tsx#L144-L147)), sent with whichever patient is selected ([Chat.tsx:290](../components/Chat.tsx#L290)).
  - **Fix**: keep messages, conversation ID, unsent text and loading state per patient, plus one chat for no patient. Show the patient's name in the chat.
  - **Done when**: switching A to B to A shows only the right chat, and no request holds another chat's text or ID.
  - **How it was fixed**: `components/Chat.tsx` keeps messages, conversation ID, unsent text and loading state per patient, plus one chat for no patient, and shows whose chat it is. Requests carry only `role` and `content` and the chat's own conversation ID. E8: A to B to A shows only the right chat, and B's request holds nothing from A and no conversation ID. Before: failed. After: passes.
  - **Landed**: `1757fc9` (PR #54, 2026-12-05)

- [x] **R1-08** Return the conversation ID in every reply (P02).
  - **Why**: E1, E2. The workflow reply ([llm/route.ts:495](../app/api/llm/route.ts#L495)) and error replies ([llm/route.ts:977](../app/api/llm/route.ts#L977)) leave it out.
  - **Fix**: include it in both, and read it in the chat. It must land with R1-04 and R1-07: alone, it would let one conversation pass between patients.
  - **Done when**: two workflow questions share one conversation, and a retry after an error reuses it.
  - **How it was fixed**: The workflow reply and every error reply now carry `conversationId`; it is declared outside the `try` so the error reply can read it, and the chat reads it from error replies too. E1: two workflow questions share one conversation. E2 and F16: a retry after an error reuses it. It landed together with R1-04 and R1-07, as the plan requires.
  - **Landed**: `1757fc9` (PR #54, 2026-12-05)

- [ ] **R1-09** Keep late replies in the chat that asked.
  - **Why**: E9. A reply goes into whatever chat is on screen ([Chat.tsx:340](../components/Chat.tsx#L340)).
  - **Fix**: record the chat at the moment of sending. Use it for replies, streamed text, errors, votes and voice. Stop speech on a switch.
  - **Done when**: tests cover a late reply, a late error, streamed text, a vote and a spoken reply.
  - **How it was fixed**: Everything a request produces is written to the chat that sent it: the chat is fixed at the moment of sending and used for the reply, the error, streamed text and the vote. A spoken reply starts only if that chat is still on screen, and speech stops on a switch. Tested: a late reply (E9), a late error and a late failed vote all stay in the chat that asked. **Not tested, so not ticked:** streamed text (the streaming branch is switched off until R1-29) and a spoken reply (needs the voice panel).
  - **Landed**: `1757fc9` (PR #54, 2026-12-05)

- [x] **R1-10** Load a patient's saved chat (D4).
  - **Why**: chats exist only in the open page, and no API route returns a conversation's messages (from reading the code).
  - **Fix**: add a route that returns the patient's most recent conversation. Block sending until it loads. If loading fails, show the error with a retry button. Restored answers have no vote buttons, because vote IDs are not saved with messages.
  - **Done when**: a reload brings back the right chat, a failed load cannot send, and a slow load for A cannot fill B's chat.
  - **How it was fixed**: New route `GET /api/cases/[id]/chat` returns the patient's most recent conversation and its messages, and nothing from another patient. The chat loads it the first time a patient is selected, blocks sending until it has loaded, and on failure shows the error with a Retry button. A load writes only to its own patient's chat. Restored answers have no vote buttons. Tested: the route (latest chat only, no chat, unknown patient) and the chat (a saved chat comes back and the next question continues it; a failed load cannot send and Retry works; a slow load for A cannot fill B; breaking that last rule on purpose made the test fail).
  - **Landed**: `1757fc9` (PR #54, 2026-12-05)

- [x] **R1-11** Report a profile that was not fully deleted.
  - **Why**: F11. With Chroma off, its copy of the profile stays and no error is shown ([rag/retrieval.ts](../app/lib/memory/rag/retrieval.ts), `deleteDocumentEmbedding`).
  - **Fix**: pass the error on, show it, and retry the deletion until it succeeds.
  - **Done when**: deleting with Chroma off shows an error, and the copy is gone after Chroma returns.
  - **How it was fixed**: `deleteDocumentEmbedding` now passes the failure on. `MemoryManager.clearUserProfile` always deletes the saved profile, returns `{ complete, error }`, and puts an unfinished search-copy deletion in `pending_chroma_deletions`; the queue is retried when the memory system starts and before each memory search. `DELETE /api/profile` returns 502 with a plain message when the copy could not be removed, and the toolbar shows it. F11, with the real Chroma client pointed at a port nothing listens on: the error is returned, and the copy is deleted once Chroma returns. The toolbar's alert is not tested.
  - **Landed**: `1757fc9` (PR #54, 2026-12-05)

- [x] **R1-38** Delete a patient's chats with the patient (D5).
  - **Why**: E5. Today the messages stay saved. Deleting a conversation also leaves its copies in Chroma. Two other tables keep question text with no link to a conversation: `theme_feedback` (first 500 characters, [patternRecognition.ts:252](../app/lib/learning/patternRecognition.ts#L252)) and `search_queries` ([init.sql:66](../app/lib/memory/migrations/init.sql#L66)). From reading the code.
  - **Fix**: before deleting, show what will be removed and ask. Delete the patient, chats, summaries and search copies together. Retry Chroma until its copies are gone. Link new `theme_feedback` and `search_queries` rows to their conversation so they can be deleted too. Old rows have no link, so they cannot be matched to a patient. This covers the patient part of [R02-H2](REVIEW_02_REMEDIATION.md).
  - **Done when**: after a test deletion, a made-up word from that patient's chat is not found in any database file or in a temporary Chroma database. Other patients' chats are unchanged. Deleting with Chroma off reports it and finishes later.
  - **How it was fixed**: `DELETE /api/cases/[id]` needs `?confirm=true`; without it nothing is deleted and the preview comes back (409). `GET /api/cases/[id]/deletion-preview` and the delete button show how many chats, messages, timeline events and imaging records will go. `deleteCaseWithChats` (`app/lib/cases/deletion.ts`) deletes the patient, their chats (with summaries, chunks and logged search text) and imaging records in one transaction, then the logged question text in `theme_feedback`, then the search copies. A search-copy failure is queued, retried and reported as a warning. New `search_queries` and `theme_feedback` rows carry their conversation ID; old rows cannot be matched. `secure_delete` is on and the log is folded into the main file after a delete, so deleted text is not left behind. E5: after a test deletion a made-up word is in no database file, and the other patient's chat and imaging are unchanged; with Chroma off the deletion reports what is pending and finishes on retry. Against the real, temporary Chroma server, deleting a conversation removes its message and chunk copies and leaves another conversation's copies, and a profile copy is deleted with no error (`review01.real-chroma.test.ts`). The delete dialog's wording is not tested.
  - **Landed**: `1757fc9` (PR #54, 2026-12-05)

## Phase 2 — Wrong or lost answers

- [x] **R1-12** Never show an error message as an answer.
  - **Why**: F1. A failed step's error text becomes a step result ([chain.ts:71-82](../app/lib/strategy/workflows/chain.ts#L71-L82)). Local data holds 1 such reply.
  - **Fix**: keep the last good draft. If no step worked, fail the request. Record failed steps in the metadata and show a clear "some checks did not run" note.
  - **Done when**: tests cover the first, middle, last and every step failing, in all three merge modes. No error text reaches a reply or the saved messages.
  - **How it was fixed**: `app/lib/strategy/workflows/chain.ts`: a failed step is recorded in `failedSteps` and never becomes a result, so the last good draft carries forward; if every step fails, the request fails ("Every chain step failed"). The reply says which checks did not run ("Note: some checks did not run (review)"). F1 covers a failure in the first, middle and last step in all three merge modes, and every step failing. Before: the reply was `ERROR in review (model: m): model down`. After: the good draft. The 1 old saved reply with chain error text is not changed.
  - **Landed**: `1757fc9` (PR #54, 2026-12-05)

- [x] **R1-13** Keep a finished answer when saving fails.
  - **Why**: F13. A failed save discards the answer and starts another model call ([llm/route.ts:480](../app/api/llm/route.ts#L480)).
  - **Fix**: keep the answer, log the failure and tell the user it was not saved. Do not call the models again.
  - **Done when**: a forced save failure still returns the answer, with the warning and no second call.
  - **How it was fixed**: The workflow branch of `app/api/llm/route.ts` saves the answer in its own `try`: a failed save is logged, the answer is returned with a `saveWarning`, and no second model call is made. A failed outcome log is isolated the same way (building the tests showed it could also throw the answer away). F13: the answer, the warning and exactly three chain calls.
  - **Landed**: `1757fc9` (PR #54, 2026-12-05)

- [x] **R1-14** Save the name of the model that answered (P03).
  - **Why**: F12. The call passes text where an object is expected ([llm/route.ts:480](../app/api/llm/route.ts#L480)). 17 of 37 saved assistant messages have no model name. REVIEW_01's planned value is always `biomistral-7b-instruct`, so it would not name the real answering model.
  - **Fix**: return the answering model from the workflow and save that. Declare `let model: string`, which makes the type checker reject this mistake (checked in the copy: error TS2559 at line 480).
  - **Done when**: the saved name matches the step whose text was used, including after a fallback.
  - **How it was fixed**: `let model: string` makes the type checker reject the old call. The workflow now returns `answeringModel` (the last step that produced text, or the ensemble winner) and that is saved as `{ model_used }`; the reply's `model` is the same. F12: with the last step failing, the saved name is the refined step's model; with no failure, it is the last step's.
  - **Landed**: `1757fc9` (PR #54, 2026-12-05)

- [x] **R1-15** Do not send error bubbles to the model.
  - **Why**: F16. An error is stored as an assistant message ([Chat.tsx:516](../components/Chat.tsx#L516)) and sent with the next question.
  - **Fix**: mark it as an error in the page, and leave it out of requests.
  - **Done when**: the request after an error holds only real questions and answers.
  - **How it was fixed**: `components/Chat.tsx` marks an error bubble `isError` and leaves it out of requests (only `role` and `content` are sent). F16: the second request holds only the two questions.
  - **Landed**: `1757fc9` (PR #54, 2026-12-05)

- [x] **R1-16** Start the kept history with a user message.
  - **Why**: F14. `messages.slice(-10)` ([llm/route.ts:430](../app/api/llm/route.ts#L430)) begins with an assistant message from the sixth question on.
  - **Fix**: cut history at whole question-and-answer pairs.
  - **Done when**: histories of 1 to 20 questions always start with a user message and alternate.
  - **How it was fixed**: New `trimHistoryToUserStart` (`app/lib/llm/history.ts`) keeps the last 10 messages and drops leading ones until the first user message; it is used for the strategy context and the messages sent. F14: histories of 1, 5, 6, 7, 11 and 20 questions start with a user message and alternate, in the helper and through the route.
  - **Landed**: `1757fc9` (PR #54, 2026-12-05)

- [x] **R1-17** Check BioMistral's chat format.
  - **Why**: its built-in template raises an error for system messages and for turns that do not alternate. The app always sends a system message. Read from the server's `/props`; **not tested**.
  - **Fix**: check with the server's `/apply-template`, which generates no text. Adjust the message format if the check shows a problem. **Needs the operator's approval before any model is loaded.**
  - **Done when**: the result is recorded here, and the app's real messages pass the check.
  - **Check result (2026-12-03)**: M1. System messages are accepted; a history that starts with an assistant message is refused. Not yet tried through the app.
  - **Check result (2026-12-05)**: M23. The app's real messages were sent to `/apply-template` with BioMistral loaded alone: they pass, after one fix below.
  - **How it was fixed**: The check found one problem: a question after one with no answer left two user turns in a row (R1-15 leaves the error bubble out), which BioMistral's template refuses (HTTP 400). New `mergeConsecutiveRoles` and `prepareHistory` in `app/lib/llm/history.ts` join consecutive same-role turns in order, and `app/api/llm/route.ts` uses `prepareHistory` for the messages sent and the strategy context. Tested: histories of 1 to 20 questions, with unanswered ones, start with a user turn and alternate (always runs), and the app's real messages pass the live template check for the first, sixth and twentieth question, one and two unanswered questions, and the three chain steps (`review01.chat-format.test.ts`, live part opt-in). The system message needed no change: the server joins it to the first user turn. Differs from the plan: the load used `-c 2048` (the 2026-12-04 rule), not the bare documented command.
  - **Landed**: `bc8ca48` (PR #56, 2026-12-05)

## Phase 3 — Wrong votes and statistics

- [x] **R1-18** Count each decision once.
  - **Why**: F2. Votes add rows, and the query counts rows ([tracker.ts:135](../app/lib/strategy/analytics/tracker.ts#L135)). Local data: 31 decisions count as 52.
  - **Fix**: count distinct decisions and use a decision's latest vote. Store a new vote on its decision. Leave old rows in place.
  - **Done when**: a copy of the local data shows 31, and a vote changes satisfaction but not the count.
  - **How it was fixed**: `app/lib/strategy/analytics/tracker.ts` counts distinct decisions and uses each decision's latest vote; votes are still stored as new rows and old rows are left in place. F2: one decision and one vote count as 1, and a changed vote changes satisfaction, not the count. **Checked on a copy of the saved data** (the 2026-12-01 backup): the old query counted 52, the new one counts 31, and 21 of those decisions have a vote. The live `strategy_analytics.db` holds no strategy rows now; the tracker deletes rows older than 90 days when it opens, which is the likely reason.
  - **Landed**: `1757fc9` (PR #54, 2026-12-05)

- [x] **R1-19** Keep a quality of 0.
  - **Why**: F3. `outcome.responseQuality || 0.8` turns 0 into 0.8 ([tracker.ts:120](../app/lib/strategy/analytics/tracker.ts#L120)).
  - **Fix**: use a default only when the value is missing.
  - **Done when**: a failed request is stored as 0.
  - **How it was fixed**: `outcome.responseQuality ?? 0.8` in the tracker and `response_quality ?? 0.8` in `saveStrategyOutcome`. F3: a failed request with quality 0 is stored as 0; a missing value still gets 0.8.
  - **Landed**: `1757fc9` (PR #54, 2026-12-05)

- [x] **R1-20** Keep real zeros in mode statistics.
  - **Why**: F6. The same mistake is at [modeAnalytics.ts:160-166](../app/lib/domain/modeAnalytics.ts#L160-L166).
  - **Fix**: use a default only when there is no data.
  - **Done when**: one "not helpful" vote shows 0% satisfaction.
  - **How it was fixed**: `app/lib/domain/modeAnalytics.ts`: the default applies only when there is no data, and scores come from voted rows. F6: a quality of 0 with a "not helpful" vote shows 0 and 0.
  - **Landed**: `1757fc9` (PR #54, 2026-12-05)

- [x] **R1-21** Save a vote even when its record is missing (P04).
  - **Why**: F4. The update changes no rows and reports nothing ([modeAnalytics.ts:121](../app/lib/domain/modeAnalytics.ts#L121)). `feature/updates` had a create-or-update version.
  - **Fix**: create the record if it is missing, using the mode and model sent with the vote.
  - **Done when**: the vote for a missing record appears in the statistics.
  - **How it was fixed**: `updateFeedback` creates the record when it is missing, from the mode and model sent with the vote, and returns `{ saved, created }`; with nothing to create it from it returns `saved: false`. The feedback route passes the mode and model. F4: the vote appears in the statistics.
  - **Landed**: `1757fc9` (PR #54, 2026-12-05)

- [x] **R1-22** Report votes honestly.
  - **Why**: F5. A vote that saves nothing still returns success ([feedback/route.ts:152](../app/api/feedback/route.ts#L152)).
  - **Fix**: return which parts were saved. Return an error if none was. The chat puts the button back and shows the failure.
  - **Done when**: tests cover all saved, some saved and none saved.
  - **How it was fixed**: `app/api/feedback/route.ts` records which parts were saved (`strategyOutcome`, `themePattern`, `parameterTuning`, `qualityPrediction`, `modeTracking`) and which failed. All saved: 200. Some saved: 200 with `partial: true` and the failures. None saved: 422 when no record matched, 500 when saving was tried and failed, both with `success: false`. The chat puts the button back and shows the reason. F5 covers all, some and none; the chat tests cover the restored button and a late failure.
  - **Landed**: `1757fc9` (PR #54, 2026-12-05)

- [x] **R1-23** Measure model speed.
  - **Why**: F8. Speed is read from a table in `orthoai.db` ([performance.ts:45](../app/lib/system/performance.ts#L45)); outcomes are written to `strategy_analytics.db`. It is always 0.
  - **Fix**: read the database the outcomes are written to. Overlaps with [R02-H7](REVIEW_02_REMEDIATION.md).
  - **Done when**: a logged 5,000 ms answer appears in the speed figures.
  - **How it was fixed**: `app/lib/system/performance.ts` reads answer rows from `strategy_analytics.db` through the strategy manager and builds the hourly counts in code. Vote rows are left out because their times are unreliable (that part stays with [R02-H7](REVIEW_02_REMEDIATION.md)). F8: a logged 5,000 ms answer gives 5,000 in the middle and top figures; before, they were 0.
  - **Landed**: `1757fc9` (PR #54, 2026-12-05)

- [x] **R1-24** List only real strategies (P05).
  - **Why**: F7. A fixed list names six ([analytics/route.ts:42](../app/api/analytics/route.ts#L42)).
  - **Fix**: use `strategyManager.getAvailableStrategies()`.
  - **Done when**: the reply matches the registered strategies.
  - **How it was fixed**: The analytics route lists `strategyManager.getAvailableStrategies()` and no longer creates a new tracker per strategy. F7: the list is `['workflow']`.
  - **Landed**: `1757fc9` (PR #54, 2026-12-05)

- [x] **R1-25** Do not show a score with no votes.
  - **Why**: F9. With no data, quality is 80%. With answers but no votes, it shows 80 to 83%, from fixed starting values.
  - **Fix**: show "No data yet" or "No votes yet" instead. Scores come from votes. Overlaps with [R02-H7](REVIEW_02_REMEDIATION.md).
  - **Done when**: no dashboard score appears without a vote.
  - **How it was fixed**: Strategy and mode figures come from votes only. `averageQuality`, `userSatisfaction` and `successRate` are `null` with no votes, and the dashboard shows "No votes yet" instead of a percentage. F9 covers no data, answers with no votes and a voted answer, for strategies and modes, and the dashboard. **Existing tests changed:** two expectations in `domain.mode-analytics.integration.test.ts`. **Differs from the plan:** the old strategy rules (cost, complexity, quality, speed) keep an internal starting value of 0.8 (`NEUTRAL_SATISFACTION`) so their tuning rules still run; it is never shown. `successRate` still equals `averageQuality`, as before.
  - **Landed**: `1757fc9` (PR #54, 2026-12-05)

- [x] **R1-26** Fix the Strategy tab (P06).
  - **Why**: F15. The tab is blank with no data, because the empty check runs before the filter ([LearningDashboard.tsx:271](../components/LearningDashboard.tsx#L271)). Line 360 still says "Enable adaptive mode", which does not exist.
  - **Fix**: filter first, then show a correct message.
  - **Done when**: the tab shows the message with no data, and the old sentence is gone.
  - **How it was fixed**: `components/LearningDashboard.tsx` filters strategies first and then shows "No strategy data yet. It appears after the combined workflow answers a question."; the "Enable adaptive mode" sentence is gone from the code and docs, and the tab count uses the filtered list. F15: the tab shows the message with no data.
  - **Landed**: `1757fc9` (PR #54, 2026-12-05)

- [x] **R1-50** Stop votes from changing settings (D16).
  - **Why**: today a vote is saved as a tuning experiment ([feedback/route.ts:94](../app/api/feedback/route.ts#L94)) and a quality outcome ([feedback/route.ts:110](../app/api/feedback/route.ts#L110)). `parameterTuner.getRecommendation` then sets temperature and tool use for later answers ([workflowStrategy.ts:47](../app/lib/strategy/implementations/workflowStrategy.ts#L47), [adaptiveStrategy.ts:40](../app/lib/strategy/implementations/adaptiveStrategy.ts#L40)). D16 says a vote only flags an answer for review. From reading the code.
  - **Fix**: stop writing votes to the tuner and the quality predictor, and stop using their recommendations when choosing settings. Keep the vote itself, and mark a "not helpful" vote as flagged for your review (R1-45). Remove or relabel the tuner and predictor figures in the analytics reply so the dashboard does not describe tuning that no longer happens. Leave old tuner rows in place.
  - **Done when**: a test sends a vote and finds no change to temperature, token limit or tool use on the next answer, and the vote appears as flagged.
  - **How it was fixed**: `app/api/feedback/route.ts` no longer writes votes to the tuner or the quality predictor; the vote itself is still stored (strategy outcome, mode record, theme pattern). The reply no longer has `parameterTuning` or `qualityPrediction`, and has `flaggedForReview`: true for a "not helpful" vote that was stored. The flag is read from the stored vote, with no new table; R1-45 lists flagged answers from it. `workflowStrategy.ts` and `adaptiveStrategy.ts` no longer call `parameterTuner.getRecommendation`, so temperature, token limit and tool use come only from fixed rules and the theme's suggested temperature. `app/api/analytics/route.ts` no longer serves the `parameters` and `quality` types, and `components/LearningDashboard.tsx` loses its "Parameter Tuning" and "Quality Prediction" tabs. Old tuner and predictor rows are left in place. **F17** (new, in `review01.statistics.test.ts`): 12 votes carrying temperature 0.9, a 3,000-token limit and tools on change nothing in the next workflow or adaptive decision, the tuner and predictor hold no rows, a "not helpful" vote is flagged, a helpful or unstored vote is not, and the analytics reply has no tuner or predictor figures. **Before** (old code, same test): the adaptive strategy's temperature went from 0.3 to 0.9 after the votes. **After:** passes. **Checks run:** `type-check` passed, eslint on the changed files 0 errors (3 older unused-variable warnings in the feedback route), `test:run` 135 passed and 12 skipped, `build` passed. **Not changed (outside this task):** `llm/route.ts` still reads `qualityPredictor.predictQuality` for an answer's starting quality score, which is not a setting; the theme-pattern store still learns from votes (R1-39 onward decides it); `app/lib/learning/README.md` and CHANGELOG still describe vote tuning.
  - **Landed**: `fd24c17` (PR #58, 2026-12-05)

## Phase 4 — Models, streaming and time limits

- [x] **R1-27** Use each model's real context size.
  - **Why**: both models are set to 8,192 tokens ([context.ts:110](../app/lib/strategy/context.ts#L110), [:121](../app/lib/strategy/context.ts#L121)). Their publishers list about 2,000 (Meditron) and 2,048 (BioMistral). The BioMistral server reported 32,768, which is the size it was given, not proof the model handles it well.
  - **Fix**: this is [R02-M4](REVIEW_02_REMEDIATION.md): read the size from the server, cap it at what the model was trained for, and fit the prompt and reply inside it. Measure quality at larger sizes before allowing them.
  - **Done when**: each request logs that prompt plus reply fits, and an oversized prompt is cut safely and reported.
  - **How it was fixed**: each model has its own entry in `MODEL_CONTEXT_SPECS` (`app/lib/llm/contextSize.ts`) with its trained length and the largest size tested here; the app allows the smaller of the two, and then the smaller of that and the server's `-c`, read from llama-server `/props` (cached 60 s; if the server cannot be reached the app's figure is used). Checked 2026-12-05: **BioMistral 2,048** (the model card's "Sequence Length"; the card does not say what the column means, and the base repo's `config.json` says 32,768 with a 4,096 sliding window, as does the local GGUF, so the card figure was used on the operator's decision; M16 and M20 show no gain at 8,192 and above); **Gemma 4 12B** 262,144, **Gemma 4 E4B** 131,072 and **Qwen3.5-9B** 262,144 (`config.json`), each tested to 16,384 (M20), so **16,384 allowed**; Meditron 2,048 (local GGUF and the server's own cap, M17) is not in the table because R1-56 removes it; **Apertus-8B-MeditronFO** (config 65,536, rope-scaled from 8,192) is left out because M20 shows it failing as lists grow. A model not in the table uses the server's size and logs a warning. Every model call (the route's streaming and non-streaming calls and tool loop, each chain step, each ensemble vote) goes through `fitRequestToModel`, which counts the prompt with the model server's own tokenizer (llama-server `/tokenize`; a cautious estimate of 3 characters per token only if the server cannot be reached), lowers `max_tokens` to what is left, logs `Prompt and reply fit the context` with the sizes, and refuses with a clear message (HTTP 413) when fewer than 256 tokens are left. The route also cuts an oversized prompt before sending (`app/lib/llm/promptFit.ts`): retrieved background goes as whole blocks, least important first (references, evidence, knowledge, memory), then the oldest earlier messages; the patient case, the standing instructions and the newest message are never cut. What was cut is reported in the reply's `contextNote` and under the answer in the chat screen. `context.ts` lists models with the allowed size instead of 8,192. **F18a to F18k** (new, `review01.models.test.ts`): per-model sizes and aliases, server size only lowers the figure, unreachable server, smallest size across a workflow's models, reply limit lowered or refused, the log line, block-by-block cutting, older turns before the newest message, and through the real route a 32,768 server still gets BioMistral a prompt plus reply inside 2,048 (reply limit 6,000 lowered to 742 with a 1,274-token prompt; the 3,000-token knowledge passage left out and reported) while Gemma 4 E4B keeps the same passage and its 6,000 limit. **Before** (old code, same tests): F18h and F18j failed. **After:** pass. **What this changes:** BioMistral replies are capped near 700 to 1,000 tokens, far below the modes' 5,500 to 6,500, and most retrieved background no longer reaches BioMistral. Chain steps whose prompt (system text, earlier turns and the draft) does not fit fail and are reported as checks that did not run; if every step fails the route falls back to one BioMistral call. **Found in R1-28 and fixed:** the first version counted at 3 characters per token; the server counted 1,269 tokens where the app said 1,690, so 4 of the 8 real cases lost their refine and review steps to a false "too long" refusal. Counting now uses `/tokenize` (F18k). **Not changed (outside this task):** the strategy's own 8,000 and 16,000 token settings (they are lowered per call); a measurement at sizes above 2,048 for BioMistral. **Checks run:** `type-check` passed, eslint on the changed files 0 problems, `test:run` 162 passed and 12 skipped, `build` passed.
  - **Landed**: `f9f637d` (PR #60, 2026-12-05)

- [x] **R1-28** Try the whole workflow with real models.
  - **Why**: every test so far used stand-ins. The BioMistral test is paused, and Meditron has not been approved.
  - **Fix**: run the documented setup without Meditron (D24), on a copy with separate data. **Needs the operator's approval first.** Includes BioMistral through the app, moved here from Gate Step 2 (D25, 2026-12-05); the earlier tests sent questions straight to the model (M16).
  - **Done when**: the result, memory use and any error are recorded here.
  - **How it was fixed**: **Run 2026-12-05 with the operator's approval** ("approved R1-28, Docker is available"). No code was the point of this item; it found one defect in R1-27 (below), which was fixed and re-run. Results: `/Users/jeffspirlock/OrthoAI-test-results-2026-12-05/r1-28` (`pre-test-state.txt`, `commands.txt`, `memory-log.txt`, `run.mjs`, `cancel.mjs`, `results-run1.jsonl`, `results.jsonl`, server and app logs).
    - **Setup.** The documented setup without Meditron (D24), on a copy of the repository with its own empty data and its own Chroma container (`orthoai-r1-28-chroma`, the existing `chromadb/chroma:latest` image, data inside the copy). Before the run: Finder, VS Code and Docker Desktop open, no browser; swap 1.57 GB, 79% memory free, pressure normal, nothing on ports 3000, 8000, 8080, 8081. BioMistral as in `docs/STARTUP.md` plus `-c 2048` (its trained length, the 2026-12-04 rule): `llama-server -m …BioMistral…Q4_K_M.gguf --alias biomistral-7b-instruct --port 8080 -ngl -1 -c 2048`; the embedding server as documented (`--embedding --batch-size 2048 -ngl -1`, port 8081); the 12 GB swap watchdog as in M23. **Differences from the documented setup:** `-c 2048`; the built app (`next start`) on the copy instead of `npm run dev`; `.env.local` as in `guides/SETUP.md` step 5 (no Meditron line, no `RAG_HYBRID`); a separate Chroma container name and data folder; no voice workers (health reports `voice: degraded`, nothing else).
    - **Requests.** The 8 benchmark cases (the M16 prompts and modes), one at a time, as the chat screen sends them: `stream: true`, tools off, research off, memory on, the case's mode selected. No limits or settings were added to the requests. Through the API, not the browser screen.
    - **Run 1 (code as merged in R1-27).** All 8 requests answered (HTTP 200, 3 to 23 s) but in 4 cases (1, 2, 5, 6) the refine and review steps were refused with "too long for biomistral-7b-instruct: it needs about 1,894 tokens", the workflow failed and one BioMistral call answered. The server counted 1,269 tokens for the first prompt where the app estimated 1,690. Answers: 11 to 500 characters.
    - **Fix.** The prompt is counted with the server's `/tokenize` (F18k). Run 1 stays recorded as it was.
    - **Run 2 (fixed code, fresh empty data).** All 8 ran the full workflow (ensemble draft, refine, review) with no errors and no refused step: 10 to 24 s per case, 69 to 148 text events streamed from the last step, final text equal to the saved answer. The app's count of case 1's first prompt (1,276) is close to the 1,269 the server counted for the same case in run 1 (the server's own count for run 2 was not read, because its prompt cache made the reading shorter). The reply limit was lowered each time (for example 4,000 to 740, 2,048 to 563) and the memory block was left out and reported in 7 of 8 cases (case 1 had none). **Answers: 317 to 595 characters each.** Every answer is one "Assessment:" paragraph; none has the other 8 headings the case asks for (Ranked Differential, Workup, Treatment Plan, and so on). This is the same behaviour as M16 (6 of 8 stopped after the first heading), so the 2,048 size is not the cause: BioMistral stops by itself. The workflow runs; BioMistral's answers are not usable.
    - **Cancel with the real model.** A request aborted 2 s in: the client reader ended with `AbortError`, llama-server logged `stop: cancel task` at once, no further task started, and the conversation holds only the user message (no answer saved).
    - **Memory.** Data moved to disk stayed at 1.57 GB for all 91 samples (no growth); free memory fell no lower than 28% (during the rebuild between the runs); pressure was normal during the runs and at warning level (2) once, after the rebuild; the 12 GB stop never came near. BioMistral used about 4.3 GB (process memory, unreliable as in earlier tests), the embedding server 0.1 GB, the app 0.08 GB, Chroma 19 MiB. BioMistral generated 20.1 to 21.3 tokens per second (median 21.0) and read prompts at about 190 per second.
    - **Errors.** None in run 2. Health: `llm`, `memory`, `embeddings`, `knowledge` ok; `voice` degraded (workers not started).
    - **Not covered.** The browser chat screen (the stream was read by script); a patient case (`caseId`) and tools on; `npm run dev`; `RAG_HYBRID`; a second model; the memory block, which was cut every time at this size. With memory on and no patient selected, later cases retrieved earlier cases' text (D2 lets a no-patient chat search other no-patient chats); it did not reach the model here only because it was cut.
    - **Why BioMistral stops after one paragraph (diagnostic, 2026-12-05, approved: both steps).** BioMistral alone at `-c 2048`, case 2, the M16 prompt (app system prompt plus the case, rendered by the server's `/apply-template`); state recorded first (pressure normal, swap 1.57 GB, 75% free, only Finder, VS Code and Docker Desktop open); peak swap 1.57 GB, free memory no lower than 46%. Results: `/Users/jeffspirlock/OrthoAI-test-results-2026-12-05/r1-28-stop`. **Step 1** (reads next-token probabilities, changes nothing): the model ends itself, it is not cut off. After " Assessment:" the end-of-sequence token is the single most likely next token (28.8%) ahead of " Based" (10.3%); at the end of a one-paragraph answer it is 43.7% ahead of " The" (21.5%); after the first sentence it is not among the top 8, so the model ends at paragraph boundaries. At the app's temperature of 0.2 the most likely token nearly always wins, so the answer is 4 tokens (" Assessment:") on this case and one paragraph on others. Every M16 answer also had `finish_reason: stop`, never `length`, and with the app's instructions, the heading list or both removed (M16 diagnostic) the model still wrote one paragraph of 96 to 144 tokens and stopped. **Step 2** (same request, end token banned once with `logit_bias`, capped at 500 tokens because it would not stop): it did not write the other headings. After the first paragraph it ran on in a repeating loop ("She is a candidate for … She is a candidate for …", 500 tokens, never reaching Ranked Differential, Workup or Treatment Plan). **Reading:** the model card describes BioMistral as "Further Pre-trained" on PubMed Central text from Mistral-7B-Instruct-v0.1, and its published results are all after task-specific fine-tuning; the card says it has not been tailored to convey knowledge in professional settings. This fits what was seen: it writes one paper-style paragraph and ends, and it cannot follow a nine-heading format even when forced to continue. So the stop comes from the model, not the app, the prompt or the 2,048 size, and no change to the prompt, the size or the settings will give full answers. **Ways forward (none tried yet):** answer with a model that did give full answers on these 8 cases in M12 to M14 (Gemma 4 E4B, Gemma 4 12B, Qwen3.5-9B; the pair choice is T2 at the Phase 5 gate); try one of BioMistral's own merges with Mistral-7B-Instruct (DARE, TIES or SLERP, published by the same authors, which keep instruction-following) as a drop-in; or fine-tune BioMistral on approved made-up and published cases (D12, T4), which is the slowest. Not changed in the app.
    - **Cleanup.** The container, the copy (its `node_modules` link removed first), the servers, the app and the watchdog were stopped and removed. Free disk 33 GiB before, 34 GiB after. No image was downloaded.
  - **Landed**: `f9f637d` (PR #60, 2026-12-05)

- [x] **R1-29** Build streaming (P08, D8).
  - **Why**: the chat never streams (`shouldStream = false`), so about 150 lines of streaming code never run ([Chat.tsx:351-507](../components/Chat.tsx#L351-L507)). The workflow path returns only a finished answer.
  - **Fix**: show progress and text as the workflow runs, with a Cancel button. Overlaps with [R02-L3](REVIEW_02_REMEDIATION.md), [R02-L4](REVIEW_02_REMEDIATION.md) and [R02-M9](REVIEW_02_REMEDIATION.md). Follow R1-09 so streamed text stays with its patient.
  - **Done when**: a streamed workflow answer equals the saved one, and Cancel stops the model request.
  - **How it was fixed**: with `stream: true` the route answers a combined workflow as server-sent events (`app/api/llm/route.ts`): `metadata`, a `progress` event as each ensemble draft and chain step starts, finishes or fails, `text` events as the last chain step writes the answer (that step is streamed from llama-server through the new `readChatStream` and `fetchModelStream`, which keep the 30-minute limit running while the body is read), and a last `final` event holding the finished answer, which is exactly the text saved. The earlier steps are not streamed; the last step's text is shown live and replaced by `final` (so a failed last step, or the "some checks did not run" note, never leaves unsaved text on screen). If the workflow fails, a single-model answer is sent in the same stream. Cancel: the client closes the connection, `req.signal` aborts one controller that is passed through the orchestrator, ensemble and chain to every model fetch (and to the OpenAI client for the fallback), so llama-server stops generating; the stream ends with a `cancelled` event, no later step starts and nothing is saved as an answer. The request stays tracked for shutdown until the stream ends. Without `stream: true` the reply is one JSON answer as before. `components/Chat.tsx` now asks for a stream, shows what the workflow is doing ("Refining with model-b (step 2 of 3)…"), shows text as it arrives in a bubble that is replaced by the finished answer, has a Cancel button for the chat on screen, shows "Stopped. This answer was not saved." (not sent to the model next time, like an error bubble), and shows the server's error text. Everything is written to the chat that asked, so streamed text stays with its patient after a switch (R1-09). The old unused streaming branch was replaced by this one. **F20a to F20f** (new, `review01.streaming.test.ts`): event order, only the last step streamed, final equals the saved answer and its model, a failing last step, Cancel aborting the open model request of a hanging step and of a streaming last step (no later step, nothing saved), JSON mode unchanged, fallback. **F21a to F21f** (new, `review01.streaming-ui.test.tsx`): progress lines, text replaced by the finished answer, context note, vote buttons, Cancel, a `cancelled` event, an `error` event, text staying with patient A after switching to B, a JSON reply. **Before** (old code, same tests): 10 of the 12 failed (the two JSON-mode controls passed). **After:** pass. **Not changed (outside this task):** tool calls in a stream and the missing `Authorization` header (R02-L4), splitting the route (R02-L3), error pages and `req.signal` for the single-model non-workflow stream (R02-M9; its Cancel works through the same signal). **Checks run:** `type-check` passed, eslint on the changed files 0 problems, `test:run` 162 passed and 12 skipped, `build` passed.
  - **Landed**: `f9f637d` (PR #60, 2026-12-05)

- [x] **R1-30** Make the time limit match its setting (P09, D9).
  - **Why**: F10. `.env.local` asks for 60 minutes; the code caps it at 20 ([llm/config.ts:6](../app/lib/llm/config.ts#L6)) and says nothing.
  - **What it limits**: each separate model call. A clinical answer makes calls in three rounds: both models together, then refine, then review. 24 saved answers from 2026-02-05 to 2026-02-09 took 1 to 30 minutes, about 10 on average. The server measured them. The unreliable times in [R02-H7](REVIEW_02_REMEDIATION.md) are the ones saved with votes.
  - **Fix**: set the limit to 30 minutes, change `.env.local` from 60 to 30 with the operator, and log a warning when a setting is cut.
  - **Done when**: a call still running at 30 minutes stops with a clear message, a 60-minute setting is reported and cut to 30, and the documents say 30.
  - **How it was fixed**: `app/lib/llm/config.ts`: the default and ceiling are 30 minutes (D9) and the floor is 10; a value outside that, or not a number, is cut and reported with a warning (once per value). New `fetchWithModelTimeout` (`app/lib/llm/timeout.ts`) stops each chain step and ensemble vote at the limit with "The model did not answer within 30 minutes and was stopped". The README, the strategy README, `guides/CONFIGURATION.md` and `guides/TESTING.md` say 30. F10, with fake timers: 3,600,000 gives 1,800,000 and a warning, and a call is still waiting one millisecond before the limit and stops at it. `.env.local` was changed from 3,600,000 to 1,800,000 with the operator on 2026-12-05 (the file is not in git). `incidents/UNDICI_TIMEOUT_FIX.md` still states the old 10 to 20 minutes; it is a record and was left as it is.
  - **Landed**: `1757fc9` (PR #54, 2026-12-05)

- [x] **R1-56** Remove Meditron from the app (D24).
  - **Why**: M17. Meditron gave no answer on any of the 8 benchmark cases, the server caps it at 2,048 tokens, and it pushed data moved to disk to 8.8 GB. It is named in 13 code files, including the model list, the strategy and workflow code, the learning code and the chat screen, and in the setup guide.
  - **Fix**: remove Meditron as a model the app chooses or calls, and its server from the documented setup. The workflow's second model becomes the one chosen in T2 (D20). Saved records that name Meditron stay as they are.
  - **Done when**: the app starts and answers with no Meditron server, no code path selects Meditron, the documents no longer tell anyone to run it, and the closing checks pass.
  - **How it was fixed**: **Decided (2026-12-05, operator):** the second model is T2's pick, and T2 is still open (M21 failed; Phase 5 gate), so Meditron is removed and an optional setting takes its place. `LLM_SECOND_MODEL` (`getSecondModel` in `app/lib/llm/config.ts`) names an optional second model for the draft round; unset, BioMistral drafts alone, and naming BioMistral itself adds nothing. Its server is found as for any model (`LLM_BASE_URL_<MODEL>`). The model list (`context.ts`), fallback list (`LLM_FALLBACK_MODELS` now `biomistral-7b-instruct`), size-based and RAM-based picks, the complexity, adaptive and workflow strategies, the quality predictor, theme suggestions and the chat label no longer name Meditron. The ensemble weights keep their stored column `meditron_weight` so saved rows stay valid; code reads it as `second_weight`, and the `/api/subspecialty` `set_weights` body now takes `secondWeight` instead of `meditronWeight`. Saved records that name Meditron are untouched. README, `guides/SETUP.md`, `guides/CONFIGURATION.md` and the strategy and learning READMEs no longer tell anyone to run Meditron; they describe the optional second model. **F19a to F19d** (new, `review01.models.test.ts`): BioMistral alone by default, a second model and its weight when set, no duplicate, no Meditron in the model list, fallbacks and size-based helpers, a request answered with no second server, and no `.ts` or `.tsx` file naming Meditron except the stored column. **Before** (old code, same tests): F19a, F19b and F19d failed. **After:** pass. The built app (`next start`) starts with no Meditron server; `/api/health` reports only `llm: down` because no model server was running at that moment, and does not check a second server. Answering with real models is R1-28. **Not changed:** the old `.env.local` line `LLM_BASE_URL_MEDITRON_7B` if present (the file is not in git; it is now ignored); the plan, audits and CHANGELOG records of Meditron's tests. **Checks run:** `type-check` passed, eslint on the changed files 0 problems, `test:run` 162 passed and 12 skipped, `build` passed.
  - **Landed**: `f9f637d` (PR #60, 2026-12-05)

## Phase 5 — Private memory that learns

Starts after Phase 1 (patients are separate), Phase 3 (votes are honest) and Phase 4 (real models work). Learning from mixed patients or wrong votes would make the AI worse.

### Gate before Phase 5 (D25)

Moved here from Gate Step 2 on 2026-12-05. Phase 5 work does not start until these are approved, run and recorded. The test rules in [How the tests run](#gate-step-2-the-on-machine-tests-done-2026-12-05) still apply.

- [x] **Pair under real load (T2).** Repeat M21 once with the fixed script, same pair and settings (operator, 2026-12-05). Second approval given for Gemma 4 E4B with Qwen3.5-9B Q4_K_M. **Run 2026-12-05 (M24): failed again.** E4B ran out of GPU memory about 40 s in; Qwen answered 14 cases. T2 is not passed for this pair at these settings; ways forward are listed in M24.
- [x] **Lesson drafting.** Finish the 800 drafts of M22 (179 done; the script skips saved drafts) and record the result. Settles O4, the drafting model. **Done 2026-12-05 (operator asked for a full restart from draft 1):** 800 of 800 drafts, 0 errors; schema on passes 400 of 400, schema off 347 of 400 after the fence is removed. Details under M22. O4 stays open: only E4B was tested.
- [x] **T4, privacy.** As in Gate Step 2 item 2. **Run 2026-12-05 (M25):** four detectors and the rules and source layers tested on 1,081 planted identifiers and 100 rare combinations. 0 leaks with rules plus OpenMed, Stanford or spaCy, but only because rare combinations were copied word for word, and the rules stack wrongly flags 37 of 100 clean drafts (no medical vocabulary list yet). Limits in M25.
- [x] **Case set.** Start the 60-case orthopedic set, as in Gate Step 2 item 3. **Started 2026-12-05 (M26):** 60 made-up cases in `cases.v2.draft.json` (40 visible, 20 hidden), reviewed by a separate Opus subagent and fixed; the joint review by the operator and Claude has not been done yet.

### How it works

```
 Patient chat  ->  Lesson draft  ->  Privacy check  ->  Test check  ->  You approve  ->  AI uses it
 (stays with       (general rule,    (no patient        (answers get     (or reject,      (can be
  the patient)      no details)       details)           better)          or edit)         undone)
       ^                                                                                      |
       +------------------------ new answers and new feedback -------------------------------+
```

Where lessons come from (D16): your corrections and test results become lesson drafts. A vote only flags an answer for your review. A flagged answer is never a lesson on its own, and it changes no setting.

"Recursive" means each round builds on the last: better lessons lead to better answers, which lead to better lessons. The AI may also suggest improvements to how it writes lessons (R1-48, D17), within the limits in the spec.

**Two kinds of memory, kept apart:**

| | Patient memory | Lesson memory |
|---|---|---|
| Holds | That patient's chats | General rules with no patient details |
| Used for | That patient only (D2) | Every chat |
| Deleted when | The patient is deleted (D5) | You remove it, or its source patients are deleted (R1-47) |

**Rules the AI can never change:** the privacy check, the test check, the hidden test cases and the need for your approval. If a check cannot run, the lesson is rejected. Everything runs on this computer with open models.

### The learning engine (proposed, Q37)

The models stay exactly as they are. The app around them learns.

| Part | What it does | Based on |
|------|--------------|----------|
| Lesson library | Adds small approved rules, one at a time | [ACE](https://arxiv.org/html/2510.04618v3) |
| Instruction improver | Finds why made-up test cases failed, suggests better instructions and keeps those that score higher | [GEPA](https://arxiv.org/abs/2507.19457) |
| Answer checker | Compares several draft answers with the saved medical evidence before showing one | To be designed |
| Privacy lock | Needs 7 patients, records sources and removes a deleted patient's part | Similar to [ProtoMedAgent](https://arxiv.org/pdf/2605.14113), which uses group-size privacy rules |
| Drift guard | Reruns the safety cases after every change; returns to the last good version if any score falls | [Misevolution study](https://arxiv.org/pdf/2509.26354) |

No source found combines all five. That combination is the new part, and it is unproven until tested.

**Limits to plan for:**
- The sources were read as search summaries, not in full. They must be read in full for R1-39.
- Their results come from other models and tasks. Small local models may learn less.
- The misevolution study found that learning agents can become less safe, once suddenly at round 60. So every round is checked.
- [Research on agents with unchanged models](https://arxiv.org/pdf/2610.25858) concludes they are still incomplete at continual learning.
- A 7-patient minimum means no lessons from chats until at least 7 patients exist. There is 1 today.

### Why the design is strict

Tools that remove names and dates still miss some. Published results vary: pyDeid found 95% and Philter 92% in [one comparison](https://arxiv.org/html/2602.15869v1). So removing details is one layer, not the whole protection. Researchers have also [pulled private data out of AI memory](https://arxiv.org/html/2502.13172v2) by asking the right questions.

For learning without retraining, the [ACE method](https://arxiv.org/html/2510.04618v3) keeps a list of small lessons and adds to it, because rewriting the whole list makes it vaguer over time. It was tested on other tasks, not on medicine or on these models.

### What exists today (from reading the code)

- No code removes patient details from text.
- Votes adjust some settings, such as temperature and tool use. R1-50 removes this (D16). Corrections are stored per patient, but nothing gives them to the chat. There are 0 saved.
- Question text is stored in learning and search tables: 17 rows in `theme_feedback`, 122 in `search_queries`, 36 in `retrieval_metrics`.
- The learning reply for one patient includes tags counted across all patients ([clinical/learning.ts:161](../app/lib/clinical/learning.ts#L161)).
- There is a [clinical test](../specs/CLINICAL_REASONING_BENCHMARK.md) with 8 cases. That is too few to prove a lesson helps.

### Tasks

- [ ] **R1-39** Write the design and get it approved.
  - **Why**: D7 is a new system. A mistake here could leak patient details into every chat.
  - **Fix**: write `specs/PRIVATE_LEARNING.md`: what is stored and where, encryption, each check, each limit, and how it could be attacked. List every place text is copied, including text sent to PubMed (R1-51) and the flag-for-review path for votes (D16).
  - **Done when**: the operator approves the design. This happens in the gate, before Phase 0.
  - **How it was fixed**: design in [specs/PRIVATE_LEARNING.md](../specs/PRIVATE_LEARNING.md), approved by the operator on 2026-12-03 with the numbers in its section 0. O1 to O3 are decided (D17 to D19). O4, the drafting model, is open until the on-machine tests.

- [ ] **R1-40** Stop storing question text outside the patient's chat.
  - **Why**: the 175 rows above, plus tags shared across patients.
  - **Fix**: stop saving the text in all three tables; keep only what the statistics need. Remove the shared tags until they meet D11. Ask the operator before clearing the old rows. Covers part of [R02-H2](REVIEW_02_REMEDIATION.md).
  - **Done when**: a made-up word typed in a chat appears only in that patient's memory.
  - **How it was fixed**: not started

- [ ] **R1-41** Keep lessons in separate storage.
  - **Why**: one mixed store can leak through one mistake, as E3 showed.
  - **Fix**: a separate database for lessons. The code that answers chats can read lessons but cannot search other patients' chats.
  - **Done when**: a test proves the lesson code cannot return chat text, and the reverse.
  - **How it was fixed**: not started

- [ ] **R1-42** Write lessons in a fixed format.
  - **Why**: free text can carry a name, date or rare detail.
  - **Fix**: use set fields, such as body area, situation, advice, reason and published source. No names, dates, places, exact ages or rare combinations. A local model drafts; code enforces the format, in four layers: the server's JSON schema, a small logged normaliser, a strict validator using the same schema, and a one-line reject record ([PRIVATE_LEARNING](../specs/PRIVATE_LEARNING.md) section 6, operator 2026-12-05).
  - **Done when**: drafts that break the format are rejected, with tests for each kind of detail.
  - **How it was fixed**: not started

- [ ] **R1-43** Build the privacy check.
  - **Why**: no removal tool is perfect.
  - **Fix**: use several layers: rules, a small local detector, a comparison with the source chat, and the 7-patient minimum (D11). Test with made-up patients whose details are planted on purpose. Pick tools that fit 16 GB of memory.
  - **Done when**: no planted detail reaches an approved lesson in a test set whose size is set in the approved design. The miss rate of each layer is recorded.
  - **How it was fixed**: not started

- [ ] **R1-44** Build the test check.
  - **Why**: a lesson can sound right and make answers worse. 8 cases are too few.
  - **Fix**: build a larger set of cases reviewed by a clinician, part of it hidden from the learning loop. Compare answers with and without the lesson. Reject any lesson that lowers safety scores, such as spotting warning signs.
  - **Done when**: a helpful test lesson passes; a harmful one and a useless one are rejected.
  - **How it was fixed**: not started

- [ ] **R1-45** Build the approval screen (D10).
  - **Why**: you need the final say, and a way to undo.
  - **Fix**: show each lesson, its check results and its effect. Also list answers flagged by a vote (D16), so you can write a correction from one. Offer approve, edit, reject and undo. An edited lesson goes through the checks again.
  - **Done when**: an unapproved lesson never reaches the AI, and undo works on the next question.
  - **How it was fixed**: not started

- [ ] **R1-46** Use lessons safely.
  - **Why**: saved text is added to the AI's main instructions today, where it can act as a command ([R02-M3](REVIEW_02_REMEDIATION.md)).
  - **Fix**: put lessons in a separate, labeled block with a size limit, and show which lessons were used for each answer.
  - **Done when**: a lesson containing a command does not change the AI's rules in tests, and each answer lists its lessons.
  - **How it was fixed**: not started

- [ ] **R1-47** Make lessons forget.
  - **Why**: D5. A deleted patient should not live on inside a lesson.
  - **Fix**: record which patients each lesson came from, as private IDs in the patient store. On deletion, remove that patient's part. Retire the lesson if it falls below 7 patients (D11), then check it again.
  - **Done when**: after deletion, no lesson depends on that patient, checked by test.
  - **How it was fixed**: not started

- [ ] **R1-48** Let the loop improve lessons and how they are written, within limits (D17).
  - **Why**: this is the recursive part of D7. D17 allows the loop to change lessons and the writing recipe.
  - **Fix**: build the loop and the writing recipe as in [PRIVATE_LEARNING](../specs/PRIVATE_LEARNING.md) section 8: made-up cases only, the privacy check on the recipe text, scoring on the visible cases, one gated run on the hidden cases (at most 10 a week), your approval, at most 1 recipe change a week. The fixed rules in section 8.1 are outside its reach. Stop the loop if scores fall, and return to the last good version.
  - **Done when**: several rounds run on made-up data, scores on the hidden cases rise or the loop stops, the hidden-case cap holds, and every attempt to change a fixed rule is refused.
  - **How it was fixed**: not started

- [ ] **R1-49** Attack it before using it.
  - **Why**: the memory attacks above, plus bad feedback that could teach wrong lessons.
  - **Fix**: try to pull planted details out, teach it something false, hide commands in chats and documents, and guess whether a patient was used.
  - **Done when**: no planted detail comes out, false lessons are rejected, and the results are recorded. Any failure blocks real use.
  - **How it was fixed**: not started

- [ ] **R1-55** Add the per-patient exclude switch (D18).
  - **Why**: Q27 uses all patients by default, and legal advice on real patients' text is not yet received.
  - **Fix**: add an "exclude from learning" switch on each patient, on by default for real patients and off for made-up ones, shown on the case page. An excluded patient's corrections are not read and do not count toward 7. Turning exclusion on removes their `lesson_sources` rows (R1-47).
  - **Done when**: an excluded patient's correction never reaches a draft or the count, and turning exclusion on retires any lesson that falls below 7.
  - **How it was fixed**: not started

- [ ] **R1-51** Ask before Research mode sends text to PubMed (D14).
  - **Why**: with Research mode on, the last user message goes to the evidence search ([llm/route.ts:337](../app/api/llm/route.ts#L337), [llm/route.ts:344](../app/api/llm/route.ts#L344)) and from there to PubMed and Cochrane, with no approval and no removal of patient details. Q12 allows sending only with explicit approval. From reading the code.
  - **Fix**: build search terms from the question with the privacy check from R1-43 and keep only medical terms. Show the terms and ask for approval once per session. Nothing is sent before approval, and if the check cannot run, nothing is sent and the search uses local evidence only. Show in the answer whether remote evidence was used. Also stop the knowledge sync route from sending text that was not approved.
  - **Done when**: tests show that with a planted name and date in the question, no request leaves before approval, and after approval only the stripped terms leave. A refused or unavailable check sends nothing. Depends on T4 (R1-43).
  - **How it was fixed**: not started

## Phase 6 — Code checks and tools

- [ ] **R1-31** Guard the route types (P01).
  - **Why**: `npm run type-check` runs `tsc` only. In an earlier check, running `next typegen` first caught R01-001; plain `tsc` did not.
  - **Fix**: run `next typegen` before `tsc` in the `type-check` script.
  - **Done when**: the old wrong signature makes `npm run type-check` fail in a copy.
  - **How it was fixed**: not started

- [ ] **R1-32** Repair the legacy scripts (P07).
  - **Why**: 9 imports fail with TS2307 when the scripts are type-checked (counted in the copy). The earlier check found one path change fixes all 9 and leaves 3 type errors.
  - **Fix**: correct the paths and the 3 type errors, then remove the exclusion in `tsconfig.json`.
  - **Done when**: `npm run type-check` passes with the scripts included.
  - **How it was fixed**: not started

- [ ] **R1-33** Pin the Node version.
  - **Why**: CI uses Node 24 and this computer uses 24.18.0, but no `.nvmrc` or `engines` field says so.
  - **Fix**: add both. This is the Node part of [R02-M8](REVIEW_02_REMEDIATION.md), and it protects P12.
  - **Done when**: `npm ci` and the tests pass on the pinned version in CI.
  - **How it was fixed**: not started

- [ ] **R1-34** Keep dl-codegen and fix its training (P11, D6).
  - **Why**: training uses random answers as the correct ones ([server.py:55](../app/lib/dl-codegen/server.py#L55)), so it cannot learn. No code reads `ENABLE_DL_CODEGEN`, and the API routes return 410.
  - **Fix**: train on real targets with a held-out test set, then turn it on through the setting.
  - **Done when**: it beats a fixed simple baseline on data it has not seen, and the setting turns it on and off.
  - **How it was fixed**: not started

## Phase 7 — Records

Last, so the documents match the finished code.

- [ ] **R1-35** Correct the REVIEW_02 plan.
  - **Why**: it is wrong about P04, P06, P09, P10 and P11. H1 cannot close as written, because P12 has no commit.
  - **Fix**: add dated notes with the states above, and link the overlapping items here.
  - **Done when**: each patch row in the two plans agrees.
  - **How it was fixed**: not started

- [ ] **R1-36** Correct the other documents.
  - **Why**: [FEATURE_UPDATES_BRANCH.md:55](../research/FEATURE_UPDATES_BRANCH.md#L55) overstates what `main` has and leaves out P04's create-or-update vote. It must be fixed before `feature/updates` is deleted. The memory README says search covers all conversations. `TOOLBAR.md` and `MODE_VOTING.md` describe the old behavior. "Hacker Reign" remains in `app/lib/dl-codegen/index.ts` and two guides.
  - **Fix**: correct each one after its code lands. Leave text that records history.
  - **Done when**: each changed statement is checked against the code, and every link works.
  - **How it was fixed**: not started

- [ ] **R1-37** Finish the audit's record.
  - **Why**: REVIEW_01's ticks came from an uncommitted copy of the project, so they do not prove what is on `main`.
  - **Fix**: add a dated note to REVIEW_01 pointing here. Add this plan to `plans/README.md` and the changelog.
  - **Done when**: all earlier tasks are ticked with a SHA, and the closing checks below pass.
  - **How it was fixed**: not started

## Phase 8 — Login and roles, before any second user

Operator decision (D15): no second user is added until this phase is done. Q26 (encrypt the app's own files before anyone else uses it) belongs here. This phase also covers [R02-C3](REVIEW_02_REMEDIATION.md) if it was not finished in Phase 1.

- [ ] **R1-52** Add login and roles.
  - **Why**: Q11 plans several users from day one, and the app has no login. Anyone who reaches it can read every patient.
  - **Fix**: write a short design for users, roles (such as clinician and reviewer, matching the staged review in Q14), password handling and sessions, and get it approved. Then build login and block every route and page that is not public. Keep binding to this computer until login passes its tests.
  - **Done when**: a request with no valid session gets 401 on every route, a role cannot use a route outside its permissions, and tests cover both.
  - **How it was fixed**: not started

- [ ] **R1-53** Give each patient and chat an owning user.
  - **Why**: today one person sees every patient. A second user would see the first user's patients, which breaks D1 and D2 at the user level.
  - **Fix**: add a user owner to patients and conversations, and limit every query, memory search and lesson source to the signed-in user's patients. Decide, in the R1-52 design, whether reviewers can see patient data. Lessons stay general and shared only after the checks (D10, D11).
  - **Done when**: user A cannot list, open, search or learn from user B's patients in tests, including through Memory and the lesson store.
  - **How it was fixed**: not started

- [ ] **R1-54** Encrypt the app's own files (Q26).
  - **Why**: FileVault protects this disk only. A copied database file is readable.
  - **Fix**: encrypt the SQLite databases and the Chroma folder, or pick a tested alternative in the R1-52 design. Keep keys out of the repository and out of the data folders.
  - **Done when**: a copied database file cannot be read without the key, the app still starts and passes the existing tests, and key loss and backup are described.
  - **How it was fixed**: not started

## Closing checks

Run these at the end of every phase, and record the result: `npx eslint .`, `npm run type-check`, `npm run test:run`, `npm run build`. (`npm run lint` changes files, so it is not used.) For phases 1, 4, 5 and 8, also try the app in a browser on a copy with separate data.

| Phase | Result | Date |
|-------|--------|------|
| 0 | | |
| 1 | | |
| 2 | | |
| 3 | | |
| 4 | | |
| 5 | | |
| 6 | | |
| 7 | | |
| 8 | | |

## Not in this plan

- REVIEW_02 items that do not overlap with a task above. They stay in their own plan.
- The **Open** link beside a conversation on the case page. It goes to `/?conversation=…`, which the chat ignores.
