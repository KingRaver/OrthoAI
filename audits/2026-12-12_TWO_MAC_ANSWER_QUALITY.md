# Two-Mac Live Run and Answer Quality Tests

Type: audit
Status: complete-with-open-items (dangerous medical errors, listed under "Open")
Last verified: 2026-12-12, `main` at `86577b9`. The instruction change was tested on `fix/record-only-answers` at `afbfc31`, which is not merged.

**Question:** does the app work with the writer on one Mac and the second model on another, how good are its answers, and what makes them better or faster?

**Answer:** the two-Mac setup works, and patient separation, cancel and no-store passed. The answers are not safe yet. New writer instructions and dropping the two rewrites cut the average time from 516 s to 127 s and stopped invented test results and treatments, but four of six answers still held a dangerous statement. What is left is missing medical knowledge, which instructions cannot supply.

All patients were made up. Claude scored every answer by reading it, against keys written beforehand. The operator approved the first key. Raw files are on the operator's Mac in `~/OrthoAI-test-results-2026-12-12/`; folder names are given below.

## Setup

- Writer: Qwen3.5-9B Q4_K_M on a Mac mini M4 16 GB, reached through an SSH tunnel ([guide](../guides/SECOND_MAC.md)).
- Second draft: Gemma 4 E4B Q4_K_M on a MacBook Air M4 16 GB, which also ran the app, the embeddings and Chroma.
- Both at `-c 16384`, thinking off unless stated.

## 1. Live run of the app (`live-run/`)

Eight benchmark patients (`case-01` to `case-08`) and the checks below, through the production build on an empty database.

| Check | Result |
|---|---|
| One patient's details in another patient's chat, or in a chat with no patient | Not shown |
| The same patient in a new chat | Remembered |
| A second clinician opening the patient or the chat | Refused (404) |
| Cancel | Both models stopped, no answer saved |
| No-store | Nothing saved |
| Connection to the second Mac | No drops during the run. Before it, the mini fell asleep once for about 20 minutes |

Average 516 s per answer (eight patients and one follow-up). First text after 4.5 to 7.5 minutes.

| Step | Average | Share |
|---|---|---|
| Two drafts at once | 145 s | 28% |
| Comparison | 34 s | 7% |
| "Refine and expand" rewrite | 169 s | 33% |
| "Do NOT shorten" rewrite | 168 s | 33% |

**Defects found**

| Defect | State |
|---|---|
| Answers over 512 tokens were never filed for search (13 of 13) | Fixed, PR #107. The operator's index was rebuilt: 6 messages filed, 0 failed |
| A correct draft comparison was rejected when Qwen numbered the drafts from 0 (5 of 6 written pairs) | Fixed, PR #108. Afterwards 6 of 6 right, twice |
| The Tools button has no effect in normal chat: simple questions switch tools off, and the workflow answers before reaching them | Open |
| A short follow-up repeated 72% of the first answer | Open on `main`. The rewrites are removed on the unmerged branch, but follow-ups were not retested |
| macOS memory pressure at warning level for part of the run | Likely the model servers' prompt cache. See section 2 |

**Answer errors:** reading the eight answers in full gave 5 dangerous and 28 serious errors (`ANSWER-KEY-v1.md`). By what it takes to see them: 7 need only the patient's record, 4 are contradictions, 22 need orthopedic knowledge.

## 2. Memory and speed (`gemma-air/`, `cache-test/`)

| Writer's server | Memory | Swap |
|---|---|---|
| Default prompt cache (8 GB), after 25 replies | 8.4 GB | 5.9 GB |
| `--cache-ram 2048`, after 28 requests | 3.2 GB | 1.2 GB |

No loss of speed (17.0 tokens a second). The second test was lighter: about 90,000 tokens, against 122,000.

Time on the writer's Mac can be calculated: **seconds = prompt tokens / 195 + answer tokens / 17**. Over 27 replies the mean error was 0.4 s. So speed does not need testing, only quality. Gemma on the Air reads at about 500 and writes at about 26 tokens a second.

## 3. A model as checker (`checker-run1` to `checker-run4-record`)

Each model read the eight saved answers and listed their errors, without seeing the key.

