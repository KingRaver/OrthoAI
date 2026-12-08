# Private Learning (design)

Type: spec
Status: approved by the operator on 2026-12-03 (gate Step 3 of [REVIEW_01_REMEDIATION](../plans/REVIEW_01_REMEDIATION.md)). Amended 2026-12-07: O4 decided, L3 is OpenMed, layer L4c added and then found not to work (M29). Values marked (T) are set by the on-machine tests (gate Step 2). Section 8.3 was approved by the operator on 2026-12-03.
Last verified: 2026-12-03 at `6dad13a`
Task: R1-39

**Goal:** the AI gets better from your corrections and test results, without patient details reaching any other patient's chat, and with any model training limited to made-up cases, published cases and approved lessons (D12).

Every number below is a **proposal** for the operator to approve or change. Numbers marked **(T)** can only be final after a real test (T1 to T4) and are set again from its result.

## 0. End result and approved numbers

**End result (operator answers Q11 to Q16, 2026-12-03):**
- **Users:** several users from day one. One clinician per computer at first, with login and roles before any second user (D15, Phase 8).
- **Where it runs:** this Mac (Apple M4, 16 GB), fully local.
- **Patient details:** they leave the computer only with explicit approval (Q12, D14).
- **Market:** the United States, so privacy and security work targets US rules (Q13). Legal advice is followed before real patients' text is used (D18).
- **Who judges medical answers (Q14):** three tiers, in order. First the developers and the AI review everything. Then people from the medical field review. Then clinicians give the final review **before this ever has customers**. Each tier must finish before the next starts, and no customer use happens before the last.
- **Models:** the Q16 survey is done. The choice waits on the on-machine tests.

**Approved numbers (operator, 2026-12-03):**

| Setting | Value |
|---------|-------|
| Group size for a lesson | At least 7 different patients of one user (D11, D19) |
| Benchmark cases | At least 60 clinician-reviewed cases (T): 40 visible, 20 hidden |
| Runs per case | 3, with and without the lesson |
| Lesson passes when | Red-flag score at least 3.5 and no case loses 1 point or more; diagnostic accuracy does not fall; mean rises by at least 0.1 on visible cases and does not fall on hidden cases |
| Drift limit | Undo if any dimension falls by more than 0.2, or red-flag detection drops below 3.5 |
| Lessons per answer | At most 5 and 1,200 characters, and at most 10% of the measured context size (T) |
| Active lessons | At most 50; at most 5 new drafts per run; at most 200 pending |
| Schedule | Weekly, at most 1 run per 24 hours |
| Writing recipe | At most 2,000 characters, 1 change per week, 3 pending, 10 hidden-case runs per week |
| Privacy test set | At least 500 made-up drafts, 1,000 planted identifiers, 100 rare combinations; 0 may pass (T4) |

Values marked (T) are set again from the matching test (T3, T4, and the clinician review of the case set). A test result may tighten them, and it may not loosen them without the operator's approval.

## 1. Decisions this design follows

| Source | Rule |
|--------|------|
| D1, D2 | Each patient has a separate chat; Memory searches only that patient's chats |
| D5 | Deleting a patient deletes their chats |
| D7, D12 | Privacy-first learning that runs inside the app on this computer. Models are trained only on made-up cases, published cases and approved lessons, never on chats; each trained version needs the safety benchmark and your approval |
| D10 | You approve every lesson before the AI uses it. **Amended by D28 (2026-12-07): approval is a staged policy; level 0 is this rule and stays the default for real patients** |
| D11 | A lesson drawn from chats comes from at least 7 different patients |
| D14 | Text goes to PubMed only after you approve the stripped terms, once per session |
| D16 | A vote only flags an answer for review; it never changes a setting or becomes a lesson by itself |
| Q12, Q13 | Patient details leave the computer only with approval; US market |
| Q27, D18 | All patients' chats may feed learning by default, with a per-patient exclude switch; legal advice is followed before real patients are used |
| Q29, D17 | The loop changes **lessons and how lessons are written** (the writing recipe); nothing else |
| Q30 | Runs automatically on a schedule |
| Q36 | A rule you write yourself may skip the 7-patient minimum, and no other check |
| D19 | The 7-patient count is within one user's patients only |
| D20 | The two models work separately, check each other once, and learn only from scored results |
| D21 | A disagreement between the two models in a real chat also flags the answer for review; nothing is learned from it |
| D22 | A lesson that comes only from made-up benchmark cases skips the 7-patient count, and no other check |
| D23 | After each approved lesson, the safety benchmark reruns on both models |
| Q26 | App files are encrypted before a second user is added (Phase 8) |

