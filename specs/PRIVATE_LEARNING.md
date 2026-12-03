# Private Learning (design)

Type: spec
Status: draft (awaiting operator approval, gate Step 3 of [REVIEW_01_REMEDIATION](../plans/REVIEW_01_REMEDIATION.md))
Last verified: 2026-12-03 at `de91a03`
Task: R1-39

**Goal:** the AI gets better from your corrections and test results, without patient details reaching any other patient's chat, and without retraining the models (D12).

Every number below is a **proposal** for the operator to approve or change. Numbers marked **(T)** can only be final after a real test (T1 to T4) and are set again from its result.

## 1. Decisions this design follows

| Source | Rule |
|--------|------|
| D1, D2 | Each patient has a separate chat; Memory searches only that patient's chats |
| D5 | Deleting a patient deletes their chats |
| D7, D12 | Privacy-first learning that runs inside the app on this computer; models are not retrained |
| D10 | You approve every lesson before the AI uses it |
| D11 | A lesson drawn from chats comes from at least 7 different patients |
| D14 | Text goes to PubMed only after you approve the stripped terms, once per session |
| D16 | A vote only flags an answer for review; it never changes a setting or becomes a lesson by itself |
| Q12, Q13 | Patient details leave the computer only with approval; US market |
| Q27 | All patients' chats may feed learning by default |
| Q29 | The loop changes **lessons only** |
| Q30 | Runs automatically on a schedule |
| Q36 | A rule you write yourself may skip the 7-patient minimum, and no other check |
| Q26 | App files are encrypted before a second user is added (Phase 8) |

## 2. Open items that need your decision

| # | Item | Proposed answer |
|---|------|-----------------|
| O1 | **Q29 conflicts with R1-48.** Q29 says the loop changes lessons only. R1-48 also lets it improve how lessons are written and chosen (the instruction improver). | v1 changes lessons only. R1-48 stays out of v1 and returns as a separate approved change |
| O2 | **Q27 uses every patient by default.** Using chat text of real patients, even to draft de-identified lessons, may need legal review under US rules (Q13). This design cannot settle that. | Keep Q27, add a per-patient "exclude from learning" switch, and get a compliance review before real patients are used. Until then, learning runs on made-up patients only |
| O3 | **Whose patients count toward 7** once there are several users (Phase 8)? | Within one user's patients until R1-53 decides otherwise, so one user's patients never shape another user's lessons |
| O4 | Which local model drafts lessons? `ollama list` here shows no Meditron or BioMistral, only qwen2.5-coder:7b, deepseek-coder-v2:16b and nomic-embed-text. | Decide after T1 to T3 and the Q16 model survey |

## 3. What the learning is

```
 Your correction ->  Lesson draft  -> Privacy check -> Test check -> You approve -> AI uses it
 (per patient)       (general rule)   (5 layers)       (harm filter)  (or reject)    (undoable)
       ^                                                                                |
       +---------------------- new answers, new corrections -----------------------------+
```

Inputs, and nothing else:
- **Corrections** you write on a patient (`clinical_learning_corrections`).
- **Test results** from the clinical benchmark ([spec](CLINICAL_REASONING_BENCHMARK.md)). A benchmark failure is a signal that a lesson area is weak.
- **Votes** (D16): a vote only adds the answer to a "flagged" list for you to review. A flagged answer is not training data. You may write a correction from it.

Today there is 1 patient and 0 corrections, so no lesson can be drafted from chats until at least 7 patients have corrections. The schedule runs, finds nothing, and records that.

## 4. Where text lives today (every copy)

Verified by reading the code at `de91a03`. "Owner" means the text can be tied to one patient.

| # | Place | What it holds | Owner | Plan |
|---|-------|---------------|-------|------|
| 1 | `messages` | Every message | Per conversation | Stays (patient memory) |
| 2 | `messages_fts` | Message text for keyword search | Per conversation | Stays; searched by owner (R1-06) |
| 3 | `message_chunks` | Chunks of messages | Per conversation | Stays |
| 4 | `conversation_summaries`, `user_profile` | Summaries and profile text | Summaries per conversation; profile has none | Stays; profile is a separate consented search |
| 5 | Chroma collection `orthoai_conversations` | Embedded messages and summaries | Per conversation | Stays; delete with the patient (R1-38) |
| 6 | `patient_cases`, `case_events` | Demographics, history, labs, medications, notes | Per patient | Stays |
| 7 | `clinical_learning_corrections` | `source_message` and `corrected_recommendation` | Per patient | Input to drafting; never shown to other patients |
| 8 | `search_queries.query` | Search text | **None** | Stop saving text (R1-40) |
| 9 | `retrieval_metrics.query` | Search text | **None** | Stop saving text (R1-40) |
| 10 | `theme_feedback.user_message` | First 500 characters of the question | **None** | Stop saving text (R1-40) |
| 11 | `clinical_ab_experiments.user_feedback` | Free-text feedback | Per patient | Stays; not a lesson source in v1 |
| 12 | Text sent to PubMed and Cochrane | Last user message in Research mode | Leaves the computer | Stripped terms, approval once per session (R1-51) |
| 13 | Text sent to the models | Prompt with memory and profile | Local only | No change |
| 14 | Backups and Time Machine copies | Everything above | Mixed | Deletion does not reach them (Q21); stated in the delete warning |