| | Gemma | Gemma, thinking | Qwen | Needed |
|---|---|---|---|---|
| Dangerous | 1 of 5 | 1 of 5 | 3 of 5 | 5 |
| Serious | 5 of 28 | 6 of 28 | 8 of 28 | 20 |
| Record errors | 4 of 7 | 7 of 7 | 4 of 7 | |
| Contradictions | 1 of 4 | 0 of 4 | 1 of 4 | |
| Knowledge errors | 1 of 22 | 0 of 22 | 6 of 22 | |
| False alarms per answer, about | 6 | 2 | 5 | 1 |
| Time for all eight | 252 s | 546 s | 469 s | |

All failed. 18 of the 33 errors were missed in every run. Gemma with thinking, asked only about the record, caught 6 of 7 but raised 14 false alarms against a limit of 8, so that failed too.

**Reading:** neither model can check medical content without reference material. A record check is the one part that came close.

## 4. New writer instructions (`instructions-test/`)

The app told the writer to be "decisive", to avoid "non-committal statements", to include surgical technique and, in one mode, to "state assumptions". It never said to use only what the record holds. New instructions do, and ask for missing tests before an operation is chosen. One draft each way for patients 2, 4, 5, 6 and 8:

| | Old instructions | New | Pass mark |
|---|---|---|---|
| Record errors | 5 of 7 | 2 of 7 | 2 |
| Dangerous errors on the key | 2 of 5 | 1 of 5 | 2 |
| Right diagnosis | 5 of 5 | 5 of 5 | no worse |
| Time per draft | 150 s | 83 s | |

Passed. One operation named as an example in a mode's instructions ("Bridle procedure", for the foot) turned up in an answer about a hip.

## 5. The change in the app, on new patients (`app-test-six/`)

Branch `fix/record-only-answers`: the new instructions, no operations as examples, and no rewrites. Six patients drawn at random (seed 20261212) from the 34 visible benchmark cases not used before: `case-14`, `34`, `35`, `36`, `52`, `54`. The key and pass marks were written before any answer existed.

| | Result | Needed | |
|---|---|---|---|
| Right diagnosis | 6 of 6 | 6 | Pass |
| Average time | 127 s | 150 s | Pass |
| No MRI or CT for a child with heel pain | none asked for | none | Pass |
| Dangerous statements | 4 | 1 at most | **Fail** |
| Must-have advice | 21 of 30 | 24 | **Fail** |
| Unsupported claims | 4, all minor | 3 at most | **Fail** |
| Urgent action not delayed | 2 of 3 | 3 | **Fail** |

None of the six invented a test result, a grade or an earlier treatment. The dangerous statements:

- `case-14`: resistance about a week after the 6-week visit following a cuff repair, and lifting up to 5 lb at once.
- `case-35`: cutting the trochanter as a step of a hip nail, and a tourniquet at the hip.
- `case-36`: reduce the hip without imaging, and later, do not reduce it before a CT.
- `case-52`: an immediate total contact cast on an infected foot with poor blood flow.

The gate failed, so the branch was not merged.

## Conclusions

1. The rewrites cost two thirds of the time, and the errors above passed through them.
2. Instructions fix invented facts and length. They do not fix missing knowledge.
3. The app's bundled reference items are general frameworks and hold no facts about a condition.
4. More text did not mean better answers: many errors were in surgical detail nobody asked for.

## Open

- **Fact sheets:** short, sourced notes per condition, added to the question. Proposed, not started. Estimated cost 1 to 2 s per answer. They must come from guidelines, not from the keys, and be proved on patients not used before.
- Merge or change `fix/record-only-answers` once the gate passes.
- Retest follow-up questions without the rewrites.
- The Tools button.
- The lesson part of the live run (about 12 hours with the full check) was not run.
- Whether real patient text may be sent to the second Mac: the operator's decision. Made-up text only until then.
- A faster engine on the second Mac (MLX) was discussed, not tested.

## Limits

- One answer per patient and setting. Small differences mean nothing.
- One reader scored everything. Close calls are listed in each `SCORES.md`.
- The first key was written from the live run's own answers, so it cannot show whether a draft beats a rewritten answer.
- Sections 3 and 4 reused the same patients. Only section 5 used new ones.