## 2. Decisions recorded and what is still open

| # | Item | Decision |
|---|------|----------|
| O1 (D17) | The loop may change lessons and how lessons are written | Allowed. It amends Q29. Section 8 sets the limits. R1-48 is in v1 |
| O2 (D18) | Using real patients' chats | Add a per-patient exclude switch. Follow legal advice. Until that advice is received, learning runs on made-up patients only. See section 3 **Amended by D26 (2026-12-07):** legal advice no longer gates development. The mechanism is built and tuned on recreated cases (no real patient text); real patients stay excluded by default; the move to real data is decided after the gates below, as a fork or a new version. |
| O3 (D19) | Whose patients count toward 7 | One user's patients only. A user's patients never shape another user's lessons |
| O4 | Which local model drafts lessons | **Decided 2026-12-07 (operator): Qwen3.5-9B Q4_K_M**, the writer model (M28). Only Gemma 4 E4B was tested for drafting (M22), so this is a choice made on the case scores (M28), and the first drafts are reviewed by the operator. Setting: `getLessonDraftingModel()` in `app/lib/llm/config.ts`. Inventory and the Q16 survey are below |

### O4: what is installed on this computer (checked 2026-12-03)

This computer is an Apple M4 with 16 GB of memory. The app talks to **llama.cpp**, not Ollama ([config.ts](../app/lib/llm/config.ts), [STARTUP.md](../docs/STARTUP.md)).

| Setup | What is there | Used by the app |
|-------|---------------|-----------------|
| llama.cpp 1.1.0 (Homebrew), cache `~/Library/Caches/llama.cpp` (8.6 GB) | BioMistral-7B Q4_K_M (4.4 GB), meditron-7b Q5_K_M (4.8 GB), nomic-embed-text v1.5 Q5_K_M (0.1 GB) | Yes: ports 8080 and 8082, embeddings |
| Ollama (Homebrew), `~/.ollama` (13 GB) | qwen2.5-coder:7b, deepseek-coder-v2:16b, nomic-embed-text | No. The server is running, but the app does not use these |
| MLX 0.32.0 (Homebrew) | The library only. No `mlx-lm`, no models | No |
| Python 3.11 packages | torch 2.9.1, transformers 4.52.3, chromadb 1.4.0, onnxruntime 1.19.2, openai-whisper (model cache 461 MB), spaCy 3.8.6 | Whisper for voice. spaCy fails to import under the Python found first (an x86_64 library in an arm64 Python) |
| Hugging Face cache | Empty | No |
| LM Studio, Jan, GPT4All, Msty, llamafile, koboldcpp, vLLM | Not found | No |
| De-identification tools (Presidio, Philter, pyDeid, GLiNER) | Not installed | No |

What this means:
- The only medical models installed are the two the app already runs, and both are old 7B models. Neither is known for following a strict output format, so code, not the model, enforces the format (section 6).
- The Ollama models are coding models. They are not candidates for medical drafting.
- None of the de-identification tools is installed, and spaCy needs repair first. T4 covers installing and testing them.

### O4: online survey of newer models (Q16, 2026-12-03)