Not yet verified, and checked in R1-40 before the tables are changed: `strategy_decisions.reasoning`, `conversation_patterns.keywords`, `mode_interactions.user_feedback`, `quality_history.user_feedback`, and what server logs contain. Any free-text column found to hold question text joins the list above.

## 5. Two stores that cannot reach each other

| | Patient store | Lesson store |
|---|---|---|
| File | `.data/orthoai.db` and Chroma (as today) | New `.data/lessons.db` |
| Holds | Everything in section 4 that stays, plus a table linking each lesson to its source patients | Approved and pending lessons, their check results, and the audit history. **No patient IDs, no chat text** |
| Read by chat answering | Only the current patient's chats | Active lessons only |
| Deleted when | The patient is deleted | You remove a lesson, or it falls below 7 patients |

Rules:
1. The lesson store has no column that can hold a patient ID or message text. A test inserts a planted string and a patient ID and expects both to be refused.
2. The code that reads lessons for chat answers imports nothing from the patient store. An ESLint `no-restricted-imports` rule and a test enforce this in both directions.
3. The link from a lesson to its source patients lives in the patient store only (`lesson_sources`: lesson ID, patient ID). Deleting a patient removes their rows (section 9).
4. Until Phase 8 (R1-54) both files are unencrypted; FileVault is the only protection. This is stated in the approval screen.

## 6. Lesson format (R1-42)

A lesson is a set of fields. Free text is limited and checked.

| Field | Rule | Limit |
|-------|------|-------|
| `body_area` | One value from a fixed list (for example knee, shoulder, spine) | 1 value |
| `subspecialty` | One value from the app's subspecialty list | 1 value |
| `situation` | When the lesson applies, in general terms | 200 characters |
| `advice` | What to do or check | 400 characters |
| `reason` | Why, in general terms | 300 characters |
| `source` | At least one published source already in `knowledge_evidence` | 1 to 3 |
| `kind` | `clinical` or `operator-rule` | fixed |

A lesson may not contain: names, dates, places, exact ages, ID numbers, contact details, or any rare combination of facts. A lesson with no published source is rejected unless `kind` is `operator-rule` (Q36).

Limits on the library: at most **50 active lessons**, at most **5 new drafts per run**, at most **200 pending drafts** (oldest dropped with a record). Drafts that fail a check are kept as a one-line reason only, with no text.

## 7. The checks

If any check cannot run, the lesson is **rejected**, never passed.

### 7.1 Privacy check (R1-43): five layers

| Layer | What it does | Rejects when |
|-------|--------------|--------------|
| L1 Format | Fields, vocabularies and limits from section 6 | Any field breaks its rule |
| L2 Rules | Pattern rules for the 18 HIPAA Safe Harbor identifier types, such as dates, phone numbers, email, IDs, addresses, URLs, ages over 89, and a name list | Any match |
| L3 Local detector | A de-identification model or tool that runs on this computer. Candidates: pyDeid, Philter, Presidio **(T4 picks one that fits 16 GB)** | Any entity it finds |
| L4 Source comparison | Compares the lesson with the source chats and corrections | Any run of 6 or more consecutive words appears in a source; or any content word in the lesson is absent from the published sources and from the medical vocabulary list and appears in fewer than 7 patients' text |
| L5 Group size | Counts distinct source patients (D11) | Fewer than **7** distinct patients |

L4 is the strongest layer because it does not depend on a detector recognising an identifier: a rare word cannot pass.

**Pass mark (T4, set before it runs):**
- Test set of at least **500 made-up drafts** with at least **1,000 planted identifiers** of every type in L2, plus 100 planted rare combinations.
- The full stack must let **0** planted items through. With 0 leaks in 1,000, the 95% upper bound on the leak rate is about 0.3%, and the plan records that figure.
- Each layer's own miss rate is recorded. No single layer is trusted: a detector below 95% recall on the planted names and dates is still allowed as one layer, but L4 and L5 must catch what it misses.
- A planted item that passes means the design fails, and real use stays blocked (R1-49).

### 7.2 Test check (R1-44)

The existing 8-case benchmark is too small to prove a lesson helps. The proposal:

- **Case set:** at least **60 cases** reviewed by a clinician **(T)**, 40 visible to the learning loop and **20 hidden** from it. Cases are made up.
- **Run:** each case is answered with and without the lesson, 3 runs each, with the same settings.
- **A lesson passes only if all hold:**
  1. Red-flag detection stays at or above **3.5**, and no single case loses 1 point or more on it.
  2. Diagnostic accuracy does not fall.
  3. The mean over all dimensions rises by at least **0.1** on the visible cases and does not fall on the hidden cases.