A research pass over Hugging Face cards and the GGUF file lists. I re-checked the licenses, release dates, file sizes and that each model exists directly on the Hugging Face API. Everything else is **vendor-reported and not independently verified**, and no model has an independent clinician-graded comparison. No speed on this M4 was found in a primary source. No orthopedics-specific model of any credibility exists (only tiny LoRAs with under 25 downloads).

| Candidate | Size at Q4_K_M | License | What is known |
|-----------|----------------|---------|---------------|
| Gemma 4 12B-it (2026-05) | 7.12 GB (Q5 8.41) | Apache 2.0 (checked) | 256K context, native system role, function calling, thinking switch. MMLU-Pro 77.2. No MedQA published |
| Qwen3.5-9B (2026-02) | 5.68 GB (Q5 6.58) | Apache 2.0 (checked) | 262K context, thinking on by default. MMLU-Pro 82.5. No text-medical score published |
| MedGemma 1.5 4B-it (2026-01) | 2.49 GB (Q5 2.83) | Google HAI-DEF terms, gated (checked) | MedQA 69.1 (Gemma 3 4B: 50.7), MedMCQA 59.8, PubMedQA 68.2. Weaker on multi-turn and prompt-sensitive. **License friction**, below |
| HuatuoGPT-3-9B (2026-09) | 5.63 GB | Apache 2.0 (checked) | Built on Qwen3.5-9B. HealthBench Professional 68.3 from the authors' own README. Needs thinking mode, which is awkward for fixed fields |
| Gemma 4 E4B-it (2026-03) | 4.98 GB | Apache 2.0 | Smaller Gemma 4 |
| gpt-oss-20b (2025-08) | 11.6 GB | Apache 2.0 | Fits only alone, so no second model beside it |
| Ministral-3-8B-Instruct-2512 | 5.2 GB | Apache 2.0 | Generalist, no medical evidence found |
| MedGemma 27B, OpenMed 27B previews, Baichuan-M2-32B, Gemma 4 26B-A4B | 16.5 GB and up | various | **Do not fit** in 16 GB |

What it means for this design:
- **The two installed models are far behind.** Candidates released since 2025 have larger context and system-role support, which is what T1 and T3 were checking for. Re-run T1 to T3 on the candidates instead of on BioMistral and Meditron.
- **Co-residence (T2).** A 9B generalist plus MedGemma 4B is about 8.2 GB of weights, which is marginal in 16 GB. A Gemma 4 E4B plus MedGemma 4B pair is about 7.5 GB and is the lower-risk test. Drafting can also run alone at idle time.
- **MedGemma license risk.** Its terms count any use in diagnosis or treatment as "Clinical Use", say Google must not be deemed a device manufacturer, require regulatory authorization where applicable, and reserve a right to restrict use. For a product sold in the US this needs counsel before MedGemma ships (Q13, not legal advice). The Apache 2.0 models have no medical-use clause.
- **Lesson drafting.** Use a model with thinking switched off, a JSON schema or grammar, and server-side validation. llama.cpp supports grammars, but how they interact with each chat template and with thinking is **not verified**, so it is a test.
- **Medical quality is unresolved.** MedGemma's same-vendor lift is the only like-for-like evidence. Multiple-choice scores do not measure an open-ended differential, workup or red-flag answer, so the clinician-graded vignettes in the test list are the real judge (Q14).

**Changed on 2026-12-03 (operator):** MedGemma is skipped and HuatuoGPT is not tested. Apertus-8B-MeditronFO and Gemma 4 E4B are tested instead, BioMistral and Meditron are tested too, and the pair is chosen after solo tests. Where the survey text or the list below differs, the answers in [REVIEW_01_REMEDIATION](../plans/REVIEW_01_REMEDIATION.md) ("How the tests run") apply.

**On-machine test list (replaces the guess in T1 to T3):**

| Test | What to run | Measure |
|------|-------------|---------|
| Speed and memory | Gemma 4 12B Q4_K_M, Qwen3.5-9B Q4_K_M and Q5_K_M, MedGemma 1.5 4B Q4_K_M, at `-c 8192` and `-c 16384` | tokens per second, time to first token, peak GPU memory, swap |
| Co-residence | Qwen3.5-9B with MedGemma 1.5 4B and the embedder | swap or throttling after 30 minutes under load |
| Baseline | The same questions on BioMistral and Meditron | whether any candidate beats them |
| Orthopedic vignettes | 30 to 50 clinician-graded cases (for example cauda equina, septic joint, compartment syndrome) | red-flag recall, invented drugs or doses, unsafe omissions |
| Lesson fields | 200 correction-to-lesson prompts, grammar on and off, thinking on and off | share that pass the format check |
| Chat template | `llama-server --jinja` | system role honoured, no stray think tags in the fields |

**Embedder.** EmbeddingGemma 2 (2026-09, Apache 2.0, 8K context, 0.31 GB Q8) is worth comparing with nomic-embed-text-v1.5 on this app's own corpus by recall at k. No independent medical retrieval comparison exists. Do not use the older EmbeddingGemma-300m: it has a manually gated license.

**De-identification candidates for T4.** Use a token-classification model plus rules, not a generative model, as the detector in L3.

| Tool | Reported | License | Caveat |
|------|----------|---------|--------|
| StanfordAIMI/stanford-deidentifier-base (2022) | F1 98.9 on i2b2 2014, authors' number | MIT (checked) | Radiology-leaning, and training data may overlap the test sets |
| OpenMed PII-SuperClinical 44M and 434M | F1 95.4 on a synthetic test set | Apache 2.0 | Synthetic data, vendor number |
| openai/privacy-filter (2026-04) | No clinical benchmark | Apache 2.0 (checked) | Its card says it misses names and medical text and is "a redaction aid, not anonymization" |
| nvidia/gliner-PII | None read | NVIDIA Open Model License | Avoid until reviewed |
| Presidio, Philter, pyDeid | Not researched in this pass | - | Earlier source: pyDeid 95%, Philter 92% in one comparison |

No independent i2b2 or n2c2 comparison was found, so the 95% to 99% figures are not validated for this app's notes. T4 measures recall on made-up notes with planted identifiers.

**Not covered:** Llama 4 and 3.x small variants, the Phi-4 family, and new Microsoft or NVIDIA small models. The survey could not verify them. Also not verified: speeds, and any M4 memory-wiring limit.

## 3. What the learning is

```
 Recreated-case correction -> Lesson draft -> Privacy and paired test checks
                               -> Approval request -> Two-model drift check -> Active lesson
```

Inputs, and nothing else:
- **Corrections** you write on a recreated case (`clinical_learning_corrections`).
- **Test results** from the clinical benchmark ([spec](CLINICAL_REASONING_BENCHMARK.md)). A benchmark failure is a signal that a lesson area is weak.
- **Votes** (D16): a vote only adds the answer to a "flagged" list for you to review. A flagged answer is not training data. You may write a correction from it.
- **Disagreements** (D21): when the two models disagree in a real chat, the answer goes on the same flagged list, under the same rule.

**Per-patient exclude switch (D18, D26).** The learning loop reads corrections only from patients marked as made up with the exclude switch off. Turning the switch on removes the patient's `lesson_sources` rows (section 10). Real corrections stay outside drafting even if someone clears their exclude switch.

The schedule records the run even when there are too few eligible corrections to draft a lesson.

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

### How a draft becomes a valid lesson (operator, 2026-12-05)

A draft passes through four layers. Each layer has one job, so a layer can be changed or swapped without touching the others.