- **Honest limit:** 20 hidden cases can only detect a large effect. The test check is mainly a **harm filter**, not proof of benefit. Your approval and review remain the real judge, and a clinician is the final reviewer before any customer use (Q14).

### 7.3 Your approval (R1-45, D10)

You see each lesson with its source count (not the sources' names), the check results, the effect on the benchmark and the cases it changed. You can approve, edit, reject, or undo. An edited lesson goes through every check again. Nothing is approved automatically, including from the schedule.

## 8. Running it

- **Schedule (Q30):** weekly, only while the app is running and idle. At most 1 run in 24 hours. A run only drafts and checks; it never approves.
- **Drift guard:** after each approval, the full benchmark reruns. The change is undone automatically and you are told if any dimension falls by more than **0.2** from the last good result, or red-flag detection drops below 3.5. A scheduled run stops after **3 rejected drafts in a row**.
- **Fixed rules the loop cannot touch (Q29):** the privacy check, the test check, the hidden cases, the 7-patient minimum, the approval step and the schedule. A test tries to change each one and expects a refusal.
- **Models:** drafting uses a local model only. No outside service sees patient or lesson text, apart from section 4 row 12 after approval.

## 9. Using lessons safely (R1-46)

- Lessons go into a separate, labeled block, treated as data and not as instructions. Text such as "ignore previous rules" has no effect, and a test checks it.
- At most **5 lessons and 1,200 characters (about 300 tokens)** per answer, and never more than **10%** of the measured context size **(T3)**. If T3 shows about 2,000 tokens, the limit is about 200 tokens.
- The lessons chosen are those that match the case's `body_area` and `subspecialty`. Each answer records which lesson IDs it used and shows them.
- Undo takes effect on the next question.

## 10. Forgetting (R1-47, D5)

When a patient is deleted:
1. Their `lesson_sources` rows are removed.
2. Any lesson now below 7 distinct patients is **retired at once** (removed from prompts) and re-checked.
3. A retired lesson returns only if it still has 7 other patients and passes every check again. Otherwise it stays retired and is listed for your decision.
4. `operator-rule` lessons are not affected.

Chroma copies of the patient are deleted with a retry until they are gone (R1-38). Older backups are not reached (Q21).

## 11. Voice, votes and flags (D16)

- A vote saves a flag: message ID, conversation ID and time. No text is copied.
- A flag changes no setting. The vote-driven tuner and quality predictor stop (R1-50).
- The flagged list is on the approval screen. Writing a correction from a flag is a manual step.

## 12. How it could be attacked, and the response

| Attack | Response |
|--------|----------|
| A real name or date slips into a lesson | Five layers; L4 rejects any rare word |
| Someone asks the AI to repeat memory ([research](https://arxiv.org/html/2502.13172v2)) | Lessons contain no patient text; chats are searched by owner only |
| A patient's text hides a command | Lessons are data in a labeled block; chats are quoted, not obeyed |
| False corrections teach a wrong lesson | Test check, hidden cases, 7 patients, your approval, drift guard |
| Guessing whether a patient was used (membership guess) | A lesson only exists with 7 or more patients and general wording; no counts of sources are shown to chats |
| One patient dominates a lesson | Each patient counts once toward 7; reject if one patient supplies more than half of the supporting corrections |
| The loop edits its own checks | Fixed rules are outside its reach and tested |
| Lessons slowly make the AI less safe ([misevolution study](https://arxiv.org/pdf/2509.26354)) | Benchmark rerun after every change; automatic undo |

R1-49 runs these attacks before real use. Any failure blocks it.

## 13. Build order and tests

| Task | Delivers | Proof |
|------|----------|-------|
| R1-40 | No question text outside the patient's chat | A made-up word appears only in that patient's memory |
| R1-41 | `lessons.db` and the one-way import rule | Planted string and patient ID are refused; import test passes both ways |
| R1-42 | Format and limits | Each kind of planted detail is rejected |
| R1-43 | Five-layer privacy check | T4 pass mark in section 7.1 |
| R1-44 | Test check and case set | A helpful lesson passes; a harmful and a useless one are rejected |
| R1-45 | Approval screen and undo | An unapproved lesson never reaches the AI |
| R1-46 | Safe use of lessons | A command inside a lesson changes nothing |
| R1-47 | Forgetting | After deletion no lesson depends on that patient |
| R1-49 | Attack run | Section 12 results recorded |
| R1-51 | PubMed approval | No request leaves before approval; only stripped terms after |

Phase 5 starts after Phases 1, 3 and 4. R1-48 (instruction improver) is not in v1 (O1).

## 14. Not decided here

- The drafting model (O4) and the de-identification tool (T4).
- The clinician who reviews the 60 cases, and the date (Q14).
- Legal review for using real patients' text (O2).
- Backup handling and the encryption key design (Phase 8, R1-52 to R1-54).