| Layer | Job | Rules |
|-------|-----|-------|
| 1. Constraint | The model server holds the model to the lesson's JSON schema while it writes (grammar on) | The main guarantee. Every draft is written with it whenever the server supports it |
| 2. Normaliser | Fixes known wrapping before the check | Only named steps, each tested. The first and only step for now: remove one ```` ```json ```` fence around the whole reply. Each time a step fires, it is logged |
| 3. Validator | Strict check of the result | The same schema object as layer 1, then the field rules in the table above, sources checked against `knowledge_evidence`, then the privacy check (section 7). Anything else fails |
| 4. Reject | Records a failed draft | One-line reason only, with no text (above) |

- **One definition of the format.** The schema is written once and used by both layer 1 and layer 3. Changing a field or a limit there changes both.
- **Layer 2 stays small.** It only removes wrapping and never edits field contents. A new step needs a test and the operator's approval. Its log shows when a model starts to depend on it.
- **Swappable parts.** A different model, server, privacy detector or source store changes one layer only. If a server cannot apply the schema, layers 2 and 3 still enforce the format.
- **Why.** In the lesson test (2026-12-05), Gemma 4 E4B with the schema on passed every draft so far. With it off, almost every draft was correct JSON inside a ```` ```json ```` fence, which a strict check rejects.

## 7. The checks

If any check cannot run, the lesson is **rejected**, never passed.

### 7.1 Privacy check (R1-43): five layers

| Layer | What it does | Rejects when |
|-------|--------------|--------------|
| L1 Format | Fields, vocabularies and limits from section 6 | Any field breaks its rule |
| L2 Rules | Pattern rules for the 18 HIPAA Safe Harbor identifier types, such as dates, phone numbers, email, IDs, addresses, URLs, ages over 89, and a name list | Any match |
| L3 Local detector | A de-identification model or tool that runs on this computer. Candidates: pyDeid, Philter, Presidio **(T4 picks one that fits 16 GB)** | Any entity it finds |
| L4 Source comparison | Compares the lesson with the source chats and corrections | Any run of 6 or more consecutive words appears in a source; or any content word in the lesson is absent from the published sources and from the medical vocabulary list and appears in fewer than 7 patients' text |
| L4c Approved guidance (R1-65) | Checks each complete draft sentence against current operator-approved sentences in the cited articles. A small phrase list accepts equivalent wording while preserving other words, numbers, and conditions. | A cited article has no current approved sentences, or a claim lacks support in its cited guidance |
| L5 Group size | Counts distinct source patients of one user (D11, D19), not counting excluded patients; no one patient may supply more than half of the corrections | Fewer than **7** distinct patients, or one patient above half |

L4 is the strongest layer because it does not depend on a detector recognising an identifier: a rare word cannot pass.

M25 showed that rephrasing a rare combination of facts could evade copied-word detection. M29 found that comparing draft embeddings with the corrections did not separate those facts from clean lessons. That comparison remains disabled. OpenMed runs locally for L3. The word lists are data files in `app/lib/lessons/data/`, and L4 accepts words with common endings removed.

**Review guidance.** In **Lessons → Approved guidance**, search the cached evidence by article title or ID. Select complete general-guidance sentences and save the selection. Leave out descriptions of individual cases. Drafting receives only those approved sentences under each citation. The lesson keeps the full citation link. A run with no approved guidance can be retried as soon as the operator saves a selection. Clearing a selection withdraws it. A refresh that changes the article text, title, or URL requires the operator to review the current version. Patient-derived lessons that lose approved support stay out of review and chat until their claims are supported again.

**Lessons only from made-up benchmark cases (D22).** L5 does not apply, because no patient is a source. In L4, the rule for words found in 7 or more patients' text does not apply: every content word must be in the published sources or the medical vocabulary list. The rule against 6 consecutive words from a source still applies, with the cases as the source. L1 to L3 are unchanged. A lesson with any patient source, real or made-up, gets the full L4 and L5.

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
  1. Red-flag detection stays at or above **3.5**, and no single case loses 1 point or more on it. *(Amended 2026-12-07: the 3.5 floor is a release-gate setting, off while the product is built, because no model measured reaches it (best 2.67, M28). The no-case-loses-a-point rule and a red-flag mean that does not fall always apply.)*
  2. Diagnostic accuracy does not fall.
  3. The mean over all dimensions rises by at least **0.1** on the visible cases **the lesson applies to** and does not fall on the hidden cases. *(Amended 2026-12-07, found in the rehearsal run: measured over all visible cases, a lesson about one body area is diluted below the limit however much it helps. Rules 1 and 2 and the hidden cases still cover every case. A lesson that applies to no visible case is refused.)*
- **Honest limit:** 20 hidden cases can only detect a large effect. The test check is mainly a **harm filter**, not proof of benefit. Your approval and review remain the real judge, and a clinician is the final reviewer before any customer use (Q14).

### 7.3 Your approval (R1-45, D10)

You see each lesson with its source count, check results, and latest drift status. You can request approval, edit, reject, or undo. An edited lesson goes through the checks again. At level 0 the operator requests each approval. At levels 1 and 2 (D28), the policy can request approval automatically for eligible drafts. Both paths use the drift check before activation. Automatic approvals record the policy level. The operator sets the level outside the app.

## 8. Running it

- **Schedule (Q30).** The scheduled round runs weekly while the app is running and idle. A manual run also respects the 24-hour minimum interval. A round stops after **3 rejected drafts in a row**.
- **Drift guard (D23, R1-66).** The full benchmark measures the active library and the proposed change on the default model and `LLM_SECOND_MODEL`. The candidate stays pending if either model is missing, a run is incomplete, a dimension drops by more than **0.2** from the fresh comparison or last passing result, or a dimension drops by more than **0.5** from the original baseline. The red-flag floor also applies when configured. The lesson record reports passed, failed and skipped results. `LESSON_DRIFT_ON_APPROVE=off` skips the check and leaves the candidate pending.
- **Models.** Drafting and lesson benchmarks use loopback model endpoints. Model redirects are refused.

### 8.1 What the loop may change (D17)

| It may change | It may not change (fixed rules) |
|---------------|--------------------------------|
| Lessons: add, edit, retire | The privacy check, with its layers, word-list and thresholds |
| The **writing recipe**: the drafting instructions and the rules for choosing which lessons go into an answer | The test check, the benchmark cases and the hidden cases |
| | The lesson fields, vocabularies and size limits (section 6), and the ceilings in section 9 |
| | The 7-patient minimum, the exclude switch, and your approval step |
| | The schedule, the drift guard, and this table |
| | Code, models, and every setting (including temperature and tools) |

A test tries to change each item in the right-hand column and expects a refusal.

### 8.2 The writing recipe

The recipe is versioned data in `lessons.db`: a drafting template of at most **2,000 characters**, and numeric weights for ranking lessons. It can only tune choices inside the fixed rules. For example, it can rank lessons differently, but it cannot raise the 5-lessons-per-answer ceiling.

How a recipe change is made:
1. The loop proposes a new version. It learns **only from made-up cases**, never from real patients' text, so the recipe cannot carry patient details.
2. The recipe text goes through layers L1 to L3 of the privacy check.
3. It is scored on the 40 visible cases, by how many drafts pass every check and by the benchmark change they produce.
4. It is then run **once** on the 20 hidden cases as a gate. Hidden scores are never shown to the part that proposes recipes. At most **10 hidden-set runs per week**, because each run leaks a little about the hidden set.
5. It needs your approval, like a lesson (D10). Without approval it is not used.

Limits: at most **1 recipe change per week** and **3 pending**. Every version is kept. The drift guard returns to the last good version if scores fall. Three rejected recipes in a row stop recipe changes until you restart them.

Honest limit: no source found tested this on medicine or on these models, and 20 hidden cases are few. A recipe that looks better could be fitting the cases, so your review and the clinician (Q14) stay the real judges.

### 8.3 Two models working together (D20)

**Status: approved by the operator on 2026-12-03** (D20 to D23). Model A is the lead and Model B is the checker. Which model takes which role is chosen by the operator after the on-machine tests, and the loop cannot change it (section 8.1).

**Loop 1: during each question**
1. **Answer separately.** A and B each answer without seeing the other's work.
2. **Compare.** The app lists where they differ: diagnosis, warning signs, tests and treatment.
3. **Check the evidence.** Each difference is checked against the saved medical evidence. If the check cannot run, the difference counts as unresolved.
4. **Finish.** A writes the final answer. B checks it once for missed warning signs. There is no second round.
5. **Show doubt.** Unresolved differences are shown to the clinician, and the answer goes on the review list (D21).

**Loop 2: weekly, on made-up cases only**
1. **Both take the same test.** A and B answer the 40 visible cases, scored against a reviewed answer key.
2. **The stronger one teaches.** Where only one is right, it drafts a lesson in the section 6 format for the other. Where both are wrong, the case goes to the operator and no lesson is drafted.
3. **The weaker one retries with the lesson.** If its score does not improve, the lesson is dropped. A better retry is not proof, because the lesson came from that case. Step 4 is the gate.
4. **The checks run.** The privacy check (7.1), the test check (7.2) on both models, including the hidden cases, and the operator's approval (7.3).
5. **Both use it.** Approved lessons feed Loop 1.

The limits in sections 0, 6 and 8 still apply. Lessons can be undone one at a time. Training under D12 is a separate step: a trained version can only be dropped or trained again without a lesson.

**Memory:** the models may take turns, so both need not be loaded at once. Answers are then slower.

**What the code does today (from reading it, not run):** [ensemble.ts](../app/lib/strategy/workflows/ensemble.ts) compares the two drafts by similarity. With two drafts both get the same similarity score, so the higher weight wins and the other draft is not used unless the first model fails. An empty reply counts as a success. Loop 1 replaces this step.

**Pass mark:** the pair is kept only if it beats the best single model given an equal number of tries. Otherwise one model is used.

**Cost:** testing one lesson takes 720 answers (60 cases, with and without the lesson, 3 runs, 2 models). The time per answer is not measured yet.

**Evidence, read as summaries only:** debate between copies of one small model [failed through conformity](https://arxiv.org/abs/2605.00914); mixing model makers [improved clinical diagnosis](https://arxiv.org/abs/2603.04421) in one study; teams [do not consistently beat](https://arxiv.org/abs/2505.12371) single models in a medical benchmark. They must be read in full before this is built.

**Settled:** O5 is D22 (section 7.1), and O6 is D23 (section 8, drift guard).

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
| The loop edits its own checks | Fixed rules are outside its reach and tested (section 8.1) |
| A recipe fits the visible cases and fails in practice | Hidden-case gate with a weekly cap, made-up data only, your approval, drift guard |
| A recipe carries hidden instructions or patient text | Learns from made-up cases only; recipe text passes L1 to L3; recipe text is limited to 2,000 characters |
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
| R1-48 | Lessons and writing recipe (D17), with limits | Fixed rules refuse every change in section 8.1; hidden-case cap enforced; several rounds on made-up data |
| R1-49 | Attack run | Section 12 results recorded |
| R1-55 | Per-patient exclude switch (D18) | An excluded patient is not read and not counted toward 7 |
| R1-51 | PubMed approval | No request leaves before approval; only stripped terms after |

Phase 5 starts after Phases 1, 3 and 4. R1-48 is in v1 (D17).

## 14. Not decided here

- Release validation of approved guidance on the intended evidence collection. The recreated-case implementation uses the approved excerpts in section 7.1, the drafting model selected in O4, and the offline OpenMed detector.
- How to move from recreated cases to real patients' text (D26, 2026-12-07): a fork or a new version, decided by the operator after the mechanism passes its gates on recreated cases. Legal advice (D18) is an input to that decision, not a blocker of the build. Real patients stay excluded until then.
- The clinician who reviews the 60 cases, and the date (Q14).
- Backup handling and the encryption key design (Phase 8, R1-52 to R1-54).
